import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { livingAreas } from "../shared/area.ts";
import { FloorPlan } from "../shared/schema.ts";

const plan = () => FloorPlan.parse(JSON.parse(fs.readFileSync(new URL("../examples/wohnung-mitte.json", import.meta.url), "utf8")));

test("Wohnfläche: Balkon zählt zu einem Viertel, die Summe passt zu den Zeilen", () => {
  const { rows, total } = livingAreas(plan());
  const balcony = rows.find((r) => r.name === "Balkon")!;
  assert.equal(balcony.share, 25);
  assert.ok(Math.abs(balcony.living - balcony.floor / 4) < 0.01);
  const eltern = rows.find((r) => r.name === "Eltern")!;
  assert.equal(eltern.living, eltern.floor);
  assert.ok(Math.abs(total - rows.reduce((s, r) => s + r.living, 0)) < 0.01);
});

test("Wohnfläche: Schrägen und Schächte werden abgezogen", () => {
  const p = plan();
  const room = p.rooms.find((r) => r.name === "Eltern")!;
  const before = livingAreas(p).rows.find((r) => r.id === room.id)!.living;
  room.half = 4;
  room.none = 2;
  p.furniture.push({ type: "shaft", x: room.polygon[0].x + 30, y: room.polygon[0].y + 30, w: 50, h: 40, rotation: 0, entry: 0, down: false });
  p.furniture.push({ type: "shaft", x: room.polygon[0].x + 100, y: room.polygon[0].y + 30, w: 20, h: 20, rotation: 0, entry: 0, down: false });
  const row = livingAreas(p).rows.find((r) => r.id === room.id)!;
  assert.equal(row.bodies, 0.2);
  assert.ok(Math.abs(row.living - (before - 0.2 - 2 - 2)) < 0.011);
});
