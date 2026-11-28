import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { FloorPlan } from "../shared/schema.ts";
import { clearDoorSwings, renderSvg } from "../shared/render.ts";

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

test("squareUp richtet fast rechtwinklige Wände aus und lässt schräge stehen", async () => {
  const { squareUp } = await import("../shared/schema.ts");
  const plan = {
    rooms: [{ polygon: [{ x: 0, y: 0 }, { x: 400, y: 6 }, { x: 396, y: 300 }, { x: 200, y: 420 }, { x: 2, y: 300 }] }],
    walls: [], doors: [], windows: [{ a: { x: 100, y: 2 }, b: { x: 200, y: 5 } }], passages: [],
  } as never;
  const p = squareUp(plan).rooms[0].polygon;
  assert.equal(p[0].y, p[1].y);
  assert.equal(p[1].x, p[2].x);
  assert.equal(p[4].x, p[0].x);
  assert.notEqual(p[2].y, p[3].y);
  const w = (plan as { windows: { a: { y: number }; b: { y: number } }[] }).windows[0];
  assert.equal(w.a.y, w.b.y);
});

test("Möbel bleiben aus den Schwenkbereichen der Türen", () => {
  const plan = example();
  assert.equal(clearDoorSwings(plan), 0, "das Beispiel ist frei");
  // Schrank quer vor die Tür des Schlafzimmers stellen
  const wardrobe = plan.furniture.find((f) => f.type === "wardrobe")!;
  wardrobe.x += 40;
  wardrobe.w += 80;
  assert.ok(clearDoorSwings(plan) >= 1, "der Schrank wird gekürzt oder verrückt");
  assert.equal(clearDoorSwings(plan), 0, "danach ist alles frei");
});
