import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setupAuth, type User } from "./auth.ts";
import { analyzeFloorPlan, AnalyzeError } from "./analyze.ts";
import { FloorPlan, upgradePlan, Banner } from "../shared/schema.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = express();
// Frühere Adresse der App: leitet dauerhaft auf die aktuelle um
const redirectFrom = process.env.REDIRECT_FROM;
const publicHost = process.env.PASSKEY_RP_ID;
if (redirectFrom && publicHost) {
  app.use((req, res, next) => {
    if ((req.headers.host ?? "").split(":")[0].toLowerCase() === redirectFrom) res.redirect(308, `https://${publicHost}${req.originalUrl}`);
    else next();
  });
}
app.use(express.json({ limit: "30mb" }));

const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

const hasCredentials = () =>
  Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

app.get("/api/status", (_req, res) => {
  res.json({ ready: hasCredentials(), version: process.env.APP_VERSION || "dev" });
});

const auth = setupAuth(app);

app.get("/api/example", (_req, res) => {
  res.type("json").send(fs.readFileSync(path.join(root, "examples/wohnung-mitte.json")));
});

app.post("/api/analyze", async (req, res) => {
  const { image, overview, notes, title } = req.body ?? {};
  const overviewMatch =
    typeof overview === "string" ? /^data:image\/jpeg;base64,(.+)$/s.exec(overview) : null;
  const match = typeof image === "string" ? /^data:([\w/+.-]+);base64,(.+)$/s.exec(image) : null;
  const mediaType = MEDIA_TYPES.find((type) => type === match?.[1]);
  if (!match || !mediaType) {
    res.status(400).json({ error: "Es wurde kein gültiges Bild übermittelt." });
    return;
  }
  if (!hasCredentials()) {
    res.status(503).json({
      error: "Auf dem Server ist kein Anthropic-API-Schlüssel hinterlegt (ANTHROPIC_API_KEY).",
    });
    return;
  }
  // Die Analyse dauert oft länger als das Zeitlimit vorgeschalteter Proxys (Cloudflare: 100 s).
  // Deshalb läuft sie im Hintergrund, der Browser fragt das Ergebnis über die Auftragsnummer ab.
  const id = crypto.randomUUID();
  const user = auth.user(res);
  const refused = auth.begin(user, id);
  if (refused) {
    res.status(403).json({ error: refused });
    return;
  }
  const request: JobRequest = {
    imageBase64: match[2],
    overviewBase64: overviewMatch?.[1],
    mediaType,
    notes: Array.isArray(notes)
      ? notes
          .filter((n) => Number.isInteger(n?.number) && typeof n?.text === "string" && n.text.trim())
          .slice(0, 30)
          .map((n) => ({ number: n.number as number, text: (n.text as string).trim().slice(0, 300) }))
      : [],
    title: typeof title === "string" ? title : undefined,
  };
  persistJob(id, { request, user, started: Date.now(), attempts: 1 });
  console.log(`[${id}] Analyse gestartet`);
  runJob(id, request, user);
  res.status(202).json({ id });
});

app.get("/api/analyze/:id", (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) {
    res.status(404).json({
      error: "Dieser Auftrag ist dem Server nicht bekannt. Vermutlich wurde die App während der Analyse neu gestartet. Bitte noch einmal starten.",
    });
    return;
  }
  res.json({ status: job.status, plan: job.plan, cost: job.cost, error: job.error, saved: job.saved });
});

type JobRequest = Parameters<typeof analyzeFloorPlan>[0];

/** Startet die Analyse im Hintergrund und hält den Stand unter der Auftragsnummer fest. */
function runJob(id: string, request: JobRequest, user: User | undefined, started = Date.now()) {
  const job: Job = { status: "running", started };
  jobs.set(id, job);
  analyzeFloorPlan(request).then(
    ({ plan, cost }) => {
      job.saved = saveDebug(request.imageBase64, request.mediaType, plan, user);
      job.status = "done";
      job.plan = plan;
      job.cost = cost;
      auth.finish(user, id, true, cost.usd);
      forgetJob(id);
      console.log(
        `[${id}] fertig nach ${Math.round((Date.now() - job.started) / 1000)} s, ${cost.inputTokens} Eingabe- und ${cost.outputTokens} Ausgabe-Token, ${cost.usd?.toFixed(3) ?? "?"} USD`,
      );
    },
    (error) => {
      auth.finish(user, id, false);
      forgetJob(id);
      job.status = "error";
      job.error =
        error instanceof AnalyzeError
          ? error.message
          : `Unerwarteter Fehler bei der Analyse: ${error instanceof Error ? error.message : String(error)}`;
      console.error(`[${id}] fehlgeschlagen:`, error);
    },
  );
}

// Laufende Aufträge liegen zusätzlich auf der Platte, damit ein Neustart der App
// (zum Beispiel bei einer Aktualisierung) sie nicht verliert: Beim Start laufen sie noch einmal an.
interface StoredJob {
  request: JobRequest;
  user?: User;
  started: number;
  attempts: number;
}
const jobDir = () => (process.env.FLOORPLAN_DEBUG_DIR ? path.join(process.env.FLOORPLAN_DEBUG_DIR, "jobs") : undefined);

function persistJob(id: string, stored: StoredJob) {
  const dir = jobDir();
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(stored));
  } catch (error) {
    console.error(`[${id}] Auftrag konnte nicht abgelegt werden:`, error);
  }
}

function forgetJob(id: string) {
  const dir = jobDir();
  if (dir) fs.rmSync(path.join(dir, `${id}.json`), { force: true });
}

function resumeJobs() {
  const dir = jobDir();
  if (!dir || !fs.existsSync(dir) || !hasCredentials()) return;
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith(".json")) continue;
    const id = file.slice(0, -5);
    try {
      const stored: StoredJob = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
      // Höchstens ein zweiter Anlauf und nur für frische Aufträge, sonst wartet niemand mehr darauf
      if (stored.attempts >= 2 || Date.now() - stored.started > 15 * 60_000) {
        forgetJob(id);
        continue;
      }
      persistJob(id, { ...stored, attempts: stored.attempts + 1 });
      const refused = auth.begin(stored.user, id);
      if (refused) {
        forgetJob(id);
        continue;
      }
      console.log(`[${id}] Analyse nach Neustart fortgesetzt`);
      runJob(id, stored.request, stored.user, stored.started);
    } catch (error) {
      console.error(`[${id}] Auftrag nicht lesbar:`, error);
      forgetJob(id);
    }
  }
}

interface Job {
  status: "running" | "done" | "error";
  started: number;
  plan?: unknown;
  cost?: unknown;
  error?: string;
  /** Kennung, unter der die Erkennung abgelegt wurde */
  saved?: string;
}
const jobs = new Map<string, Job>();
// Aufträge nach einer Stunde vergessen
setInterval(() => {
  for (const [id, job] of jobs) if (Date.now() - job.started > 3_600_000) jobs.delete(id);
}, 600_000).unref();

/** Legt Eingabebild und erkanntes Modell ab, wenn FLOORPLAN_DEBUG_DIR gesetzt ist. */
function saveDebug(imageBase64: string, mediaType: string, plan: unknown, user?: User): string | undefined {
  const dir = process.env.FLOORPLAN_DEBUG_DIR;
  if (!dir) return undefined;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    fs.writeFileSync(path.join(dir, `${stamp}.${mediaType.split("/")[1]}`), Buffer.from(imageBase64, "base64"));
    fs.writeFileSync(path.join(dir, `${stamp}.json`), JSON.stringify(plan, null, 2));
    if (user) writeMeta(dir, stamp, { team: user.team, user: user.id, userName: user.name });
    return stamp;
  } catch (error) {
    console.error("Debug-Ablage fehlgeschlagen:", error);
    return undefined;
  }
}

// ---------- Gespeicherte Erkennungen: ohne erneute Analyse wieder öffnen ----------

const STAMP = /^\d{4}-\d{2}-\d{2}T[\d-]+Z$/;
const historyDir = () => process.env.FLOORPLAN_DEBUG_DIR;

/** Der gespeicherte Plan: der bearbeitete Stand, falls vorhanden, sonst die Erkennung. */
function readSaved(dir: string, id: string): { plan: FloorPlan; edited: boolean } | undefined {
  for (const [name, edited] of [[`${id}.edit.json`, true], [`${id}.json`, false]] as const) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) continue;
    try {
      return { plan: upgradePlan(JSON.parse(fs.readFileSync(file, "utf8"))), edited };
    } catch (error) {
      console.error(`Gespeicherter Plan ${name} ist nicht lesbar:`, error);
    }
  }
  return undefined;
}

/** Zuordnung einer Erkennung: Team, Ersteller und ein frei vergebener Name */
interface Meta {
  team?: string;
  user?: string;
  userName?: string;
  name?: string;
  /** Objekt, zu dem die Erkennung gehört: Geschosse eines Hauses tragen denselben Namen */
  project?: string;
}
const metaFile = (dir: string, id: string) => path.join(dir, `${id}.meta.json`);
function readMeta(dir: string, id: string): Meta {
  try {
    return JSON.parse(fs.readFileSync(metaFile(dir, id), "utf8"));
  } catch {
    return {};
  }
}
function writeMeta(dir: string, id: string, meta: Meta) {
  fs.writeFileSync(metaFile(dir, id), JSON.stringify(meta, null, 2));
}
/** Team einer Erkennung; ältere ohne Zuordnung gehören zum Team des ersten Admins */
const teamOf = (meta: Meta) => meta.team ?? auth.legacyTeam();

/** Prüft, ob es die Erkennung gibt und der angemeldete Benutzer sie sehen darf: Admins alle, sonst nur die des eigenen Teams */
function savedFor(req: express.Request, res: express.Response): { dir: string; id: string } | undefined {
  const dir = historyDir();
  const id = String(req.params.id);
  const user = auth.user(res);
  const exists = dir && STAMP.test(id) && fs.existsSync(path.join(dir, `${id}.json`));
  if (!dir || !exists || (user && !auth.isAdmin(user) && teamOf(readMeta(dir, id)) !== user.team)) {
    res.status(404).json({ error: "Diese gespeicherte Erkennung gibt es nicht mehr." });
    return undefined;
  }
  return { dir, id };
}

app.get("/api/history", (_req, res) => {
  const dir = historyDir();
  if (!dir || !fs.existsSync(dir)) {
    res.json({ entries: [], teams: [], admin: false });
    return;
  }
  const user = auth.user(res);
  const admin = auth.isAdmin(user);
  const teams = auth.teams();
  const ids = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json") && !name.endsWith(".edit.json") && !name.endsWith(".meta.json"))
    .map((name) => name.slice(0, -5))
    .filter((id) => STAMP.test(id))
    .sort()
    .reverse();
  const entries = ids
    .flatMap((id) => {
      const meta = readMeta(dir, id);
      const team = teamOf(meta);
      if (user && !admin && team !== user.team) return [];
      return [{ id, meta, team }];
    })
    .slice(0, 60)
    .flatMap(({ id, meta, team }) => {
      const saved = readSaved(dir, id);
      if (!saved) return [];
      // 2026-11-27T20-12-36-123Z -> ISO-Zeit
      const time = id.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d+)Z$/, "T$1:$2:$3.$4Z");
      return [
        {
          id,
          time,
          title: meta.name || saved.plan.title,
          project: meta.project,
          rooms: saved.plan.rooms.map((r) => r.name),
          edited: saved.edited,
          team,
          teamName: teams.find((t) => t.id === team)?.name,
          by: meta.userName,
        },
      ];
    });
  res.json({ entries, teams: admin ? teams : [], admin });
});

app.get("/api/history/:id", (req, res) => {
  const found = savedFor(req, res);
  if (!found) return;
  const { dir, id } = found;
  const saved = readSaved(dir, id);
  if (!saved) {
    res.status(404).json({ error: "Diese gespeicherte Erkennung gibt es nicht mehr." });
    return;
  }
  let image: string | undefined;
  for (const ext of ["jpeg", "png", "webp"]) {
    const file = path.join(dir, `${id}.${ext}`);
    if (fs.existsSync(file)) image = `data:image/${ext};base64,${fs.readFileSync(file).toString("base64")}`;
  }
  res.json({ plan: saved.plan, image, edited: saved.edited });
});

/** Umbenennen und, für Admins, in ein anderes Team verschieben */
app.patch("/api/history/:id", (req, res) => {
  const found = savedFor(req, res);
  if (!found) return;
  const meta = readMeta(found.dir, found.id);
  if (typeof req.body?.name === "string") meta.name = req.body.name.trim().slice(0, 80);
  if (typeof req.body?.project === "string") {
    const project = req.body.project.trim().slice(0, 80);
    if (project) meta.project = project;
    else delete meta.project;
  }
  if (typeof req.body?.team === "string") {
    if (!auth.isAdmin(auth.user(res)) || !auth.teams().some((t) => t.id === req.body.team)) {
      res.status(403).json({ error: "Verschieben dürfen nur Administratoren, und nur in ein vorhandenes Team." });
      return;
    }
    meta.team = req.body.team;
  }
  writeMeta(found.dir, found.id, meta);
  res.json({ ok: true });
});

/** Löscht eine Erkennung samt Bild, bearbeitetem Stand und Zuordnung */
app.delete("/api/history/:id", (req, res) => {
  const found = savedFor(req, res);
  if (!found) return;
  for (const ext of ["json", "edit.json", "meta.json", "jpeg", "png", "webp"]) {
    fs.rmSync(path.join(found.dir, `${found.id}.${ext}`), { force: true });
  }
  res.json({ ok: true });
});

/** Speichert den bearbeiteten Stand zu einer Erkennung. Die Erkennung selbst bleibt erhalten. */
app.put("/api/history/:id", (req, res) => {
  const found = savedFor(req, res);
  if (!found) return;
  const { dir, id } = found;
  const parsed = FloorPlan.safeParse(req.body?.plan);
  if (!parsed.success) {
    res.status(400).json({ error: "Der Plan hat nicht das erwartete Format." });
    return;
  }
  fs.writeFileSync(path.join(dir, `${id}.edit.json`), JSON.stringify(parsed.data, null, 2));
  res.json({ ok: true });
});

app.delete("/api/history/:id/edit", (req, res) => {
  const found = savedFor(req, res);
  if (!found) return;
  fs.rmSync(path.join(found.dir, `${found.id}.edit.json`), { force: true });
  res.json({ ok: true });
});

// ---------- Adresse suchen (OpenStreetMap Nominatim) ----------

const geoCache = new Map<string, unknown>();
let geoNext = 0;
app.get("/api/geocode", async (req, res) => {
  const q = String(req.query.q ?? "").trim().slice(0, 200);
  if (q.length < 3) {
    res.status(400).json({ error: "Bitte eine Adresse eingeben." });
    return;
  }
  const hit = geoCache.get(q.toLowerCase());
  if (hit) {
    res.json(hit);
    return;
  }
  try {
    // Nominatim erlaubt höchstens eine Anfrage je Sekunde
    const wait = Math.max(0, geoNext - Date.now());
    geoNext = Date.now() + wait + 1100;
    if (wait) await new Promise((done) => setTimeout(done, wait));
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&accept-language=de&q=${encodeURIComponent(q)}`;
    const response = await fetch(url, { headers: { "User-Agent": `Planwandler/1.0 (${process.env.PASSKEY_RP_ID ?? "selbst gehostet"})` } });
    const list = (await response.json()) as { lat: string; lon: string; display_name: string }[];
    if (!response.ok || !list.length) {
      res.status(404).json({ error: "Zu dieser Adresse wurde nichts gefunden." });
      return;
    }
    const found = { lat: Number(list[0].lat), lon: Number(list[0].lon), name: list[0].display_name };
    if (geoCache.size > 500) geoCache.clear();
    geoCache.set(q.toLowerCase(), found);
    res.json(found);
  } catch {
    res.status(502).json({ error: "Die Adresssuche ist gerade nicht erreichbar." });
  }
});

// ---------- Schriften und Banner ----------

const assetsDir = () => process.env.FLOORPLAN_ASSETS_DIR;
const SAFE = /^[A-Za-z0-9_-]{1,80}$/;
const FONT_EXT = ["ttf", "otf", "woff", "woff2"];
const sub = (name: string) => {
  const dir = assetsDir();
  if (!dir) return undefined;
  const full = path.join(dir, name);
  fs.mkdirSync(full, { recursive: true });
  return full;
};
const slug = (name: string) =>
  name.normalize("NFKD").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

app.get("/api/fonts", (_req, res) => {
  const dir = sub("fonts");
  const files = dir ? fs.readdirSync(dir).filter((f) => FONT_EXT.includes(f.split(".").pop()!)) : [];
  res.json(files.sort().map((f) => ({ id: f.replace(/\.[^.]+$/, ""), file: f })));
});

app.get("/api/fonts/:id", (req, res) => {
  const dir = sub("fonts");
  const file = dir && SAFE.test(req.params.id) && fs.readdirSync(dir).find((f) => f.replace(/\.[^.]+$/, "") === req.params.id);
  if (!dir || !file) {
    res.status(404).end();
    return;
  }
  res.sendFile(path.join(dir, file));
});

app.post("/api/fonts", (req, res) => {
  const dir = sub("fonts");
  const name = String(req.body?.name ?? "");
  const ext = name.split(".").pop()!.toLowerCase();
  const id = slug(name.replace(/\.[^.]+$/, "").replace(/_/g, "-")).replace(/-/g, "_");
  const data = String(req.body?.data ?? "").replace(/^data:[^,]*,/, "");
  if (!dir || !id || !FONT_EXT.includes(ext) || !data) {
    res.status(400).json({ error: "Die Schrift konnte nicht gespeichert werden." });
    return;
  }
  for (const old of fs.readdirSync(dir)) if (old.replace(/\.[^.]+$/, "") === id) fs.rmSync(path.join(dir, old));
  fs.writeFileSync(path.join(dir, `${id}.${ext}`), Buffer.from(data, "base64"));
  res.json({ id });
});

app.get("/api/banners", (_req, res) => {
  const dir = sub("banners");
  const list: unknown[] = [];
  for (const f of dir ? fs.readdirSync(dir).filter((x) => x.endsWith(".json")).sort() : []) {
    try {
      list.push({ id: f.slice(0, -5), banner: Banner.parse(JSON.parse(fs.readFileSync(path.join(dir!, f), "utf8"))) });
    } catch (error) {
      console.error(`Banner ${f} ist nicht lesbar:`, error);
    }
  }
  res.json(list);
});

app.put("/api/banners", (req, res) => {
  const dir = sub("banners");
  const parsed = Banner.safeParse(req.body?.banner);
  const id = parsed.success ? slug(parsed.data.name) : "";
  if (!dir || !parsed.success || !id || /<script|\son\w+\s*=|foreignObject|javascript:/i.test(parsed.data.svg)) {
    res.status(400).json({ error: "Der Banner konnte nicht gespeichert werden. Er braucht einen Namen." });
    return;
  }
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(parsed.data));
  res.json({ id });
});

app.delete("/api/banners/:id", (req, res) => {
  const dir = sub("banners");
  if (dir && SAFE.test(req.params.id)) fs.rmSync(path.join(dir, `${req.params.id}.json`), { force: true });
  res.json({ ok: true });
});

const dist = path.join(root, "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
}

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => {
  console.log(`FloorplanGenerator läuft auf http://localhost:${port}`);
  resumeJobs();
});
