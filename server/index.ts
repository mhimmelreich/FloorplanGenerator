import express from "express";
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

app.get("/api/example", (_req, res) => {
  res.type("json").send(fs.readFileSync(path.join(root, "examples/wohnung-mitte.json")));
});

app.post("/api/analyze", async (req, res) => {
  const { image, hint, title } = req.body ?? {};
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
  try {
    const plan = await analyzeFloorPlan({
      imageBase64: match[2],
      mediaType,
      hint: typeof hint === "string" ? hint : undefined,
      title: typeof title === "string" ? title : undefined,
    });
    res.json({ plan });
  } catch (error) {
    if (error instanceof AnalyzeError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.error(error);
    res.status(500).json({ error: "Die Analyse ist fehlgeschlagen." });
  }
});

const dist = path.join(root, "dist");
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
}

const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => {
  console.log(`FloorplanGenerator läuft auf http://localhost:${port}`);
});
