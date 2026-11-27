import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeFloorPlan, AnalyzeError } from "./analyze.ts";
import { FloorPlan, upgradePlan } from "../shared/schema.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = express();
app.use(express.json({ limit: "30mb" }));

const MEDIA_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;

const hasCredentials = () =>
  Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

app.get("/api/status", (_req, res) => {
  res.json({ ready: hasCredentials() });
});

// Optionaler Zugangsschutz: Ist APP_PASSWORD gesetzt, verlangt die App HTTP Basic Auth
// (Benutzername beliebig). Schützt das API-Guthaben, wenn die App öffentlich erreichbar ist.
const password = process.env.APP_PASSWORD;
if (password) {
  const expected = crypto.createHash("sha256").update(password).digest();
  app.use((req, res, next) => {
    const header = req.headers.authorization ?? "";
    const decoded = header.startsWith("Basic ")
      ? Buffer.from(header.slice(6), "base64").toString("utf8")
      : "";
    const given = crypto.createHash("sha256").update(decoded.slice(decoded.indexOf(":") + 1)).digest();
    if (decoded && crypto.timingSafeEqual(given, expected)) {
      next();
      return;
    }
    res.set("WWW-Authenticate", 'Basic realm="FloorplanGenerator"').status(401).send("Anmeldung erforderlich");
  });
}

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
  const job: Job = { status: "running", started: Date.now() };
  jobs.set(id, job);
  console.log(`[${id}] Analyse gestartet`);
  analyzeFloorPlan({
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
  }).then(
    ({ plan, cost }) => {
      job.saved = saveDebug(match[2], mediaType, plan);
      job.status = "done";
      job.plan = plan;
      job.cost = cost;
      console.log(
        `[${id}] fertig nach ${Math.round((Date.now() - job.started) / 1000)} s, ${cost.inputTokens} Eingabe- und ${cost.outputTokens} Ausgabe-Token, ${cost.usd?.toFixed(3) ?? "?"} USD`,
      );
    },
    (error) => {
      job.status = "error";
      job.error =
        error instanceof AnalyzeError
          ? error.message
          : `Unerwarteter Fehler bei der Analyse: ${error instanceof Error ? error.message : String(error)}`;
      console.error(`[${id}] fehlgeschlagen:`, error);
    },
  );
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
function saveDebug(imageBase64: string, mediaType: string, plan: unknown): string | undefined {
  const dir = process.env.FLOORPLAN_DEBUG_DIR;
  if (!dir) return undefined;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    fs.writeFileSync(path.join(dir, `${stamp}.${mediaType.split("/")[1]}`), Buffer.from(imageBase64, "base64"));
    fs.writeFileSync(path.join(dir, `${stamp}.json`), JSON.stringify(plan, null, 2));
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

app.get("/api/history", (_req, res) => {
  const dir = historyDir();
  if (!dir || !fs.existsSync(dir)) {
    res.json([]);
    return;
  }
  const ids = fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json") && !name.endsWith(".edit.json"))
    .map((name) => name.slice(0, -5))
    .filter((id) => STAMP.test(id))
    .sort()
    .reverse()
    .slice(0, 40);
  res.json(
    ids.flatMap((id) => {
      const saved = readSaved(dir, id);
      if (!saved) return [];
      // 2026-11-27T20-12-36-123Z -> ISO-Zeit
      const time = id.replace(/T(\d{2})-(\d{2})-(\d{2})-(\d+)Z$/, "T$1:$2:$3.$4Z");
      return [{ id, time, title: saved.plan.title, rooms: saved.plan.rooms.map((r) => r.name), edited: saved.edited }];
    }),
  );
});

app.get("/api/history/:id", (req, res) => {
  const dir = historyDir();
  const id = req.params.id;
  const saved = dir && STAMP.test(id) ? readSaved(dir, id) : undefined;
  if (!dir || !saved) {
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

/** Speichert den bearbeiteten Stand zu einer Erkennung. Die Erkennung selbst bleibt erhalten. */
app.put("/api/history/:id", (req, res) => {
  const dir = historyDir();
  const id = req.params.id;
  if (!dir || !STAMP.test(id) || !fs.existsSync(path.join(dir, `${id}.json`))) {
    res.status(404).json({ error: "Diese gespeicherte Erkennung gibt es nicht mehr." });
    return;
  }
  const parsed = FloorPlan.safeParse(req.body?.plan);
  if (!parsed.success) {
    res.status(400).json({ error: "Der Plan hat nicht das erwartete Format." });
    return;
  }
  fs.writeFileSync(path.join(dir, `${id}.edit.json`), JSON.stringify(parsed.data, null, 2));
  res.json({ ok: true });
});

app.delete("/api/history/:id/edit", (req, res) => {
  const dir = historyDir();
  const id = req.params.id;
  if (dir && STAMP.test(id)) fs.rmSync(path.join(dir, `${id}.edit.json`), { force: true });
  res.json({ ok: true });
});

const dist = path.join(root, "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
}

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => {
  console.log(`FloorplanGenerator läuft auf http://localhost:${port}`);
});
