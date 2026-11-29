// Klicktests im echten Browser. Start: npm run test:e2e
// Braucht Playwright samt Chromium (global oder als Abhängigkeit installiert).
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = path.resolve(import.meta.dirname, "../..");
export const PORT = 3190;
export const BASE = `http://localhost:${PORT}`;
/** Kennung der gespeicherten Erkennung, die jeder Testlauf vorfindet (Beispielplan) */
export const SAVED = "2026-01-01T00-00-00-000Z";
/** Zweite gespeicherte Erkennung, als weiteres Geschoss */
export const SAVED_UPPER = "2026-01-02T00-00-00-000Z";

type Page = import("playwright").Page;

export interface App {
  page: Page;
  errors: string[];
  /** Plankoordinaten (cm) in Bildschirmkoordinaten */
  at(x: number, y: number): Promise<[number, number]>;
  drag(a: [number, number], b: [number, number]): Promise<void>;
  click(x: number, y: number, button?: "left" | "right"): Promise<void>;
  /** Rechtsklick an der Stelle und Auswahl des Menüpunkts; liefert alle Menüpunkte */
  menu(x: number, y: number, text: string): Promise<string[]>;
  /** Der Plan, wie ihn der Server gespeichert hat */
  stored(): Promise<any>;
  /** Wartet, bis das automatische Speichern den Stand übernommen hat */
  settled(): Promise<void>;
  /** Öffnet die gespeicherte Erkennung (wieder) */
  open(): Promise<void>;
  close(): Promise<void>;
}

export async function startApp(): Promise<App> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "planwandler-e2e-"));
  const debug = path.join(tmp, "debug");
  fs.mkdirSync(debug);
  fs.copyFileSync(path.join(root, "examples/wohnung-mitte.json"), path.join(debug, `${SAVED}.json`));
  const upper = JSON.parse(fs.readFileSync(path.join(root, "examples/wohnung-mitte.json"), "utf8"));
  upper.title = "Obergeschoss";
  fs.writeFileSync(path.join(debug, `${SAVED_UPPER}.json`), JSON.stringify(upper));
  const server: ChildProcess = spawn(process.execPath, ["--import", "tsx", "server/index.ts"], {
    cwd: root,
    env: { ...process.env, APP_PASSWORD: "geheim", PORT: String(PORT), FLOORPLAN_DEBUG_DIR: debug, FLOORPLAN_ASSETS_DIR: path.join(tmp, "assets"), ANTHROPIC_API_KEY: "" },
    stdio: "ignore",
  });
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${BASE}/api/status`)).status < 500) break;
    } catch {
      if (i > 60) throw new Error("Server startet nicht");
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const { chromium } = require("playwright") as typeof import("playwright");
  const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(`${BASE}/login`);
  await page.fill("#name", "admin");
  await page.fill("#password", "geheim");
  await page.click("#submit");
  await page.waitForURL(`${BASE}/`);

  const app: App = {
    page,
    errors,
    at: (x, y) =>
      page.evaluate(
        ([x, y]) => {
          const svg = document.querySelector<SVGSVGElement>("#graphic svg")!;
          const q = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!);
          return [q.x, q.y] as [number, number];
        },
        [x, y],
      ),
    async drag(a, b) {
      const [x0, y0] = await app.at(...a);
      const [x1, y1] = await app.at(...b);
      await page.mouse.move(x0, y0);
      await page.mouse.down();
      await page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, { steps: 4 });
      await page.mouse.move(x1, y1, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(300);
    },
    async click(x, y, button = "left") {
      const [sx, sy] = await app.at(x, y);
      await page.mouse.click(sx, sy, { button });
      await page.waitForTimeout(250);
    },
    async menu(x, y, text) {
      await app.click(x, y, "right");
      const items = await page.locator("#ctxmenu button").allTextContents();
      await page.locator("#ctxmenu button", { hasText: text }).first().click();
      await page.waitForTimeout(250);
      return items;
    },
    async stored() {
      return (await page.evaluate(async (id) => (await fetch(`/api/history/${id}`)).json(), SAVED)).plan;
    },
    async settled() {
      await page.waitForTimeout(1800);
      await page.waitForFunction(() => document.querySelector("#save")?.textContent === "Gespeichert", undefined, { timeout: 10000 });
    },
    async open() {
      await page.goto(`${BASE}/#plan=${SAVED}`);
      await page.reload();
      await page.waitForSelector("#graphic svg");
      await page.waitForTimeout(500);
    },
    async close() {
      await browser.close();
      server.kill();
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
  await app.open();
  return app;
}
