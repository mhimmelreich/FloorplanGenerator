import type { FloorPlan, FurnitureType, Point } from "../shared/schema.ts";
import {
  distToSegment,
  inPolygon,
  centroid,
  liesOnWall,
  renderSvg,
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

type Tool = "select" | "wall-add" | "wall-remove";

const HINTS: Record<Tool, string> = {
  select:
    "Möbel, Raumnamen, Türen und eingezogene Mauern anklicken. Möbel und Raumnamen lassen sich ziehen. Tasten: R dreht, Entf löscht, Strg+Z macht rückgängig.",
  "wall-add": "Ziehe eine Linie, wo die neue Mauer stehen soll.",
  "wall-remove": "Ziehe eine Linie entlang des Wandstücks, das entfernt werden soll.",
};

/** Editor für das fertige Ergebnis: arbeitet direkt auf dem Grundriss-Modell und zeichnet es neu. */
export class Editor {
  private plan?: FloorPlan;
  private selected?: Selection;
  private tool: Tool = "select";
  private undoStack: string[] = [];
  private drag?: { start: Point; origin: Point; moved: boolean };
  private guide?: { a: Point; b: Point; remove: boolean };
  private frame = 0;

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
    container.addEventListener("pointerdown", (event) => this.down(event));
    container.addEventListener("pointermove", (event) => this.move(event));
    container.addEventListener("pointerup", () => this.up());
    container.addEventListener("pointercancel", () => this.up());
    document.addEventListener("keydown", (event) => this.key(event));
    this.setTool("select");
  }

  setPlan(plan: FloorPlan) {
    this.plan = plan;
    this.selected = undefined;
    this.undoStack = [];
    this.setTool("select");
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
    this.container.style.cursor = tool === "select" ? "default" : "crosshair";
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

  private point(event: PointerEvent): Point | undefined {
    const svg = this.container.querySelector("svg");
    const matrix = svg?.getScreenCTM();
    if (!matrix) return undefined;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: p.x, y: p.y };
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
    for (const [i, d] of plan.doors.entries()) {
      const mid = { x: (d.a.x + d.b.x) / 2, y: (d.a.y + d.b.y) / 2 };
      if (Math.hypot(p.x - mid.x, p.y - mid.y) <= Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) * 0.6) {
        return { kind: "door", index: i };
      }
    }
    for (const [i, w] of plan.walls.entries()) {
      if (distToSegment(p, w.a, w.b) <= w.thickness / 2 + 4) return { kind: "wall", index: i };
    }
    return undefined;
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
    if (!p) return;
    this.container.setPointerCapture(event.pointerId);
    if (this.tool === "select") {
      this.selected = this.hit(p);
      const sel = this.selected;
      const origin =
        sel?.kind === "furniture"
          ? { x: this.plan!.furniture[sel.index].x, y: this.plan!.furniture[sel.index].y }
          : sel?.kind === "label"
            ? { ...this.labelRoom(sel.index).label }
            : undefined;
      this.drag = origin ? { start: p, origin, moved: false } : undefined;
    } else {
      this.guide = { a: p, b: p, remove: this.tool === "wall-remove" };
    }
    this.render();
  }

  private labelRoom(index: number) {
    return this.plan!.rooms.filter((r) => r.polygon.length >= 3)[index];
  }

  private move(event: PointerEvent) {
    const p = this.plan && this.point(event);
    if (!p) return;
    if (this.guide) {
      this.guide.b = this.snap(this.guide.a, p);
      this.render();
    } else if (this.drag && this.selected) {
      const dx = p.x - this.drag.start.x;
      const dy = p.y - this.drag.start.y;
      if (!this.drag.moved) {
        if (Math.hypot(dx, dy) < 2) return;
        this.remember();
        this.drag.moved = true;
      }
      const target =
        this.selected.kind === "furniture"
          ? this.plan!.furniture[this.selected.index]
          : this.labelRoom(this.selected.index).label;
      target.x = Math.round(this.drag.origin.x + dx);
      target.y = Math.round(this.drag.origin.y + dy);
      this.render();
    }
  }

  private up() {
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
        this.plan.walls.push({ a: guide.a, b: guide.b, thickness: 11.5 });
        this.selected = { kind: "wall", index: this.plan.walls.length - 1 };
      }
    }
    this.render();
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
    f.rotation = (f.rotation + 90) % 360;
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
