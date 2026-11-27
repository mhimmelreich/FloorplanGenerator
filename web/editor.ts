import type { FloorPlan, FurnitureType, Point } from "../shared/schema.ts";
import { apply, fit, invert, mul, type Mat } from "./warp.ts";
import {
  distToSegment,
  inPolygon,
  centroid,
  furnitureHandles,
  liesOnWall,
  renderSvg,
  snapEdges,
  wallProbe,
  type Handle,
  type Selection,
} from "../shared/render.ts";

/** Möbel, die sich im Editor hinzufügen lassen: Bezeichnung, Breite, Tiefe in cm */
export const CATALOG: Record<FurnitureType, [string, number, number]> = {
  bed_double: ["Doppelbett", 180, 200],
  bed_single: ["Einzelbett", 90, 200],
  bed_water: ["Wasserbett", 200, 220],
  nightstand: ["Nachttisch", 45, 45],
  wardrobe: ["Schrank", 200, 60],
  sofa: ["Sofa", 200, 90],
  sofa_corner: ["Eckcouch", 270, 210],
  armchair: ["Sessel", 80, 80],
  coffee_table: ["Couchtisch", 110, 55],
  dining_table: ["Esstisch", 140, 80],
  chair: ["Stuhl", 45, 45],
  desk: ["Schreibtisch", 140, 70],
  shelf: ["Regal", 120, 40],
  tv_unit: ["TV-Möbel", 160, 45],
  kitchen_counter: ["Küchenzeile", 180, 60],
  stove: ["Herd", 60, 60],
  sink: ["Spüle", 60, 90],
  fridge: ["Kühlschrank", 60, 60],
  bathtub: ["Badewanne", 170, 75],
  shower: ["Dusche", 90, 90],
  toilet: ["WC", 38, 60],
  washbasin: ["Waschbecken", 60, 48],
  washing_machine: ["Waschmaschine", 60, 60],
  plant: ["Pflanze", 50, 50],
  balcony_table: ["Balkontisch", 70, 70],
  balcony_chair: ["Balkonstuhl", 50, 50],
  flower_box: ["Blumenkasten", 60, 16],
  shaft: ["Schacht/Kamin", 40, 40],
};

type Tool = "select" | "wall-add" | "wall-pick" | "wall-remove" | "trace";
type Orient = "auto" | "h" | "v" | "ref" | "free";
type Furniture = FloorPlan["furniture"][number];

const HINTS: Record<Tool, string> = {
  select:
    "Möbel, Raumnamen, Türen und eingezogene Mauern anklicken. Möbel ziehen, an den Griffen skalieren und am runden Griff drehen. Alt hält das Einrasten an. Tasten: R dreht um 90°, Entf löscht, Strg+Z macht rückgängig.",
  "wall-add": "Ziehe eine Linie, wo die neue Mauer stehen soll. Die Länge bestimmst du, Dicke und Ausrichtung kommen aus der Leiste. Enden nahe einer Wand schließen von selbst an.",
  "wall-pick": "Klicke auf eine vorhandene Wand, um ihre Dicke und Richtung als Referenz zu übernehmen.",
  "wall-remove": "Ziehe eine Linie entlang des Wandstücks, das entfernt werden soll.",
  trace:
    "Greife im Pauspapier eine markante Ecke und ziehe sie auf dieselbe Ecke im Ergebnis. Der erste Punkt verschiebt, der zweite dreht und skaliert, ab dem dritten wird entzerrt. Beliebig viele Punkte sind möglich, ab dem fünften wird über alle ausgeglichen. Punkte lassen sich nachziehen, ein Rechtsklick entfernt einen Punkt.",
};

/** Editor für das fertige Ergebnis: arbeitet direkt auf dem Grundriss-Modell und zeichnet es neu. */
export class Editor {
  private plan?: FloorPlan;
  private selected?: Selection;
  private tool: Tool = "select";
  private undoStack: string[] = [];
  private drag?: {
    start: Point;
    origin: Point;
    moved: boolean;
    handle?: Handle;
    /** Zustand des Möbels beim Greifen */
    from?: Furniture;
    edges?: { a: Point; b: Point }[];
  };
  private guide?: { a: Point; b: Point; remove: boolean; thickness?: number };
  private orient: Orient = "auto";
  /** Richtung der Referenzwand in Grad, sobald eine übernommen wurde */
  private refAngle?: number;
  private frame = 0;
  /** Pauspapier: Lage des Originalplans in Plankoordinaten (cm) */
  /** Pauspapier: Abbildung von Bildkoordinaten (0 bis 1) auf Plankoordinaten (cm) */
  private trace?: Mat;
  private traceStart?: Mat;
  /** Von Hand gesetzte Passpunkte: Bildposition (u, v) und Ziel im Plan (x, y) */
  private pins: { u: number; v: number; x: number; y: number }[] = [];
  private pinDrag?: { index: number; base: Mat };

  constructor(
    private readonly container: HTMLElement,
    private readonly ui: {
      hint: HTMLElement;
      tools: HTMLButtonElement[];
      add: HTMLSelectElement;
      rotate: HTMLButtonElement;
      hinge: HTMLButtonElement;
      swing: HTMLButtonElement;
      entrance: HTMLButtonElement;
      remove: HTMLButtonElement;
      undo: HTMLButtonElement;
      traceImage: HTMLImageElement;
      traceOpacity: HTMLInputElement;
      traceControls: HTMLElement;
      traceReset: HTMLButtonElement;
      tracePins: HTMLElement;
      wallOptions: HTMLElement;
      wallThickness: HTMLInputElement;
      wallOrient: HTMLButtonElement[];
      furnOptions: HTMLElement;
      furnW: HTMLInputElement;
      furnH: HTMLInputElement;
      furnRot: HTMLInputElement;
      snap: HTMLInputElement;
    },
  ) {
    for (const [type, [label]] of Object.entries(CATALOG)) {
      ui.add.append(new Option(label, type));
    }
    for (const button of ui.tools) {
      button.addEventListener("click", () => this.setTool(button.dataset.tool as Tool));
    }
    ui.add.addEventListener("change", () => {
      if (ui.add.value) this.addFurniture(ui.add.value as FurnitureType);
      ui.add.value = "";
    });
    ui.rotate.addEventListener("click", () => this.rotate());
    ui.hinge.addEventListener("click", () => this.flipDoor("hinge"));
    ui.swing.addEventListener("click", () => this.flipDoor("swing"));
    ui.entrance.addEventListener("click", () => this.setEntrance());
    ui.remove.addEventListener("click", () => this.remove());
    ui.undo.addEventListener("click", () => this.undo());
    for (const button of ui.wallOrient) {
      button.addEventListener("click", () => {
        this.orient = button.dataset.orient as Orient;
        this.render();
      });
    }
    ui.wallThickness.addEventListener("change", () => {
      const wall = this.selected?.kind === "wall" ? this.plan?.walls[this.selected.index] : undefined;
      const value = this.thickness();
      ui.wallThickness.value = String(value);
      if (!wall || wall.thickness === value) return;
      this.remember();
      wall.thickness = value;
      this.render();
    });
    for (const [input, key] of [
      [ui.furnW, "w"],
      [ui.furnH, "h"],
      [ui.furnRot, "rotation"],
    ] as const) {
      input.addEventListener("change", () => {
        const f = this.selected?.kind === "furniture" ? this.plan?.furniture[this.selected.index] : undefined;
        const value = Number(input.value);
        if (!f || !Number.isFinite(value)) return;
        this.remember();
        f[key] = key === "rotation" ? ((value % 360) + 360) % 360 : Math.max(5, value);
        this.render();
      });
    }
    container.addEventListener("contextmenu", (event) => {
      if (this.tool !== "trace") return;
      event.preventDefault();
      const p = this.point(event);
      const index = p ? this.pins.findIndex((pin) => Math.hypot(pin.x - p.x, pin.y - p.y) <= this.unit() * 1.4) : -1;
      if (index < 0) return;
      this.pins.splice(index, 1);
      this.placeTrace();
    });
    container.addEventListener("pointerdown", (event) => this.down(event));
    container.addEventListener("pointermove", (event) => this.move(event));
    container.addEventListener("pointerup", () => this.up());
    container.addEventListener("pointercancel", () => this.up());
    ui.traceImage.addEventListener("load", () => this.placeTrace());
    ui.traceReset.addEventListener("click", () => {
      this.trace = this.traceStart;
      this.pins = [];
      this.placeTrace();
    });
    ui.traceOpacity.addEventListener("input", () => this.placeTrace());
    window.addEventListener("resize", () => this.placeTrace());
    document.addEventListener("keydown", (event) => this.key(event));
    this.setTool("select");
  }

  setPlan(plan: FloorPlan) {
    this.plan = plan;
    this.selected = undefined;
    this.undoStack = [];
    this.setTool("select");
  }

  /**
   * Legt den Originalplan als Pauspapier über das Ergebnis. `box` ist die vom Modell gemeldete
   * Lage der Wohnung im Bild (Anteile 0 bis 1); ohne Bild wird das Pauspapier abgeschaltet.
   */
  setTrace(image?: string, plan?: FloorPlan) {
    this.ui.traceControls.hidden = !image;
    this.trace = undefined;
    this.pins = [];
    if (!image || !plan) {
      this.placeTrace();
      return;
    }
    const pts = plan.rooms.flatMap((r) => r.polygon);
    const minX = Math.min(...pts.map((p) => p.x));
    const maxX = Math.max(...pts.map((p) => p.x));
    const minY = Math.min(...pts.map((p) => p.y));
    const maxY = Math.max(...pts.map((p) => p.y));
    // Erste Wahl: Passpunkte der Erkennung, affin ausgeglichen
    const anchors = (plan.imageAnchors ?? []).filter((a) => a.u >= -0.1 && a.u <= 1.1 && a.v >= -0.1 && a.v <= 1.1);
    let m = anchors.length >= 3 ? fit(anchors.map((a) => [{ x: a.u, y: a.v }, { x: a.x, y: a.y }]), true) : undefined;
    if (m) {
      // Nur übernehmen, wenn das Bild nicht gespiegelt oder unsinnig groß bzw. klein abgebildet wird
      const det = m[0] * m[4] - m[1] * m[3];
      const area = (maxX - minX) * (maxY - minY);
      if (!(det > area * 0.5 && det < area * 60)) m = undefined;
    }
    if (!m) {
      const box = plan.imageBox;
      const valid = box && box.x1 - box.x0 > 0.05 && box.y1 - box.y0 > 0.05 && box.x0 >= -0.2 && box.x1 <= 1.2;
      const b = valid ? box : { x0: 0, y0: 0, x1: 1, y1: 1 };
      const w = (maxX - minX) / (b.x1 - b.x0);
      const h = (maxY - minY) / (b.y1 - b.y0);
      m = [w, 0, minX - b.x0 * w, 0, h, minY - b.y0 * h, 0, 0, 1];
    }
    this.trace = m;
    this.traceStart = m;
    this.ui.traceImage.src = image;
    this.placeTrace();
  }

  /** Legt das Pauspapier-Bild per Projektion passend über die aktuelle Darstellung. */
  private placeTrace() {
    const img = this.ui.traceImage;
    const svg = this.container.querySelector("svg");
    const view = svg?.viewBox.baseVal;
    const opacity = Number(this.ui.traceOpacity.value) / 100;
    const width = this.container.clientWidth;
    this.ui.tracePins.replaceChildren();
    if (!this.trace || !view || !view.width || !width || (opacity <= 0 && this.tool !== "trace")) {
      img.hidden = true;
      return;
    }
    // Das Bild liegt in Originalgröße links oben und wird von dort projiziert
    const nw = img.naturalWidth || 1000;
    const nh = img.naturalHeight || 1000;
    img.style.width = `${nw}px`;
    img.style.height = `${nh}px`;
    const k = width / view.width;
    const toScreen: Mat = [k, 0, -view.x * k, 0, k, -view.y * k, 0, 0, 1];
    const h = mul(mul(toScreen, this.trace), [1 / nw, 0, 0, 0, 1 / nh, 0, 0, 0, 1]).map((v, _, all) => v / all[8]);
    img.hidden = false;
    img.style.opacity = String(this.tool === "trace" ? Math.max(opacity, 0.35) : opacity);
    img.style.transform = `matrix3d(${h[0]},${h[3]},0,${h[6]},${h[1]},${h[4]},0,${h[7]},0,0,1,0,${h[2]},${h[5]},0,${h[8]})`;
    if (this.tool !== "trace") return;
    this.pins.forEach((pin, i) => {
      const dot = document.createElement("span");
      dot.className = "pin";
      dot.textContent = String(i + 1);
      dot.style.left = `${(pin.x - view.x) * k}px`;
      dot.style.top = `${(pin.y - view.y) * k}px`;
      this.ui.tracePins.append(dot);
    });
  }

  /** Neu zeichnen, etwa nachdem der Karteireiter sichtbar wurde */
  refresh() {
    this.render();
  }

  /** Aktuelles Ergebnis ohne Hervorhebungen, für den Download */
  exportSvg(): string {
    return this.plan ? renderSvg(this.plan) : "";
  }

  private setTool(tool: Tool) {
    this.tool = tool;
    this.guide = undefined;
    for (const button of this.ui.tools) button.classList.toggle("active", button.dataset.tool === tool);
    this.ui.hint.textContent = HINTS[tool];
    this.container.style.cursor = tool === "select" ? "default" : tool === "trace" ? "move" : "crosshair";
    if (tool !== "select") this.selected = undefined;
    this.render();
  }

  private render() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      if (!this.plan) return;
      this.container.innerHTML = renderSvg(this.plan, { selected: this.selected, guide: this.guide });
      const kind = this.selected?.kind;
      this.ui.rotate.disabled = kind !== "furniture";
      this.ui.hinge.disabled = kind !== "door";
      this.ui.swing.disabled = kind !== "door";
      this.ui.entrance.disabled = kind !== "door";
      this.ui.entrance.textContent =
        kind === "door" && this.plan.doors[this.selected!.index]?.entrance ? "Ist keine Haustür" : "Als Haustür festlegen";
      this.ui.remove.disabled = !kind || kind === "label";
      this.ui.undo.disabled = !this.undoStack.length;
      const wallTool = this.tool === "wall-add" || this.tool === "wall-pick";
      this.ui.wallOptions.hidden = !wallTool && kind !== "wall";
      for (const button of this.ui.wallOrient) {
        button.classList.toggle("active", button.dataset.orient === this.orient);
        button.disabled = !wallTool || (button.dataset.orient === "ref" && this.refAngle === undefined);
        if (button.dataset.orient === "ref") {
          button.textContent = this.refAngle === undefined ? "Wie Referenz" : `Wie Referenz (${Math.round(this.refAngle)}°)`;
        }
      }
      if (kind === "wall" && document.activeElement !== this.ui.wallThickness) {
        this.ui.wallThickness.value = String(this.plan.walls[this.selected!.index].thickness);
      }
      const f = kind === "furniture" ? this.plan.furniture[this.selected!.index] : undefined;
      this.ui.furnOptions.hidden = !f;
      if (f) {
        const set = (input: HTMLInputElement, value: number) => {
          if (document.activeElement !== input) input.value = String(Math.round(value));
        };
        set(this.ui.furnW, f.w);
        set(this.ui.furnH, f.h);
        set(this.ui.furnRot, f.rotation);
      }
      this.placeTrace();
    });
  }

  private remember() {
    this.undoStack.push(JSON.stringify(this.plan));
    if (this.undoStack.length > 100) this.undoStack.shift();
  }

  private undo() {
    const last = this.undoStack.pop();
    if (!last) return;
    this.plan = JSON.parse(last);
    this.selected = undefined;
    this.render();
  }

  private point(event: MouseEvent): Point | undefined {
    const svg = this.container.querySelector("svg");
    const matrix = svg?.getScreenCTM();
    if (!matrix) return undefined;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: p.x, y: p.y };
  }

  /** 1 % der Seitenbreite in Plankoordinaten, wie im Renderer */
  private unit(): number {
    return (this.container.querySelector("svg")?.viewBox.baseVal.width ?? 1500) / 100;
  }

  private thickness(): number {
    const value = Number(this.ui.wallThickness.value);
    return Number.isFinite(value) ? Math.min(80, Math.max(4, Math.round(value * 2) / 2)) : 11.5;
  }

  /** Griff des ausgewählten Möbels unter dem Zeiger */
  private handleAt(p: Point): Handle | undefined {
    if (this.selected?.kind !== "furniture" || !this.plan) return undefined;
    const f = this.plan.furniture[this.selected.index];
    const u = this.unit();
    const hs = furnitureHandles(f, u);
    // Drehgriff zuerst, dann Ecken vor Kanten
    const order = [...hs].sort((a, b) => Number(b.kind === "rotate") - Number(a.kind === "rotate") || Math.abs(b.sx * b.sy) - Math.abs(a.sx * a.sy));
    return order.find((h) => Math.hypot(p.x - h.x, p.y - h.y) <= u * 0.9);
  }

  /** Richtet den Endpunkt einer neuen Mauer nach der gewählten Ausrichtung aus. */
  private constrain(a: Point, p: Point, free: boolean): Point {
    if (free || this.orient === "free") return p;
    if (this.orient === "h") return { x: p.x, y: a.y };
    if (this.orient === "v") return { x: a.x, y: p.y };
    if (this.orient === "ref" && this.refAngle !== undefined) {
      const rad = (this.refAngle * Math.PI) / 180;
      const d = { x: Math.cos(rad), y: Math.sin(rad) };
      const t = (p.x - a.x) * d.x + (p.y - a.y) * d.y;
      return { x: a.x + d.x * t, y: a.y + d.y * t };
    }
    return this.snap(a, p);
  }

  /** Schiebt ein Möbel bündig an nahe Wandflächen, in bis zu zwei Richtungen. */
  private snapToWalls(f: Furniture, edges: { a: Point; b: Point }[]) {
    const limit = 10;
    let first: Point | undefined;
    for (let pass = 0; pass < 2; pass++) {
      const rad = (f.rotation * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([sx, sy]) => ({
        x: f.x + (sx * f.w * cos) / 2 - (sy * f.h * sin) / 2,
        y: f.y + (sx * f.w * sin) / 2 + (sy * f.h * cos) / 2,
      }));
      let best: { shift: number; nrm: Point } | undefined;
      for (const e of edges) {
        const len = Math.hypot(e.b.x - e.a.x, e.b.y - e.a.y);
        if (len < 5) continue;
        const d = { x: (e.b.x - e.a.x) / len, y: (e.b.y - e.a.y) / len };
        const nrm = { x: -d.y, y: d.x };
        if (first && Math.abs(nrm.x * first.x + nrm.y * first.y) > 0.5) continue;
        const along = corners.map((c) => (c.x - e.a.x) * d.x + (c.y - e.a.y) * d.y);
        if (Math.max(...along) < 0 || Math.min(...along) > len) continue;
        const across = corners.map((c) => (c.x - e.a.x) * nrm.x + (c.y - e.a.y) * nrm.y);
        const lo = Math.min(...across);
        const hi = Math.max(...across);
        const shift = Math.abs(lo) < Math.abs(hi) ? -lo : -hi;
        if (Math.abs(shift) <= limit && (!best || Math.abs(shift) < Math.abs(best.shift))) best = { shift, nrm };
      }
      if (!best) break;
      f.x += best.nrm.x * best.shift;
      f.y += best.nrm.y * best.shift;
      first = best.nrm;
    }
  }

  private hit(p: Point): Selection | undefined {
    const plan = this.plan!;
    for (let i = plan.furniture.length - 1; i >= 0; i--) {
      const f = plan.furniture[i];
      const rad = (-f.rotation * Math.PI) / 180;
      const dx = p.x - f.x;
      const dy = p.y - f.y;
      const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
      if (Math.abs(lx) <= f.w / 2 + 3 && Math.abs(ly) <= f.h / 2 + 3) return { kind: "furniture", index: i };
    }
    const viewWidth = this.container.querySelector("svg")?.viewBox.baseVal.width ?? 1500;
    const fs = (viewWidth / 100) * 1.75;
    const rooms = plan.rooms.filter((r) => r.polygon.length >= 3);
    for (const [i, r] of rooms.entries()) {
      const c = inPolygon(r.label, r.polygon) ? r.label : centroid(r.polygon);
      if (Math.abs(p.x - c.x) <= r.name.length * fs * 0.32 + fs * 0.4 && Math.abs(p.y - c.y) <= fs * 0.8) {
        return { kind: "label", index: i };
      }
    }
    // Türen: Trefferfläche ist die Öffnung samt Aufschlagbereich auf beiden Seiten der Wand
    let best: { index: number; dist: number } | undefined;
    for (const [i, d] of plan.doors.entries()) {
      const len = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) || 1;
      const ux = (d.b.x - d.a.x) / len;
      const uy = (d.b.y - d.a.y) / len;
      const mx = p.x - (d.a.x + d.b.x) / 2;
      const my = p.y - (d.a.y + d.b.y) / 2;
      const along = Math.abs(mx * ux + my * uy);
      const across = Math.abs(-mx * uy + my * ux);
      if (along <= len / 2 + 12 && across <= len + 20) {
        const dist = Math.hypot(mx, my);
        if (!best || dist < best.dist) best = { index: i, dist };
      }
    }
    for (const [i, w] of plan.walls.entries()) {
      if (distToSegment(p, w.a, w.b) <= w.thickness / 2 + 4) return { kind: "wall", index: i };
    }
    return best ? { kind: "door", index: best.index } : undefined;
  }

  /** Fast waagerechte oder senkrechte Linien exakt ausrichten */
  private snap(a: Point, b: Point): Point {
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    if (dy < dx * 0.2) return { x: b.x, y: a.y };
    if (dx < dy * 0.2) return { x: a.x, y: b.y };
    return b;
  }

  private down(event: PointerEvent) {
    const p = this.plan && this.point(event);
    if (!p || event.button !== 0) return;
    this.container.setPointerCapture(event.pointerId);
    if (this.tool === "trace") {
      const inverse = this.trace && invert(this.trace);
      if (!this.trace || !inverse) return;
      const near = (pin: Point) => Math.hypot(pin.x - p.x, pin.y - p.y);
      let index = this.pins.findIndex((pin) => near(pin) <= this.unit() * 1.4);
      if (index < 0) {
        const uv = apply(inverse, p);
        this.pins.push({ u: uv.x, v: uv.y, x: p.x, y: p.y });
        index = this.pins.length - 1;
      }
      this.pinDrag = { index, base: this.trace };
      this.placeTrace();
      return;
    }
    if (this.tool === "wall-pick") {
      const found = wallProbe(this.plan!).measure(p);
      if (!found) {
        this.ui.hint.textContent = "Dort ist keine Wand. Klicke direkt auf eine Wand.";
        return;
      }
      this.ui.wallThickness.value = String(Math.min(80, Math.max(4, found.thickness)));
      this.refAngle = found.angle;
      this.orient = found.angle === 0 ? "h" : found.angle === 90 ? "v" : "ref";
      this.setTool("wall-add");
      this.ui.hint.textContent = `Referenz übernommen: ${String(found.thickness).replace(".", ",")} cm dick. Ziehe jetzt die neue Mauer.`;
      return;
    }
    if (this.tool === "select") {
      const handle = this.handleAt(p);
      if (handle) {
        const f = this.plan!.furniture[this.selected!.index];
        this.drag = { start: p, origin: { x: f.x, y: f.y }, moved: false, handle, from: { ...f } };
        return;
      }
      this.selected = this.hit(p);
      const sel = this.selected;
      if (sel?.kind === "furniture") {
        const f = this.plan!.furniture[sel.index];
        this.drag = { start: p, origin: { x: f.x, y: f.y }, moved: false, from: { ...f } };
      } else if (sel?.kind === "label") {
        this.drag = { start: p, origin: { ...this.labelRoom(sel.index).label }, moved: false };
      } else {
        this.drag = undefined;
      }
    } else {
      const remove = this.tool === "wall-remove";
      this.guide = { a: p, b: p, remove, thickness: remove ? undefined : this.thickness() };
    }
    this.render();
  }

  private labelRoom(index: number) {
    return this.plan!.rooms.filter((r) => r.polygon.length >= 3)[index];
  }

  private move(event: PointerEvent) {
    const p = this.plan && this.point(event);
    if (!p) return;
    if (this.pinDrag) {
      const pin = this.pins[this.pinDrag.index];
      pin.x = p.x;
      pin.y = p.y;
      const base = this.pinDrag.base;
      const m = fit(this.pins.map((q) => [apply(base, { x: q.u, y: q.v }), { x: q.x, y: q.y }]));
      if (m) this.trace = mul(m, base);
      this.placeTrace();
      return;
    }
    if (this.guide) {
      this.guide.b = this.guide.remove ? this.snap(this.guide.a, p) : this.constrain(this.guide.a, p, event.shiftKey);
      this.render();
    } else if (this.drag && this.selected) {
      const dx = p.x - this.drag.start.x;
      const dy = p.y - this.drag.start.y;
      if (!this.drag.moved) {
        if (Math.hypot(dx, dy) < 2) return;
        this.remember();
        this.drag.moved = true;
        this.drag.edges = snapEdges(this.plan!);
      }
      const snapping = this.ui.snap.checked && !event.altKey;
      if (this.selected.kind === "label") {
        const label = this.labelRoom(this.selected.index).label;
        label.x = Math.round(this.drag.origin.x + dx);
        label.y = Math.round(this.drag.origin.y + dy);
      } else if (this.selected.kind === "furniture") {
        const f = this.plan!.furniture[this.selected.index];
        const from = this.drag.from!;
        const handle = this.drag.handle;
        if (!handle) {
          f.x = Math.round(from.x + dx);
          f.y = Math.round(from.y + dy);
          if (snapping) this.snapToWalls(f, this.drag.edges!);
        } else if (handle.kind === "rotate") {
          let deg = (Math.atan2(p.y - from.y, p.x - from.x) * 180) / Math.PI + 90;
          deg = snapping ? Math.round(deg / 15) * 15 : Math.round(deg);
          f.rotation = ((deg % 360) + 360) % 360;
        } else {
          // Die gegenüberliegende Seite bleibt stehen
          const rad = (from.rotation * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          const world = (lx: number, ly: number) => ({ x: lx * cos - ly * sin, y: lx * sin + ly * cos });
          const fixed = world((-handle.sx * from.w) / 2, (-handle.sy * from.h) / 2);
          const ax = from.x + fixed.x;
          const ay = from.y + fixed.y;
          const lx = (p.x - ax) * cos + (p.y - ay) * sin;
          const ly = -(p.x - ax) * sin + (p.y - ay) * cos;
          const w = handle.sx ? Math.max(10, Math.round(handle.sx * lx)) : from.w;
          const h = handle.sy ? Math.max(10, Math.round(handle.sy * ly)) : from.h;
          const c = world((handle.sx * w) / 2, (handle.sy * h) / 2);
          f.w = w;
          f.h = h;
          f.x = ax + c.x;
          f.y = ay + c.y;
        }
      }
      this.render();
    }
  }

  private up() {
    this.pinDrag = undefined;
    this.drag = undefined;
    const guide = this.guide;
    this.guide = undefined;
    if (guide && this.plan && Math.hypot(guide.b.x - guide.a.x, guide.b.y - guide.a.y) > 15) {
      if (guide.remove) {
        if (liesOnWall(this.plan, guide.a, guide.b)) {
          this.remember();
          this.plan.passages.push({ a: guide.a, b: guide.b });
          this.ui.hint.textContent = HINTS["wall-remove"];
        } else {
          this.ui.hint.textContent = "An dieser Stelle liegt keine Wand. Ziehe die Linie direkt auf dem Wandstück.";
        }
      } else {
        this.remember();
        const [a, b] = this.joinWalls(guide.a, guide.b);
        this.plan.walls.push({ a, b, thickness: this.thickness() });
        this.selected = { kind: "wall", index: this.plan.walls.length - 1 };
      }
    }
    this.render();
  }

  /** Verlängert Mauerenden, die kurz vor einer Wand aufhören, bis in diese Wand hinein. */
  private joinWalls(a: Point, b: Point): [Point, Point] {
    const probe = wallProbe(this.plan!);
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    const reach = (from: Point, sign: number): Point => {
      if (probe.isWall(from)) return from;
      for (let s = 1; s <= 20; s++) {
        const q = { x: from.x + d.x * s * sign, y: from.y + d.y * s * sign };
        if (probe.isWall(q)) return { x: q.x + d.x * 2 * sign, y: q.y + d.y * 2 * sign };
      }
      return from;
    };
    return [reach(a, -1), reach(b, 1)];
  }

  private key(event: KeyboardEvent) {
    if (!this.plan || this.container.offsetParent === null) return;
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      this.undo();
    } else if (event.key === "Delete" || event.key === "Backspace") {
      if (this.selected && this.selected.kind !== "label") {
        event.preventDefault();
        this.remove();
      }
    } else if (event.key.toLowerCase() === "r") {
      this.rotate();
    } else if (event.key === "Escape") {
      this.selected = undefined;
      this.setTool("select");
    }
  }

  private addFurniture(type: FurnitureType) {
    if (!this.plan) return;
    const [, w, h] = CATALOG[type];
    const rooms = this.plan.rooms.filter((r) => r.polygon.length >= 3);
    const wanted = type.startsWith("balcony") || type === "flower_box" ? "balcony" : undefined;
    const room = rooms.find((r) => r.type === wanted) ?? rooms.find((r) => r.type === "living") ?? rooms[0];
    const c = centroid(room.polygon);
    this.remember();
    this.plan.furniture.push({ type, x: Math.round(c.x), y: Math.round(c.y), w, h, rotation: 0 });
    this.selected = { kind: "furniture", index: this.plan.furniture.length - 1 };
    this.setTool("select");
  }

  private rotate() {
    if (this.selected?.kind !== "furniture" || !this.plan) return;
    this.remember();
    const f = this.plan.furniture[this.selected.index];
    f.rotation = (Math.round(f.rotation / 90) * 90 + 90) % 360;
    this.render();
  }

  private flipDoor(what: "hinge" | "swing") {
    if (this.selected?.kind !== "door" || !this.plan) return;
    this.remember();
    const door = this.plan.doors[this.selected.index];
    if (what === "hinge") door.hinge = door.hinge === "a" ? "b" : "a";
    else door.reverse = !door.reverse;
    this.render();
  }

  /** Legt die gewählte Tür als Haustür fest (der Eingangspfeil wandert mit) oder hebt das auf. */
  private setEntrance() {
    if (this.selected?.kind !== "door" || !this.plan) return;
    this.remember();
    const chosen = this.plan.doors[this.selected.index];
    const next = !chosen.entrance;
    for (const door of this.plan.doors) door.entrance = false;
    chosen.entrance = next;
    this.render();
  }

  private remove() {
    const sel = this.selected;
    if (!sel || !this.plan || sel.kind === "label") return;
    this.remember();
    if (sel.kind === "furniture") this.plan.furniture.splice(sel.index, 1);
    else if (sel.kind === "door") this.plan.doors.splice(sel.index, 1);
    else this.plan.walls.splice(sel.index, 1);
    this.selected = undefined;
    this.render();
  }
}
