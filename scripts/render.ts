// Rendert eine Grundriss-JSON-Datei als SVG: npm run render -- eingabe.json ausgabe.svg
import fs from "node:fs";
import { FloorPlan } from "../shared/schema.ts";
import { renderSvg } from "../shared/render.ts";

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error("Aufruf: npm run render -- <grundriss.json> <ausgabe.svg>");
  process.exit(1);
}
const plan = FloorPlan.parse(JSON.parse(fs.readFileSync(input, "utf8")));
fs.writeFileSync(output, renderSvg(plan));
console.log(`Geschrieben: ${output}`);
