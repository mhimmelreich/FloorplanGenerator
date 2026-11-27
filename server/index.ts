import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeFloorPlan, AnalyzeError } from "./analyze.ts";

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
      saveDebug(match[2], mediaType, plan);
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
  res.json({ status: job.status, plan: job.plan, cost: job.cost, error: job.error });
});

interface Job {
  status: "running" | "done" | "error";
  started: number;
  plan?: unknown;
  cost?: unknown;
  error?: string;
}
const jobs = new Map<string, Job>();
// Aufträge nach einer Stunde vergessen
setInterval(() => {
  for (const [id, job] of jobs) if (Date.now() - job.started > 3_600_000) jobs.delete(id);
}, 600_000).unref();

/** Legt Eingabebild und erkanntes Modell ab, wenn FLOORPLAN_DEBUG_DIR gesetzt ist. */
function saveDebug(imageBase64: string, mediaType: string, plan: unknown) {
  const dir = process.env.FLOORPLAN_DEBUG_DIR;
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    fs.writeFileSync(path.join(dir, `${stamp}.${mediaType.split("/")[1]}`), Buffer.from(imageBase64, "base64"));
    fs.writeFileSync(path.join(dir, `${stamp}.json`), JSON.stringify(plan, null, 2));
  } catch (error) {
    console.error("Debug-Ablage fehlgeschlagen:", error);
  }
}

const dist = path.join(root, "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
}

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => {
  console.log(`FloorplanGenerator läuft auf http://localhost:${port}`);
});
