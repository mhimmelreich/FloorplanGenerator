import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { toExchange } from "../shared/exchange.ts";
import { FloorPlan } from "../shared/schema.ts";

test("Austauschformat: Wände als Objekte mit Achse und Stärke", () => {
  const plan = FloorPlan.parse(JSON.parse(fs.readFileSync(new URL("../examples/wohnung-mitte.json", import.meta.url), "utf8")));
  const out = toExchange(plan);
  assert.equal(out.rooms.length, plan.rooms.length);
  assert.equal(out.openings.length, plan.doors.length + plan.windows.length + plan.passages.length);
  assert.ok(out.walls.length > 8 && out.walls.length < 120, `Wandstücke: ${out.walls.length}`);
  // Innenwand zwischen Eltern (bis x=326) und Flur/Bad (ab x=350): Achse bei 338, 24 cm stark
  const inner = out.walls.find((w) => w.a.x === 338 && w.b.x === 338 && w.thickness === 24);
  assert.ok(inner, "Innenwand zwischen Eltern und Bad gefunden");
  // Außenwand links: 30 cm stark, Achse 15 cm außerhalb der Raumkante
  assert.ok(out.walls.some((w) => w.a.x === -15 && w.b.x === -15 && w.thickness === 30));
  for (const w of out.walls) assert.ok(w.thickness > 0 && Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) >= w.thickness - 0.01);
});
