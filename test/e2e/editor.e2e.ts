import assert from "node:assert/strict";
import fs from "node:fs";
import { after, before, test } from "node:test";
import { SAVED, SAVED_UPPER, startApp, type App } from "./harness.ts";

let app: App;
before(async () => {
  app = await startApp();
});
after(async () => {
  assert.deepEqual(app.errors, [], "Fehler in der Browser-Konsole");
  await app.close();
});

const cells = () =>
  app.page.evaluate(() => [...document.querySelectorAll("#body-cells .cell:not(.head)")].map((r) => [r.querySelector("select")!.value, r.querySelector<HTMLInputElement>("input[type=number]")!.value]));

test("gespeicherte Erkennung öffnet sich über die Adresse", async () => {
  assert.equal(await app.page.locator("#save").textContent(), "Gespeichert");
  assert.equal((await app.stored()).rooms.length > 3, true);
});

test("Schacht aufziehen, teilen und Arten vergeben", async () => {
  await app.page.click('[data-tool="body-add"]');
  await app.drag([866, 4], [904, 27]);
  assert.equal((await cells()).length, 1);
  const items = await app.menu(880, 12, "Schacht teilen");
  assert.ok(items.some((t) => t.includes("Maße eingeben")));
  assert.equal((await cells()).length, 2);
  await app.menu(870, 12, "Art: Schornstein");
  await app.menu(895, 12, "Art: Abluft");
  assert.deepEqual((await cells()).map((c) => c[0]), ["flue", "exhaust"]);
});

test("Änderungen werden automatisch gespeichert und überstehen ein Neuladen", async () => {
  await app.settled();
  const shafts = (await app.stored()).furniture.filter((f: any) => f.type === "shaft");
  assert.deepEqual(shafts.at(-1).cells.map((c: any) => c.kind), ["flue", "exhaust"]);
  await app.open();
  await app.click(880, 12);
  assert.equal((await cells()).length, 2);
});

test("Eigene Wand ziehen rastet an die Wände", async () => {
  await app.page.keyboard.press("Escape");
  const before = (await app.stored()).walls.length;
  await app.page.click('[data-tool="wall-add"]');
  await app.drag([100, 200], [250, 206]);
  await app.settled();
  const walls = (await app.stored()).walls;
  assert.equal(walls.length, before + 1);
  const w = walls.at(-1);
  assert.equal(Math.abs(w.a.y - w.b.y) < 0.01, true, "Wand liegt waagerecht");
});

test("Wohnflächenaufstellung rechnet Balkon anteilig und Schrägen ab", async () => {
  await app.page.click("#area-open");
  const total = async () => Number((await app.page.locator("#area-total").textContent())!.replace(",", "."));
  const before = await total();
  assert.ok(before > 50 && before < 150, `Summe ${before}`);
  const row = app.page.locator("#area-table tbody tr", { hasText: "Eltern" });
  await row.locator('[data-field="none"]').fill("2");
  await row.locator('[data-field="none"]').blur();
  assert.ok(Math.abs((await total()) - (before - 2)) < 0.011);
  await app.page.click("#area-close");
});

test("PDF-Export liefert ein PDF im Format A4 quer", async () => {
  await app.page.click("#dl");
  const [file] = await Promise.all([app.page.waitForEvent("download"), app.page.click("#pdf")]);
  const data = fs.readFileSync(await file.path());
  assert.equal(data.subarray(0, 5).toString(), "%PDF-");
  assert.ok(data.includes("/MediaBox [0 0 841.89 595.28]"));
  assert.ok(data.length > 100000);
  if (process.env.E2E_PDF) fs.copyFileSync(await file.path(), process.env.E2E_PDF);
});

test("Geschosse eines Objekts lassen sich umschalten und zählen gemeinsam", async () => {
  await app.page.evaluate(
    async (ids) => {
      for (const id of ids) await fetch(`/api/history/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ project: "Musterhaus" }) });
    },
    [SAVED, SAVED_UPPER],
  );
  await app.open();
  const floors = app.page.locator("#floors button");
  await floors.first().waitFor();
  assert.deepEqual(await floors.allTextContents(), ["Erdgeschoss", "Obergeschoss"]);
  await app.page.click("#area-open");
  await app.page.locator("#area-object").waitFor();
  const num = async (id: string) => Number((await app.page.locator(id).textContent())!.replace(",", "."));
  assert.ok((await num("#area-object")) > (await num("#area-total")) * 1.5);
  await app.page.click("#area-close");
  await floors.nth(1).click();
  await app.page.waitForFunction((id) => location.hash === `#plan=${id}`, SAVED_UPPER);
  assert.equal(await app.page.locator("#floors button.active").textContent(), "Obergeschoss");
  await app.open();
});

test("Erkannte Wand wandert als Ganzes, die Ecke zieht beide Wände", async () => {
  await app.page.keyboard.press("Escape");
  await app.page.click('[data-tool="select"]');
  const room = async (name: string) => (await app.stored()).rooms.find((r: any) => r.name === name).polygon as { x: number; y: number }[];
  const bottom = (poly: { y: number }[]) => Math.max(...poly.map((q) => q.y));
  const flur = bottom(await room("Flur"));
  const eltern = bottom(await room("Eltern"));
  assert.equal(flur, eltern, "Unterkanten liegen in einer Flucht");
  // Unterkante des Flurs von innen greifen und 20 cm nach oben ziehen: Eltern und Wohnen kommen mit
  await app.click(480, flur - 3);
  await app.drag([480, flur - 3], [480, flur - 23]);
  await app.settled();
  assert.equal(bottom(await room("Flur")), flur - 20);
  assert.equal(bottom(await room("Eltern")), eltern - 20);
  assert.equal(bottom(await room("Wohnen")), flur - 20);
  // Ecke unten rechts im Wohnen: nach links oben ziehen, beide Wände wandern
  const before = await room("Wohnen");
  const right = Math.max(...before.map((q) => q.x));
  await app.click(1207, flur - 22);
  const corners = await app.page.evaluate(() =>
    [...document.querySelectorAll('#graphic svg rect[fill="#fff"][stroke="#2f7fd1"]')].map((r) => r.getAttribute("transform")!.match(/translate\(([-\d.]+) ([-\d.]+)\)/)!.slice(1).map(Number)),
  );
  const corner = corners.find(([x, y]) => Math.abs(x - right) < 1 && Math.abs(y - (flur - 20)) < 1);
  assert.ok(corner, `Eckgriff vorhanden: ${JSON.stringify(corners)}`);
  await app.drag(corner as [number, number], [right - 30, flur - 50]);
  await app.settled();
  const after = await room("Wohnen");
  assert.equal(Math.max(...after.map((q) => q.x)), right - 30);
  assert.equal(bottom(after), flur - 50);
  for (let i = 0; i < after.length; i++) {
    const a = after[i];
    const b = after[(i + 1) % after.length];
    assert.ok(Math.min(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) < 0.01, "Kanten bleiben rechtwinklig");
  }
});

test("Touch: zwei Finger zoomen, ohne den Plan zu ändern", async () => {
  await app.page.keyboard.press("Escape");
  await app.settled();
  const before = JSON.stringify(await app.stored());
  const viewBox = () => app.page.evaluate(() => document.querySelector("#graphic svg")!.getAttribute("viewBox")!.split(" ").map(Number));
  const wide = (await viewBox())[2];
  const [cx, cy] = await app.at(600, 240);
  const cdp = await app.page.context().newCDPSession(app.page);
  const touch = (type: string, points: [number, number][]) => cdp.send("Input.dispatchTouchEvent", { type: type as "touchStart", touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await touch("touchStart", [[cx - 40, cy]]);
  await touch("touchStart", [[cx - 40, cy], [cx + 40, cy]]);
  for (const d of [60, 90, 120, 160]) await touch("touchMove", [[cx - d, cy], [cx + d, cy]]);
  await touch("touchEnd", []);
  await app.page.waitForTimeout(300);
  assert.ok((await viewBox())[2] < wide / 2, "Ausschnitt ist vergrößert");
  await app.settled();
  assert.equal(JSON.stringify(await app.stored()), before);
  await app.page.click("#zoom-reset");
});

test("3D-Ansicht öffnet sich", async () => {
  await app.page.click('[data-view="3d"]');
  await app.page.waitForSelector("#stage3d canvas", { timeout: 15000 });
  await app.page.waitForTimeout(1500);
  // Mitte des Betts in Bildschirmkoordinaten suchen: An der Stelle wählt ein Klick ein Möbel
  const box = (await app.page.locator("#stage3d canvas").boundingBox())!;
  const bed = (await app.stored()).furniture.findIndex((f: any) => f.type === "bed_double");
  const before = (await app.stored()).furniture[bed];
  let hit: [number, number] | undefined;
  for (let gy = 0.2; gy < 0.9 && !hit; gy += 0.05)
    for (let gx = 0.1; gx < 0.9 && !hit; gx += 0.04) {
      await app.page.mouse.click(box.x + box.width * gx, box.y + box.height * gy);
      if ((await app.page.locator("#pick3d-name").textContent()) === "Doppelbett" && (await app.page.locator("#pick3d").isVisible())) hit = [box.x + box.width * gx, box.y + box.height * gy];
    }
  assert.ok(hit, "Bett in 3D gefunden");
  await app.page.mouse.move(hit[0], hit[1]);
  await app.page.mouse.down();
  await app.page.mouse.move(hit[0] + 30, hit[1] + 10, { steps: 5 });
  await app.page.mouse.up();
  await app.settled();
  const after = (await app.stored()).furniture[bed];
  assert.ok(Math.hypot(after.x - before.x, after.y - before.y) > 5, "Bett wurde verschoben");
});
