import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { FloorPlan } from "../shared/schema.ts";
import { straighten } from "../shared/straighten.ts";

const plan = () => FloorPlan.parse(JSON.parse(fs.readFileSync(new URL("../examples/wohnung-mitte.json", import.meta.url), "utf8")));

test("Geradeziehen lässt einen sauberen Plan unverändert", () => {
  const p = plan();
  const before = JSON.stringify(p);
  assert.equal(straighten(p), 0);
  assert.equal(JSON.stringify(p), before);
});

test("Geradeziehen macht schiefe Kanten rechtwinklig und bringt Fluchten zusammen", () => {
  const p = plan();
  const clean = plan();
  // Jede Ecke um bis zu 2 cm verwackeln, wie bei einem schlechten Scan
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 4;
  for (const room of p.rooms) for (const q of room.polygon) ((q.x += noise()), (q.y += noise()));
  assert.ok(straighten(p) > 0);
  for (const [ri, room] of p.rooms.entries()) {
    const n = room.polygon.length;
    for (let i = 0; i < n; i++) {
      const a = room.polygon[i];
      const b = room.polygon[(i + 1) % n];
      const dx = Math.abs(a.x - b.x);
      const dy = Math.abs(a.y - b.y);
      assert.ok(Math.min(dx, dy) < 0.001, `Raum ${room.name}: Kante ${i} ist achsparallel`);
      assert.ok(Math.abs(a.x - clean.rooms[ri].polygon[i].x) < 3 && Math.abs(a.y - clean.rooms[ri].polygon[i].y) < 3, "Ecke bleibt in der Nähe");
    }
  }
  // Oberkanten von Eltern und Bad lagen in einer Flucht und tun es wieder
  const top = (name: string) => Math.min(...p.rooms.find((r) => r.name === name)!.polygon.map((q) => q.y));
  assert.equal(top("Eltern"), top("Bad"));
});

test("Geradeziehen lässt echte Schrägen stehen", () => {
  const p = plan();
  const room = p.rooms[0];
  room.polygon = [
    { x: 0, y: 0 },
    { x: 300, y: 0 },
    { x: 400, y: 100 },
    { x: 400, y: 400 },
    { x: 0, y: 400 },
  ];
  straighten(p);
  assert.deepEqual(room.polygon[2], { x: 400, y: 100 });
  assert.deepEqual(room.polygon[1], { x: 300, y: 0 });
});
