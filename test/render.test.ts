import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FloorPlan } from "../shared/schema.ts";
import { renderSvg } from "../shared/render.ts";

const example = () =>
  FloorPlan.parse(JSON.parse(fs.readFileSync("examples/wohnung-mitte.json", "utf8")));

const count = (svg: string, needle: string) => svg.split(needle).length - 1;

test("Beispiel wird vollständig gezeichnet", () => {
  const plan = example();
  const svg = renderSvg(plan);
  assert.equal(count(svg, 'stroke-dasharray="3 4"'), plan.doors.length * 2, "Türblatt und Bogen je Tür");
  assert.equal(count(svg, 'fill="#bfe3ea"'), plan.windows.length, "ein Glasstreifen je Fenster");
  assert.equal(count(svg, "<text"), plan.rooms.length + 2, "Raumnamen, Überschrift, Hinweis");
  assert.equal(count(svg, 'fill="#d5463d"'), 5, "vier Stühle und Eingangspfeil");
});

test("Ungenau platzierte Öffnungen werden in die Wand eingepasst", () => {
  const plan = example();
  // Eingangstür 12 cm neben der Wandachse und leicht schräg angegeben
  plan.doors[5].a = { x: 655, y: 503 };
  plan.doors[5].b = { x: 743, y: 499 };
  const svg = renderSvg(plan);
  assert.equal(count(svg, 'stroke-dasharray="3 4"'), plan.doors.length * 2);
});

test("Öffnungen ohne Wand werden ausgelassen statt falsch gezeichnet", () => {
  const plan = example();
  plan.windows.push({ a: { x: 100, y: 200 }, b: { x: 200, y: 200 }, width: 100 });
  const svg = renderSvg(plan);
  assert.equal(count(svg, 'fill="#bfe3ea"'), plan.windows.length - 1);
});
