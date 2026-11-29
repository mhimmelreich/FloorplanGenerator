import type { FloorKind, FloorPlan, FurnitureLook, FurnitureType, Point } from "../shared/schema.ts";
import { DIM_NOTE } from "../shared/schema.ts";
import { STYLED, shaftSpans } from "../shared/furniture.ts";
import { apply, fit, invert, mul, type Mat } from "./warp.ts";
import {
  distToSegment,
  inPolygon,
  centroid,
  splitPolygon,
  polygonArea,
  furnitureHandles,
  groupFrame,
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
  shaft: ["Baukörper", 40, 40],
  stairs_straight: ["Treppe gerade", 100, 280],
  stairs_winder_left: ["Treppe gewendelt, Antritt links", 100, 300],
  stairs_winder_right: ["Treppe gewendelt, Antritt rechts", 100, 300],
  tv: ["Fernseher", 120, 8],
  rug: ["Teppich", 200, 140],
  floor_lamp: ["Stehlampe", 40, 40],
  tree: ["Baum", 300, 300],
  bush: ["Strauch", 110, 110],
  hedge: ["Hecke", 200, 50],
};

type Tool = "select" | "wall-add" | "wall-remove" | "body-add" | "room-split" | "door-add" | "window-add" | "trace";
type Furniture = FloorPlan["furniture"][number];

const HINTS: Record<Tool, string> = {
  select:
    "Eine erkannte Wand wandert beim Ziehen als Ganzes, auch über mehrere Räume, mit Umschalt nur das Stück dieses Raums. Die schrägen Griffe an ihren Enden ziehen die Raumecke samt beider Wände. Möbel, Raumnamen, Türen und eingezogene Mauern anklicken. Strg+Klick wählt mehrere Möbel, die sich gemeinsam verschieben, skalieren, drehen und gruppieren lassen. Bei gewendelten Treppen zieht der orange Griff den Antritt. Türen und Fenster lassen sich entlang der Wände und auf andere Wände ziehen, die alte Öffnung schließt sich. Die Griffe an ihren Rändern ändern die Breite. Möbel ziehen, an den Griffen skalieren und am runden Griff drehen. Alt hebt das Einrasten überall auf. Mausrad zoomt, Ziehen auf freier Fläche oder mit der mittleren Maustaste verschiebt den Ausschnitt. Tasten: R dreht um 90°, Entf löscht, Strg+Z macht rückgängig.",
  "wall-add":
    "Beginne auf einer vorhandenen Wand und ziehe in ihrer Richtung weiter: Die neue Mauer übernimmt Dicke und Flucht. Quer dazu gezogen gilt die eingestellte Dicke. Ein Klick auf eine Wand übernimmt nur ihre Dicke. Beim Ziehen gilt: Sie rastet waagerecht, senkrecht oder parallel zur angeklickten Wand ein, Alt zieht frei. Enden nahe einer Wand schließen von selbst an.",
  "wall-remove": "Ziehe eine Linie entlang des Wandstücks, das entfernt werden soll.",
  "body-add":
    "Ziehe im Plan ein Rechteck auf, zum Beispiel in einer Raumecke: Es entsteht ein Baukörper in Wandfarbe auf Raumhöhe, etwa ein Schacht, Schornstein, Pfeiler oder eine Säule. Ein Klick setzt ihn mit 25 × 25 cm. Er legt sich an nahe Wände an, Alt hebt das auf. Form und Aussparung stellst du danach links ein.",
  "door-add": "Klicke auf die Wand, in die die Tür soll. Sie richtet sich an der Wand aus und schlägt in den Raum auf, auf dessen Seite du klickst. Danach lässt sie sich verschieben, in der Breite ändern und umschlagen.",
  "window-add": "Klicke auf die Wand, in die das Fenster soll. Es richtet sich an der Wand aus. Danach lässt es sich verschieben und in der Breite ändern.",
  "room-split":
    "Ziehe eine Linie quer durch einen Raum, dort wo der neue Bereich beginnt, zum Beispiel zwischen Wohnen und offener Küche. Der Raum wird an der Linie geteilt, ohne dass eine Wand entsteht. Der neue Teil bekommt einen eigenen Namen und eine eigene Fläche. Ein frei gesetzter Text im neuen Teil wird als Raumname übernommen. Alt zieht frei.",
  trace:
    "Aufbügeln legt den Originalplan deckungsgleich auf das Ergebnis: Greife im Pauspapier eine markante Ecke und ziehe sie auf dieselbe Ecke im Ergebnis. Der erste Punkt verschiebt, der zweite dreht und skaliert, ab dem dritten wird entzerrt. Beliebig viele Punkte sind möglich, ab dem fünften wird über alle ausgeglichen. Punkte lassen sich nachziehen, ein Rechtsklick entfernt einen Punkt. „Fixieren“ übernimmt die Lage.",
};

/** Raumart, die zu einem Raumnamen passt */
function roomTypeOf(name: string): FloorPlan["rooms"][number]["type"] | undefined {
  const n = name.toLowerCase();
  if (/küche|kochen/.test(n)) return "kitchen";
  if (/wc|toilette/.test(n)) return "wc";
  if (/bad|dusch/.test(n)) return "bath";
  if (/kind/.test(n)) return "kids";
  if (/schlaf|gast/.test(n)) return "bedroom";
  if (/flur|diele|gang/.test(n)) return "hallway";
  if (/abst|lager|hwr|hausw|keller|technik|speis/.test(n)) return "storage";
  if (/balkon|terrasse|loggia/.test(n)) return "balcony";
  if (/wohn|ess/.test(n)) return "living";
  return undefined;
}

/** Editor für das fertige Ergebnis: arbeitet direkt auf dem Grundriss-Modell und zeichnet es neu. */
const CELL_KINDS: [NonNullable<Furniture["cells"]>[number]["kind"], string][] = [
  ["flue", "Schornstein"],
  ["exhaust", "Abluft"],
  ["supply", "Zuluft"],
  ["install", "Installations-/Revisionsschacht"],
  ["solid", "Massiv"],
];

/**
 * Schächte eines Baukörpers. Ältere Baukörper ohne Schächte werden beim ersten Bearbeiten umgestellt:
 * Züge werden zu runden Schornsteinen, die eckige Aussparung zum Installationsschacht.
 */
function shaftCells(f: Furniture): NonNullable<Furniture["cells"]> {
  if (!f.cells?.length) {
    const hole = f.hole ?? ((f.flues ?? 0) >= 1 ? "round" : "rect");
    const count = Math.max(1, Math.round(f.flues ?? 0));
    f.cells =
      hole === "none"
        ? [{ kind: "solid" }]
        : hole === "round"
          ? Array.from({ length: count }, () => ({ kind: "flue" as const, round: true }))
          : Array.from({ length: count }, () => ({ kind: "install" as const }));
    delete f.hole;
    delete f.flues;
    delete f.flueSize;
  }
  f.row ??= f.w >= f.h ? "w" : "h";
  return f.cells;
}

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
    wallEnd?: Point;
    /** Gezogene Trennlinie zwischen zwei Schächten eines Baukörpers, mit der Lage der Schächte beim Greifen */
    divider?: { index: number; spans: [number, number][] };
    /** Gegriffener Griff einer Mauer: Ende (Länge) oder Längsseite (Dicke), mit der Mauer beim Greifen */
    wallHandle?: { key: "a" | "b" | "l" | "r"; a: Point; b: Point; thickness: number };
    bannerBox?: { x: number; y: number; w: number; h: number };
    edge?: ReturnType<Editor["grabEdge"]>;
    /** Ecke eines Raums: die beiden Wände, die sich dort treffen */
    corner?: ReturnType<Editor["grabEdge"]>[];
    /** Ausgangslage aller gemeinsam gezogenen Möbel */
    group?: { index: number; x: number; y: number; w?: number; h?: number; rotation?: number }[];
    /** Rand einer Tür oder eines Fensters, der gezogen wird (ändert die Breite) */
    openingEnd?: "a" | "b";
    /** Länge der gezogenen Tür und Abstand des Griffpunkts zur Türmitte */
    door?: { length: number; grab: Point; probe: ReturnType<typeof wallProbe> };
    edges?: { a: Point; b: Point }[];
  };
  private guide?: { a: Point; b: Point; remove: boolean; thickness?: number; split?: boolean; start?: Point; own?: number; from?: { thickness: number; angle: number; center: Point }; probe?: ReturnType<typeof wallProbe> };
  private tipFrame = 0;
  /** Gemeinsam ausgewählte Möbel (Indizes), per Strg+Klick oder über eine Gruppe */
  private multi: number[] = [];
  private multiKey = "";
  private fontData: Record<string, string> = {};
  /** Wird nach jedem Zeichnen aufgerufen, damit die Bannerfelder mitziehen */
  onRender?: () => void;
  private multiRot = 0;
  /** Ganze Seite in Plankoordinaten und der gerade gezeigte Ausschnitt (k = Vergrößerung) */
  private base = { x: 0, y: 0, w: 1500, h: 1060 };
  private zoom = { k: 1, x: 0, y: 0 };
  private pan?: { cx: number; cy: number; x: number; y: number };
  private guideMoved = false;
  /** Abschnitte, die trotz Auswahl von Hand aufgeklappt wurden */
  private unfolded = new Set<string>();
  /** Abschnitte, die von Hand zugeklappt wurden. Der Zustand wird im Browser gemerkt. */
  private closed = new Set<string>();
  private bannerOpen = false;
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
      traceFix: HTMLButtonElement;
      tracePins: HTMLElement;
      wallOptions: HTMLElement;
      wallThickness: HTMLInputElement;
      wallPresets: HTMLButtonElement[];
      wallStraight: HTMLInputElement;
      wallTip: HTMLElement;
      zoomReset: HTMLButtonElement;
      doorOptions: HTMLElement;
      doorW: HTMLInputElement;
      furnOptions: HTMLElement;
      furnW: HTMLInputElement;
      furnH: HTMLInputElement;
      furnRot: HTMLInputElement;
      snap: HTMLInputElement;
      stairOptions: HTMLElement;
      stairType: HTMLSelectElement;
      groupOptions: HTMLElement;
      groupCount: HTMLElement;
      groupMake: HTMLButtonElement;
      groupBreak: HTMLButtonElement;
      dimensions: HTMLInputElement;
      flueOptions: HTMLElement;
      stairDown: HTMLInputElement;
      stairEntry: HTMLInputElement;
      stairEntryField: HTMLElement;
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
    document.getElementById("e-dup")!.addEventListener("click", () => this.duplicate());
    document.getElementById("e-leaf")!.addEventListener("click", () => {
      const door = this.selected?.kind === "door" ? this.plan?.doors[this.selected.index] : undefined;
      if (!door) return;
      this.remember();
      if (door.leaf === false) delete door.leaf;
      else door.leaf = false;
      this.render();
    });
    // Symbolknöpfe: Der Name steht als Tooltip am Knopf
    for (const button of document.querySelectorAll<HTMLButtonElement>(".toolstrip button, .selbar button")) {
      if (!button.title) button.title = button.textContent ?? "";
    }
    ui.hinge.addEventListener("click", () => this.flipDoor("hinge"));
    ui.swing.addEventListener("click", () => this.flipDoor("swing"));
    ui.entrance.addEventListener("click", () => this.setEntrance());
    ui.remove.addEventListener("click", () => this.remove());
    ui.undo.addEventListener("click", () => this.undo());
    for (const button of ui.wallPresets) {
      button.addEventListener("click", () => {
        ui.wallThickness.value = button.dataset.t!;
        ui.wallThickness.dispatchEvent(new Event("change"));
        this.render();
      });
    }
    container.addEventListener(
      "wheel",
      (event) => {
        const p = this.plan && this.point(event);
        if (!p) return;
        event.preventDefault();
        // Um die Mausposition zoomen: der Punkt unter dem Zeiger bleibt stehen
        const k = Math.min(12, Math.max(1, this.zoom.k * Math.exp(-event.deltaY * 0.0015)));
        const ratio = this.zoom.k / k;
        const vx = this.base.x + this.zoom.x;
        const vy = this.base.y + this.zoom.y;
        this.zoom = { k, x: p.x - (p.x - vx) * ratio - this.base.x, y: p.y - (p.y - vy) * ratio - this.base.y };
        this.applyZoom();
        if (this.selected?.kind === "furniture") this.render();
      },
      { passive: false },
    );
    ui.zoomReset.addEventListener("click", () => {
      this.zoom = { k: 1, x: 0, y: 0 };
      this.applyZoom();
    });
    container.addEventListener("pointerleave", () => (ui.wallTip.hidden = true));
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
    const stair = () => {
      const f = this.selected?.kind === "furniture" ? this.plan?.furniture[this.selected.index] : undefined;
      return f?.type.startsWith("stairs") ? f : undefined;
    };
    ui.stairType.addEventListener("change", () => {
      const f = stair();
      if (!f) return;
      this.remember();
      f.type = ui.stairType.value as FurnitureType;
      if (f.type === "stairs_straight") f.entry = 0;
      this.render();
    });
    ui.dimensions.addEventListener("change", () => {
      if (this.selected?.kind === "dimnote") this.selected = undefined;
      this.render();
    });
    const stairField = (id: string, apply: (f: Furniture, value: string) => void) =>
      document.getElementById(id)!.addEventListener("change", (e) => {
        const f = stair();
        if (!f) return;
        this.remember();
        apply(f, (e.target as HTMLInputElement).value);
        this.render();
      });
    stairField("stair-kind", (f, value) => {
      if (value === "stringer") delete f.stair;
      else f.stair = value as Furniture["stair"];
    });
    stairField("stair-rail", (f, value) => {
      if (value === "inner") delete f.rail;
      else f.rail = value as Furniture["rail"];
    });
    stairField("stair-slab", (f, value) => (f.slab = Math.max(4, Math.min(60, Number(value) || 18))));
    // Texte: Titel, Hinweis, Raumnamen und freie Texte
    const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    const edit = (change: (plan: FloorPlan) => void) => {
      if (!this.plan) return;
      this.remember();
      change(this.plan);
      this.render();
    };
    el<HTMLInputElement>("p-title").addEventListener("input", (e) => edit((plan) => (plan.title = (e.target as HTMLInputElement).value)));
    el<HTMLInputElement>("p-note").addEventListener("input", (e) => edit((plan) => (plan.note = (e.target as HTMLInputElement).value)));
    el<HTMLInputElement>("p-dimnote").addEventListener("input", (e) =>
      edit((plan) => (plan.dimNote = { ...plan.dimNote, text: (e.target as HTMLInputElement).value })),
    );
    el<HTMLSelectElement>("p-look").addEventListener("change", (e) => {
      const value = (e.target as HTMLSelectElement).value as FurnitureLook | "";
      edit((plan) => {
        if (value) plan.look = value;
        else delete plan.look;
      });
    });
    el<HTMLSelectElement>("f-look").addEventListener("change", (e) => {
      const value = (e.target as HTMLSelectElement).value as FurnitureLook | "";
      const targets = this.selected?.kind === "furniture" ? (this.multi.length > 1 ? this.multi : [this.selected.index]) : [];
      if (!targets.length) return;
      edit((plan) => {
        for (const i of targets) {
          if (value) plan.furniture[i].look = value;
          else delete plan.furniture[i].look;
        }
      });
    });
    el<HTMLInputElement>("p-address").addEventListener("change", (e) => {
      const address = (e.target as HTMLInputElement).value.trim();
      edit((plan) => {
        if (!address) delete plan.site;
        else if (plan.site?.address !== address) plan.site = { address };
      });
    });
    el<HTMLInputElement>("p-north").addEventListener("input", (e) => this.setNorth((e.target as HTMLInputElement).value));
    el<HTMLInputElement>("p-northshow").addEventListener("change", (e) => {
      const show = (e.target as HTMLInputElement).checked;
      edit((plan) => (plan.compass = { north: plan.compass?.north ?? 0, show }));
    });
    el<HTMLInputElement>("t-text").addEventListener("input", (e) => {
      const value = (e.target as HTMLInputElement).value;
      const sel = this.selected;
      edit((plan) => {
        if (sel?.kind === "label") this.labelRoom(sel.index).name = value;
        else if (sel?.kind === "text" && plan.texts?.[sel.index]) plan.texts[sel.index].text = value;
        else if (sel?.kind === "title") plan.title = value;
        else if (sel?.kind === "note") plan.note = value;
        else if (sel?.kind === "dimnote") plan.dimNote = { ...plan.dimNote, text: value };
      });
    });
    const floorEdit = (change: (room: FloorPlan["rooms"][number]) => void) => {
      const sel = this.selected;
      if (sel?.kind !== "label") return;
      edit(() => {
        const room = this.labelRoom(sel.index);
        change(room);
        if (room.floor && !room.floor.kind && (room.floor.opacity ?? 1) >= 1) delete room.floor;
      });
    };
    el<HTMLSelectElement>("f-kind").addEventListener("change", (e) =>
      floorEdit((room) => (room.floor = { ...room.floor, kind: ((e.target as HTMLSelectElement).value || undefined) as FloorKind | undefined })),
    );
    el<HTMLInputElement>("f-clear").addEventListener("input", (e) =>
      floorEdit((room) => (room.floor = { ...room.floor, opacity: 1 - Number((e.target as HTMLInputElement).value) / 100 })),
    );
    el<HTMLInputElement>("t-size").addEventListener("change", (e) => {
      const sel = this.selected;
      const value = Math.max(5, Math.min(400, Number((e.target as HTMLInputElement).value) || 30));
      if (sel?.kind === "text") edit((plan) => (plan.texts![sel.index].size = value));
    });
    el<HTMLInputElement>("t-color").addEventListener("change", (e) => {
      const sel = this.selected;
      if (sel?.kind === "text") edit((plan) => (plan.texts![sel.index].color = (e.target as HTMLInputElement).value));
    });
    const styled = () => {
      const sel = this.selected;
      if (sel?.kind === "label") return this.labelRoom(sel.index);
      if (sel?.kind === "text") return this.plan?.texts?.[sel.index];
      return undefined;
    };
    for (const button of el("t-toggles").querySelectorAll<HTMLButtonElement>("button")) {
      button.addEventListener("click", () => {
        const key = button.dataset.style as "bold" | "underline" | "outline";
        if (!styled()) return;
        edit(() => {
          const item = styled()!;
          const now = key === "outline" ? item.style?.outline !== false : !!item.style?.[key];
          item.style = { ...item.style, [key]: !now };
        });
      });
    }
    el("add-text").addEventListener("click", () => this.addText());
    try {
      // Ohne gemerkten Zustand sind Lage und Banner zugeklappt, damit das Menü kurz bleibt
      for (const id of JSON.parse(localStorage.getItem("pw-folds") ?? '["sec-site","sec-banner"]')) this.closed.add(String(id));
    } catch {
      this.closed.add("sec-site").add("sec-banner");
    }
    for (const fold of document.querySelectorAll<HTMLElement>(".sec.fold")) {
      fold.querySelector("h3")?.addEventListener("click", (event) => {
        if ((event.target as Element).closest(".info")) return;
        if (fold.classList.contains("collapsed")) {
          this.unfolded.add(fold.id);
          this.closed.delete(fold.id);
        } else {
          this.unfolded.delete(fold.id);
          this.closed.add(fold.id);
        }
        try {
          localStorage.setItem("pw-folds", JSON.stringify([...this.closed]));
        } catch {
          // nicht merkbar, der Abschnitt klappt trotzdem
        }
        this.render();
      });
    }
    el("banner-toggle").addEventListener("click", () => {
      this.bannerOpen = !this.bannerOpen;
      this.render();
    });
    const menu = el("ctxmenu");
    const closeMenu = () => (menu.hidden = true);
    document.addEventListener("pointerdown", (event) => {
      if (!menu.contains(event.target as Node)) closeMenu();
    });
    window.addEventListener("blur", closeMenu);
    container.addEventListener("wheel", closeMenu, { passive: true });
    container.addEventListener("contextmenu", (event) => {
      if (this.tool === "trace" || !this.plan) return;
      event.preventDefault();
      const p = this.point(event);
      if (!p) return;
      if (this.tool !== "select") this.setTool("select");
      const free = (event.target as Element).closest?.('[data-edit="text"]');
      const sel: Selection | undefined = free ? { kind: "text", index: Number(free.getAttribute("data-index")) } : this.hit(p);
      if (!sel || !(sel.kind === "furniture" && this.multi.includes(sel.index))) this.multi = [];
      this.selected = sel;
      this.render();
      const kind = sel?.kind;
      const items: [string, string, () => void][] = [];
      const focusText = () => {
        const input = el<HTMLInputElement>("t-text");
        setTimeout(() => {
          input.focus();
          input.select();
        }, 50);
      };
      const body = this.body();
      if (body) {
        const cells = shaftCells({ ...body });
        const i = this.cellAt({ ...body, cells }, p);
        this.activeCell = cells.length > 1 ? i : undefined;
        this.render();
        items.push(["Maße eingeben", "", () => {
          setTimeout(() => {
            const input = document.querySelectorAll("#body-cells .cell:not(.head)")[i]?.querySelector<HTMLInputElement>('input[type="number"]') ?? el<HTMLInputElement>("f-w");
            input.focus();
            input.select();
          }, 80);
        }]);
        items.push(["Schacht teilen", "", () => this.splitCell(body, i)]);
        for (const [value, name] of CELL_KINDS) {
          if (value !== cells[i].kind) {
            items.push([`Art: ${name}`, "", () => {
              this.remember();
              shaftCells(body)[i].kind = value;
              this.render();
            }]);
          }
        }
        if (cells.length > 1) items.push(["Schacht entfernen", "", () => this.removeCell(body, i)]);
      }
      if (kind === "furniture") items.push(["Um 90° drehen", "R", () => this.rotate()], ["Duplizieren", "Strg+D", () => this.duplicate()], ["Löschen", "Entf", () => this.remove()]);
      else if (kind === "text") items.push(["Text ändern", "", focusText], ["Duplizieren", "Strg+D", () => this.duplicate()], ["Löschen", "Entf", () => this.remove()]);
      else if (kind === "door") items.push(["Anschlag wechseln", "", () => ui.hinge.click()], ["Aufschlag wechseln", "", () => ui.swing.click()], [el("e-leaf").textContent ?? "Türblatt", "", () => el("e-leaf").click()], [ui.entrance.textContent ?? "Haustür", "", () => ui.entrance.click()], ["Löschen", "Entf", () => this.remove()]);
      else if (kind === "window" || kind === "wall") items.push(["Löschen", "Entf", () => this.remove()]);
      else if (kind === "label") items.push(["Raum umbenennen", "", focusText]);
      if (kind === "edge" || (!kind && wallProbe(this.plan).isWall(p))) {
        items.push(["Fenster hier einfügen", "", () => this.addOpening("window", p)], ["Tür hier einfügen", "", () => this.addOpening("door", p)]);
      }
      if (!kind || kind === "label" || kind === "edge") {
        items.push(["Text hier einfügen", "T", () => this.addText(p)], ["Möbelbibliothek öffnen", "B", () => el("library-toggle").click()]);
      }
      menu.replaceChildren(
        ...items.map(([name, keys, run]) => {
          const button = document.createElement("button");
          button.type = "button";
          button.append(name);
          if (keys) button.append(Object.assign(document.createElement("kbd"), { textContent: keys }));
          button.addEventListener("click", () => {
            closeMenu();
            run();
          });
          return button;
        }),
      );
      menu.hidden = false;
      menu.style.left = `${Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 8)}px`;
      menu.style.top = `${Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 8)}px`;
    });
    el<HTMLInputElement>("f-z").addEventListener("change", (event) => {
      const f = this.selected?.kind === "furniture" ? this.plan?.furniture[this.selected.index] : undefined;
      if (!f) return;
      this.remember();
      const value = Number((event.target as HTMLInputElement).value);
      if (value > 0) f.height = Math.min(400, value);
      else delete f.height;
      this.render();
    });
    el<HTMLSelectElement>("r-type").addEventListener("change", (event) => {
      if (this.selected?.kind !== "label" || !this.plan) return;
      this.remember();
      this.labelRoom(this.selected.index).type = (event.target as HTMLSelectElement).value as FloorPlan["rooms"][number]["type"];
      this.render();
    });
    container.addEventListener("dblclick", (event) => {
      const target = (event.target as Element).closest?.("[data-edit]");
      const id = target || this.selected?.kind === "label" || this.selected?.kind === "text" ? "t-text" : "";
      if (!id) return;
      const input = el<HTMLInputElement>(id);
      input.focus();
      input.select();
    });
    el<HTMLSelectElement>("body-form").addEventListener("change", (event) => {
      const f = this.body();
      if (!f) return;
      this.remember();
      shaftCells(f);
      if ((event.target as HTMLSelectElement).value === "round") f.round = true;
      else delete f.round;
      this.render();
    });
    el("body-cell-add").addEventListener("click", () => {
      const f = this.body();
      if (!f) return;
      this.remember();
      const widths = this.cellWidths(f);
      const add = Math.round(widths[widths.length - 1]);
      f.cells!.forEach((c, i) => (c.w = widths[i]));
      f.cells!.push({ kind: "install", w: add });
      this.setBodyLength(f, widths.reduce((x, y) => x + y, 0) + add);
      this.render();
    });
    ui.groupMake.addEventListener("click", () => {
      if (!this.plan || this.multi.length < 2) return;
      this.remember();
      const id = Math.max(0, ...this.plan.furniture.map((f) => f.group ?? 0)) + 1;
      for (const i of this.multi) this.plan.furniture[i].group = id;
      this.render();
    });
    ui.groupBreak.addEventListener("click", () => {
      if (!this.plan) return;
      this.remember();
      for (const i of this.multi) delete this.plan.furniture[i].group;
      this.render();
    });
    ui.stairDown.addEventListener("change", () => {
      const f = stair();
      if (!f) return;
      this.remember();
      f.down = ui.stairDown.checked;
      this.render();
    });
    ui.stairEntry.addEventListener("change", () => {
      const f = stair();
      const value = Number(ui.stairEntry.value);
      if (!f || !Number.isFinite(value)) return;
      this.remember();
      f.entry = Math.min(400, Math.max(0, value));
      this.render();
    });
    document.getElementById("w-sill")!.addEventListener("change", (e) => {
      const win = this.selected?.kind === "window" ? this.plan?.windows[this.selected.index] : undefined;
      if (!win) return;
      this.remember();
      win.sill = Math.max(0, Math.min(195, Number((e.target as HTMLInputElement).value) || 0));
      if (win.sill === 90) delete win.sill;
      this.render();
    });
    document.getElementById("w-depth")!.addEventListener("change", (e) => {
      const win = this.selected?.kind === "window" ? this.plan?.windows[this.selected.index] : undefined;
      if (!win) return;
      this.remember();
      const value = Math.max(0, Math.min(60, Number((e.target as HTMLInputElement).value) || 0));
      if (value) win.depth = value;
      else delete win.depth;
      this.render();
    });
    ui.doorW.addEventListener("change", () => {
      const d = this.opening();
      const value = Number(ui.doorW.value);
      const len = d ? Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) : 0;
      if (!d || !len || !(value >= 40 && value <= 400)) return;
      this.remember();
      // Die Mitte der Tür bleibt stehen
      const k = value / len / 2;
      const m = { x: (d.a.x + d.b.x) / 2, y: (d.a.y + d.b.y) / 2 };
      const v = { x: d.b.x - d.a.x, y: d.b.y - d.a.y };
      d.a = { x: m.x - v.x * k, y: m.y - v.y * k };
      d.b = { x: m.x + v.x * k, y: m.y + v.y * k };
      d.width = value;
      this.render();
    });
    container.addEventListener("contextmenu", (event) => {
      if (this.tool !== "trace") return;
      event.preventDefault();
      const p = this.point(event);
      const index = p ? this.pins.findIndex((pin) => Math.hypot(pin.x - p.x, pin.y - p.y) <= this.unit() * 1.4) : -1;
      if (index < 0) return;
      this.pins.splice(index, 1);
      this.placeTrace();
    });
    // Touch: Zwei Finger zoomen und verschieben den Ausschnitt, ein Finger arbeitet wie die Maus
    const touches = new Map<number, { x: number; y: number }>();
    let pinch: { d: number; k: number; anchor: Point } | undefined;
    let undoDepth = 0;
    const middle = () => {
      const [a, b] = [...touches.values()];
      return { clientX: (a.x + b.x) / 2, clientY: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    };
    container.addEventListener(
      "pointerdown",
      (event) => {
        if (event.pointerType !== "touch") return;
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (touches.size === 1) undoDepth = this.undoStack.length;
        if (touches.size !== 2) {
          if (touches.size > 2) event.stopImmediatePropagation();
          return;
        }
        event.stopImmediatePropagation();
        // Was der erste Finger begonnen hat, gilt nicht: beenden und zurücknehmen
        this.up();
        while (this.undoStack.length > undoDepth) this.undo();
        const m = middle();
        const anchor = this.point(m);
        if (anchor) pinch = { d: Math.max(1, m.d), k: this.zoom.k, anchor };
      },
      true,
    );
    container.addEventListener(
      "pointermove",
      (event) => {
        if (event.pointerType !== "touch" || !touches.has(event.pointerId)) return;
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (!pinch || touches.size < 2) return;
        event.stopImmediatePropagation();
        const m = middle();
        this.zoom.k = Math.min(12, Math.max(1, (pinch.k * m.d) / pinch.d));
        this.applyZoom();
        // Der Punkt, der beim Aufsetzen zwischen den Fingern lag, bleibt dort
        const now = this.point(m);
        if (!now) return;
        this.zoom.x += pinch.anchor.x - now.x;
        this.zoom.y += pinch.anchor.y - now.y;
        this.applyZoom();
      },
      true,
    );
    for (const type of ["pointerup", "pointercancel"] as const) {
      container.addEventListener(
        type,
        (event) => {
          if (event.pointerType !== "touch") return;
          touches.delete(event.pointerId);
          if (!pinch) return;
          event.stopImmediatePropagation();
          if (touches.size === 0) {
            pinch = undefined;
            if (this.selected?.kind === "furniture") this.render();
          }
        },
        true,
      );
    }
    container.addEventListener("pointerdown", (event) => this.down(event));
    new ResizeObserver(() => this.applyZoom()).observe(container);
    container.addEventListener("pointermove", (event) => this.move(event));
    container.addEventListener("pointerup", () => this.up());
    container.addEventListener("pointercancel", () => this.up());
    ui.traceImage.addEventListener("load", () => this.placeTrace());
    ui.traceFix.addEventListener("click", () => {
      // Die Lage bleibt, die Punkte verschwinden, und der Plan darunter lässt sich wieder bearbeiten
      this.setTool("select");
      if (Number(ui.traceOpacity.value) < 5) ui.traceOpacity.value = "40";
      this.placeTrace();
      this.note("Pauspapier fixiert. Über „Aufbügeln“ lässt es sich später nachrichten.");
    });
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
    this.zoom = { k: 1, x: 0, y: 0 };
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

  /** Der Plan im aktuellen Bearbeitungsstand */
  /** Setzt die Himmelsrichtung: Grad von Norden im Plan, leer entfernt die Angabe */
  setNorth(value: string) {
    if (!this.plan) return;
    this.remember();
    const north = ((Math.round(Number(value)) % 360) + 360) % 360;
    if (value.trim() === "" || !Number.isFinite(north)) delete this.plan.compass;
    else this.plan.compass = { north, show: this.plan.compass?.show ?? true };
    this.render();
  }

  /** Ändert den Plan von außen, mit Eintrag für Rückgängig */
  change(apply: (plan: FloorPlan) => void) {
    if (!this.plan) return;
    this.remember();
    apply(this.plan);
    if (this.selected?.kind === "furniture" && !this.plan.furniture[this.selected.index]) this.selected = undefined;
    this.multi = this.multi.filter((i) => this.plan!.furniture[i]);
    this.render();
  }

  currentPlan(): FloorPlan | undefined {
    return this.plan;
  }

  setFonts(fonts: Record<string, string>) {
    this.fontData = fonts;
    this.render();
  }

  get selection() {
    return this.selected;
  }

  /** Banner ändern, mit Eintrag für Rückgängig */
  editBanner(change: (plan: FloorPlan) => void, select = true) {
    if (!this.plan) return;
    this.remember();
    change(this.plan);
    if (!this.plan.banner && this.selected?.kind.startsWith("banner")) this.selected = undefined;
    else if (select && this.plan.banner && !this.selected?.kind.startsWith("banner")) {
      this.selected = { kind: "banner", index: 0 };
      this.multi = [];
    }
    this.render();
  }

  selectBannerText(index: number) {
    this.selected = { kind: "bannertext", index };
    this.multi = [];
    this.render();
  }

  /** Neu zeichnen, etwa nachdem der Karteireiter sichtbar wurde */
  refresh() {
    this.render();
  }

  /** Aktuelles Ergebnis ohne Hervorhebungen, für den Download */
  exportSvg(): string {
    return this.plan ? renderSvg(this.plan, { dimensions: this.ui.dimensions.checked, fonts: this.fontData, embedFonts: true }) : "";
  }

  private setTool(tool: Tool) {
    this.tool = tool;
    this.guide = undefined;
    for (const button of this.ui.tools) button.classList.toggle("active", button.dataset.tool === tool);
    this.ui.hint.textContent = HINTS[tool];
    this.container.style.cursor = tool === "select" ? "default" : tool === "trace" ? "move" : "crosshair";
    if (tool !== "select") {
      this.selected = undefined;
      this.multi = [];
    }
    this.render();
  }

  private render() {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => {
      if (!this.plan) return;
      this.container.innerHTML = renderSvg(this.plan, {
        selected: this.selected,
        fonts: this.fontData,
        selectedGroup: this.multi,
        groupFrame: this.multiFrame(),
        dimensions: this.ui.dimensions.checked,
        guide: this.guide,
        wallHandles: this.tool === "select" ? this.wallHandles() : undefined,
        wallMark: this.edgeMark(),
        cellMark: this.cellMark(),
        zoom: this.zoom.k,
        // Beim Ziehen an einer Wand bleibt die Seite stehen, sonst läuft die Wand der Maus davon
        page: this.drag?.moved && (this.drag.edge || this.drag.corner) ? this.pinned : undefined,
      });
      const full = this.container.querySelector("svg")!.viewBox.baseVal;
      this.base = { x: full.x, y: full.y, w: full.width, h: full.height };
      if (!this.drag) this.pinned = { x: this.base.x, y: this.base.y, w: this.base.w };
      this.applyZoom();
      const kind = this.selected?.kind;
      this.ui.rotate.disabled = kind !== "furniture";
      this.ui.hinge.disabled = kind !== "door";
      this.ui.swing.disabled = kind !== "door";
      this.ui.entrance.disabled = kind !== "door";
      (document.getElementById("e-dup") as HTMLButtonElement).disabled = kind !== "furniture" && kind !== "text";
      const leafButton = document.getElementById("e-leaf") as HTMLButtonElement;
      const noLeaf = kind === "door" && this.plan.doors[this.selected!.index]?.leaf === false;
      leafButton.disabled = kind !== "door";
      leafButton.title = leafButton.textContent = noLeaf ? "Türblatt einblenden" : "Türblatt ausblenden";
      this.ui.hinge.disabled = kind !== "door" || noLeaf;
      this.ui.swing.disabled = kind !== "door" || noLeaf;
      document.getElementById("sec-wall")!.hidden = this.tool !== "wall-add" && kind !== "wall";
      this.ui.entrance.title = this.ui.entrance.textContent =
        kind === "door" && this.plan.doors[this.selected!.index]?.entrance ? "Ist keine Haustür" : "Als Haustür festlegen";
      this.ui.remove.disabled = !kind || kind === "label" || kind === "edge" || kind === "title" || kind === "note" || kind === "dimnote";
      this.ui.undo.disabled = !this.undoStack.length;
      this.ui.traceFix.hidden = this.tool !== "trace";
      this.ui.traceReset.hidden = this.tool !== "trace";
      this.ui.wallOptions.hidden = this.tool !== "wall-add" && kind !== "wall";
      if (this.tool !== "wall-add") this.ui.wallTip.hidden = true;
      if (kind === "wall" && document.activeElement !== this.ui.wallThickness) {
        this.ui.wallThickness.value = String(this.plan.walls[this.selected!.index].thickness);
      }
      for (const button of this.ui.wallPresets) {
        button.classList.toggle("active", Number(button.dataset.t) === Number(this.ui.wallThickness.value));
      }
      this.multi = this.multi.filter((i) => this.plan!.furniture[i]);
      const many = this.multi.length > 1;
      this.ui.groupOptions.hidden = !many;
      if (many) {
        const grouped = this.multi.every((i) => this.plan!.furniture[i].group !== undefined && this.plan!.furniture[i].group === this.plan!.furniture[this.multi[0]].group);
        this.ui.groupCount.textContent = `${this.multi.length} Möbel gewählt`;
        this.ui.groupMake.disabled = grouped;
        this.ui.groupBreak.disabled = !this.multi.some((i) => this.plan!.furniture[i].group !== undefined);
      }
      const f = kind === "furniture" && !many ? this.plan.furniture[this.selected!.index] : undefined;
      this.ui.furnOptions.hidden = !f;
      this.ui.flueOptions.hidden = f?.type !== "shaft";
      if (f?.type === "shaft") {
        (document.getElementById("body-form") as HTMLSelectElement).value = f.round ? "round" : "rect";
        this.showCells(f);
      }
      const sheetText = kind === "title" ? this.plan.title : kind === "note" ? (this.plan.note ?? "Plan, nicht maßstäblich") : kind === "dimnote" ? (this.plan.dimNote?.text ?? DIM_NOTE) : undefined;
      const textKind = kind === "label" || kind === "text" || sheetText !== undefined;
      const active = document.activeElement;
      const byId = (id: string) => document.getElementById(id) as HTMLInputElement;
      byId("textoptions").hidden = !textKind;
      byId("t-style").hidden = kind !== "text";
      byId("t-toggles").hidden = sheetText !== undefined;
      const look = kind === "label" ? this.labelRoom(this.selected!.index).style : kind === "text" ? this.plan.texts?.[this.selected!.index]?.style : undefined;
      for (const button of byId("t-toggles").querySelectorAll<HTMLButtonElement>("button")) {
        const key = button.dataset.style as "bold" | "underline" | "outline";
        button.classList.toggle("active", key === "outline" ? look?.outline !== false : !!look?.[key]);
      }
      byId("flooroptions").hidden = kind !== "label";
      if (kind === "label") {
        const floor = this.labelRoom(this.selected!.index).floor;
        const clear = Math.round((1 - (floor?.opacity ?? 1)) * 100);
        if (active !== byId("f-kind")) byId("f-kind").value = floor?.kind ?? "";
        const picked = this.labelRoom(this.selected!.index);
        byId("r-type").value = picked.type;
        byId("r-area").textContent = `Fläche ${(polygonArea(picked.polygon) / 1e4).toFixed(1).replace(".", ",")} m²`;
        if (active !== byId("f-clear")) byId("f-clear").value = String(clear);
        byId("f-clear-value").textContent = `${clear} %`;
      }
      const freeText = kind === "text" ? this.plan.texts?.[this.selected!.index] : undefined;
      if (textKind && active !== byId("t-text")) byId("t-text").value = sheetText ?? freeText?.text ?? (kind === "label" ? this.labelRoom(this.selected!.index).name : "");
      if (freeText && active !== byId("t-size")) byId("t-size").value = String(Math.round(freeText.size));
      if (freeText && active !== byId("t-color")) byId("t-color").value = /^#[0-9a-f]{6}$/i.test(freeText.color) ? freeText.color : "#3a3a3a";
      if (active !== byId("p-title")) byId("p-title").value = this.plan.title;
      if (active !== byId("p-look")) byId("p-look").value = this.plan.look && this.plan.look !== "standard" ? this.plan.look : "";
      const styledItem = kind === "furniture" ? this.plan.furniture[this.selected!.index] : undefined;
      byId("f-look-field").hidden = !styledItem || !STYLED.has(styledItem.type);
      if (styledItem && active !== byId("f-look")) byId("f-look").value = styledItem.look ?? "";
      if (active !== byId("p-address")) byId("p-address").value = this.plan.site?.address ?? "";
      if (active !== byId("p-north")) byId("p-north").value = this.plan.compass ? String(this.plan.compass.north) : "";
      (byId("p-northshow") as HTMLInputElement).checked = !!this.plan.compass?.show;
      document.getElementById("p-dimnote-field")!.hidden = !this.ui.dimensions.checked;
      if (active !== byId("p-dimnote")) byId("p-dimnote").value = this.plan.dimNote?.text ?? DIM_NOTE;
      if (active !== byId("p-note")) byId("p-note").value = this.plan.note ?? "Plan, nicht maßstäblich";
      // Abschnitt „Auswahl“: Titel und Hilfe passend zum gewählten Element
      // Mit einer Auswahl klappen die übrigen Abschnitte zu, damit nur das Nötige zu sehen ist
      if (!kind) this.unfolded.clear();
      const bannerPicked = kind === "banner" || kind === "bannertext";
      byId("banner-more").hidden = !bannerPicked && !this.bannerOpen;
      byId("banner-toggle").textContent = this.bannerOpen || bannerPicked ? "Bannerpflege ausblenden" : "Banner bearbeiten";
      byId("banner-toggle").hidden = bannerPicked;
      // Braucht die Auswahl Felder aus „Bearbeiten“, wechselt das Seitenmenü von der Bibliothek dorthin
      if (kind && kind !== "furniture" && byId("pane-edit").hidden) document.querySelector<HTMLButtonElement>('.paneltabs [data-pane="edit"]')?.click();
      const needed = kind === "banner" ? "sec-banner" : "";
      for (const fold of document.querySelectorAll<HTMLElement>(".sec.fold")) {
        // Abschnitte klappen nur per Klick. Einzige Ausnahme: Der Banner-Abschnitt öffnet sich, wenn der Banner gewählt ist.
        fold.classList.toggle("collapsed", fold.id !== needed && this.closed.has(fold.id));
      }
      const section = document.getElementById("selsection");
      if (section) {
        section.classList.toggle("empty", !kind);
        const [title, help] = !kind
          ? ["", "Klicke im Plan ein Möbel, eine Tür, ein Fenster, eine Mauer, einen Raumnamen oder einen Text an. Hier erscheinen dann genau die Einstellungen dazu. Ein Rechtsklick zeigt die passenden Aktionen."]
          : many
            ? [`${this.multi.length} Möbel`, "Gemeinsam ziehen, am Rahmen skalieren und am runden Griff drehen. „Gruppieren“ hält die Möbel dauerhaft zusammen. Strg+Klick nimmt weitere Möbel dazu oder heraus."]
            : kind === "furniture"
              ? [CATALOG[this.plan.furniture[this.selected!.index].type][0], "Ziehen verschiebt, die weißen Griffe skalieren, der runde Griff dreht. R dreht um 90°, Entf löscht. Strg+Klick wählt weitere Möbel dazu."]
              : kind === "wall"
                ? ["Mauer", "Ziehen verschiebt die Mauer, die Dicke steht oben unter Werkzeug. Entf löscht sie."]
                : kind === "label"
                  ? ["Raum", "Ziehen verschiebt den Raumnamen, im Feld Text lässt er sich ändern. Ein Doppelklick springt direkt ins Feld. Darunter stehen Bodenbelag und Transparenz des Raums."]
                  : kind === "edge"
                    ? ["Wand", "Quer zur Wand ziehen verschiebt sie, die angrenzenden Räume wachsen oder schrumpfen mit. Sie rastet in die Flucht anderer Wände ein, so verschwindet ein Versatz. Alt hebt das Einrasten überall auf. Türen und Fenster der Wand wandern mit."]
                  : kind === "dimnote"
                    ? ["Maßhinweis", "Ziehen verschiebt den Hinweis, im Feld Text lässt er sich ändern. Ein leeres Feld blendet ihn aus."]
                  : kind === "title"
                    ? ["Überschrift", "Ziehen verschiebt die Überschrift, im Feld Text lässt sie sich ändern. Ein Doppelklick springt direkt ins Feld. Entf setzt sie an ihren Platz zurück."]
                  : kind === "note"
                    ? ["Hinweis", "Ziehen verschiebt den Hinweis, im Feld Text lässt er sich ändern. Ein Doppelklick springt direkt ins Feld. Entf setzt ihn an seinen Platz zurück."]
                  : kind === "text"
                    ? ["Text", "Ziehen verschiebt den Text. Inhalt, Größe und Farbe stehen in den Feldern. Entf löscht ihn."]
                  : kind === "door"
                    ? ["Tür", "Entlang der Wand oder auf eine andere Wand ziehen, die alte Öffnung schließt sich. Die Griffe an den Rändern ändern die Breite."]
                    : kind === "window"
                      ? ["Fenster", "Entlang der Wand oder auf eine andere Wand ziehen. Die Griffe an den Rändern ändern die Breite."]
                      : ["Banner", "Ziehen rastet am Seitenrand ein, mit Alt frei. Texte lassen sich einzeln ziehen. Einstellungen stehen unter Banner."];
        document.getElementById("sel-title")!.textContent = kind ? `Ausgewählt: ${title}` : "Auswahl";
        document.getElementById("sel-empty")!.hidden = !!kind;
        document.getElementById("sel-info")!.dataset.tip = help;
      }
      const isStair = !!f?.type.startsWith("stairs");
      this.ui.stairOptions.hidden = !isStair;
      if (f && isStair) {
        this.ui.stairDown.checked = !!f.down;
        (document.getElementById("stair-kind") as HTMLSelectElement).value = f.stair ?? "stringer";
        const rail = f.rail ?? "inner";
        (document.getElementById("stair-rail") as HTMLSelectElement).value = rail === "inner" ? (f.type === "stairs_winder_left" ? "left" : "right") : rail;
        document.getElementById("stair-slab-field")!.hidden = f.stair !== "concrete";
        const slab = document.getElementById("stair-slab") as HTMLInputElement;
        if (document.activeElement !== slab) slab.value = String(f.slab ?? 18);
        this.ui.stairType.value = f.type;
        this.ui.stairEntryField.hidden = !f.type.startsWith("stairs_winder");
        if (document.activeElement !== this.ui.stairEntry) this.ui.stairEntry.value = String(Math.round(f.entry ?? 0));
      }
      const door = this.opening();
      this.ui.doorOptions.hidden = !door;
      const win = this.selected?.kind === "window" ? this.plan.windows[this.selected.index] : undefined;
      const depth = document.getElementById("w-depth") as HTMLInputElement;
      document.getElementById("w-depth-field")!.hidden = !win;
      document.getElementById("silloptions")!.hidden = !win;
      const sill = document.getElementById("w-sill") as HTMLInputElement;
      if (win && document.activeElement !== sill) sill.value = String(win.sill ?? 90);
      if (win && document.activeElement !== depth) depth.value = String(win.depth ?? 0);
      if (door && document.activeElement !== this.ui.doorW) {
        this.ui.doorW.value = String(Math.round(Math.hypot(door.b.x - door.a.x, door.b.y - door.a.y) * 2) / 2);
      }
      if (f) {
        const set = (input: HTMLInputElement, value: number) => {
          if (document.activeElement !== input) input.value = String(Math.round(value));
        };
        set(this.ui.furnW, f.w);
        set(this.ui.furnH, f.h);
        set(this.ui.furnRot, f.rotation);
        const z = byId("f-z");
        byId("f-z-field").hidden = f.type.startsWith("stairs") || f.type === "rug";
        if (active !== z) z.value = f.height ? String(Math.round(f.height)) : "";
      }
      this.placeTrace();
      this.placeBar();
      this.onRender?.();
    });
  }

  private noteTimer = 0;
  /** Kurze Rückmeldung unten in der Grafik */
  private note(text: string) {
    const toast = document.getElementById("toast");
    if (!toast) return;
    toast.textContent = text;
    toast.hidden = false;
    clearTimeout(this.noteTimer);
    this.noteTimer = window.setTimeout(() => (toast.hidden = true), 4500);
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
    this.multi = [];
    this.render();
  }

  private point(event: { clientX: number; clientY: number }): Point | undefined {
    const svg = this.container.querySelector("svg");
    const matrix = svg?.getScreenCTM();
    if (!matrix) return undefined;
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: p.x, y: p.y };
  }

  /** 1 % der Seitenbreite in Plankoordinaten, wie im Renderer */
  private unit(): number {
    return this.base.w / 100;
  }

  /** Zeigt den gewählten Ausschnitt, begrenzt auf die Seite. */
  /**
   * Sichtbarer Bereich bei 100 %: das Blatt, mittig erweitert auf das Seitenverhältnis der Arbeitsfläche,
   * damit die ganze Fläche nutzbar ist. Angaben relativ zur Blattecke.
   */
  private extent() {
    const cw = this.container.clientWidth;
    const ch = this.container.clientHeight;
    const aspect = this.fill && cw > 50 && ch > 50 ? cw / ch : this.base.w / this.base.h;
    const w = Math.max(this.base.w, this.base.h * aspect);
    const h = Math.max(this.base.h, this.base.w / aspect);
    return { x: (this.base.w - w) / 2, y: (this.base.h - h) / 2, w, h };
  }

  /** Füllt die Arbeitsfläche den ganzen verfügbaren Platz (breite Ansicht)? */
  private get fill() {
    return getComputedStyle(this.container).getPropertyValue("--fill").trim() === "1";
  }

  private applyZoom() {
    const svg = this.container.querySelector("svg");
    if (!svg) return;
    const e = this.extent();
    const w = e.w / this.zoom.k;
    const h = e.h / this.zoom.k;
    this.zoom.x = Math.min(e.x + e.w - w, Math.max(e.x, this.zoom.x));
    this.zoom.y = Math.min(e.y + e.h - h, Math.max(e.y, this.zoom.y));
    svg.setAttribute("viewBox", `${this.base.x + this.zoom.x} ${this.base.y + this.zoom.y} ${w} ${h}`);
    this.ui.zoomReset.hidden = this.zoom.k <= 1.001;
    this.ui.zoomReset.textContent = `${Math.round(this.zoom.k * 100)} % · Ganze Seite`;
    this.placeBar();
    this.placeTrace();
  }

  private thickness(): number {
    const value = Number(this.ui.wallThickness.value);
    return Number.isFinite(value) ? Math.min(80, Math.max(4, Math.round(value * 2) / 2)) : 11.5;
  }

  /** Die ausgewählte Tür oder das ausgewählte Fenster */
  private opening() {
    const sel = this.selected;
    if (!this.plan || !sel) return undefined;
    return sel.kind === "door" ? this.plan.doors[sel.index] : sel.kind === "window" ? this.plan.windows[sel.index] : undefined;
  }

  /** Rahmen der Mehrfachauswahl. Sein Winkel bleibt, solange dieselben Möbel gewählt sind. */
  private multiFrame() {
    if (!this.plan || this.multi.length < 2) return undefined;
    const key = this.multi.join(",");
    if (key !== this.multiKey) {
      this.multiKey = key;
      this.multiRot = 0;
    }
    return groupFrame(this.multi.map((i) => this.plan!.furniture[i]), this.multiRot);
  }

  /** Der ausgewählte Baukörper */
  private body(): Furniture | undefined {
    const f = this.selected?.kind === "furniture" && this.multi.length <= 1 ? this.plan?.furniture[this.selected.index] : undefined;
    return f?.type === "shaft" ? f : undefined;
  }

  /** Breite jedes Schachts in cm entlang der Reihe */
  private cellWidths(f: Furniture): number[] {
    shaftCells(f);
    return shaftSpans(f).spans.map(([from, to]) => Math.round((to - from) * 2) / 2);
  }

  /** Setzt die Länge des Baukörpers entlang der Schachtreihe */
  private setBodyLength(f: Furniture, length: number) {
    if ((f.row ?? "w") === "w") f.w = Math.max(5, length);
    else f.h = Math.max(5, length);
  }

  /** Index des Schachts unter dem Punkt `p` */
  private cellAt(f: Furniture, p: Point): number {
    const rad = (-f.rotation * Math.PI) / 180;
    const dx = p.x - f.x;
    const dy = p.y - f.y;
    const lx = dx * Math.cos(rad) - dy * Math.sin(rad);
    const ly = dx * Math.sin(rad) + dy * Math.cos(rad);
    const { along, spans } = shaftSpans(f);
    const v = along ? lx : ly;
    const i = spans.findIndex(([from, to]) => v >= from && v <= to);
    return i < 0 ? (v < 0 ? 0 : spans.length - 1) : i;
  }

  /** Teilt einen Schacht in zwei gleich große Hälften */
  private splitCell(f: Furniture, index: number) {
    this.remember();
    const widths = this.cellWidths(f);
    f.cells!.forEach((c, i) => (c.w = widths[i]));
    const cell = f.cells![index];
    cell.w = widths[index] / 2;
    f.cells!.splice(index + 1, 0, { ...cell });
    this.activeCell = index;
    this.render();
  }

  /** Entfernt einen Schacht, der Baukörper wird um seine Breite kürzer */
  private removeCell(f: Furniture, index: number) {
    if ((f.cells?.length ?? 0) < 2) return;
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.remember();
    const widths = this.cellWidths(f);
    f.cells!.forEach((c, i) => (c.w = widths[i]));
    f.cells!.splice(index, 1);
    widths.splice(index, 1);
    this.activeCell = undefined;
    this.setBodyLength(f, widths.reduce((x, y) => x + y, 0));
    this.render();
  }

  private cellsShown = "";
  /** Angeklickter Schacht des ausgewählten Baukörpers */
  private activeCell?: number;

  /** Umriss des angeklickten Schachts in Plankoordinaten */
  private cellMark(): Point[] | undefined {
    const f = this.body();
    if (!f || this.activeCell === undefined || !f.cells || this.activeCell >= f.cells.length) return undefined;
    const { along, spans } = shaftSpans(f);
    const [from, to] = spans[this.activeCell];
    const half = (along ? f.h : f.w) / 2;
    const local: [number, number][] = along ? [[from, -half], [to, -half], [to, half], [from, half]] : [[-half, from], [half, from], [half, to], [-half, to]];
    const rad = (f.rotation * Math.PI) / 180;
    return local.map(([x, y]) => ({ x: f.x + x * Math.cos(rad) - y * Math.sin(rad), y: f.y + x * Math.sin(rad) + y * Math.cos(rad) }));
  }

  /** Liste der Schächte im Bereich „Auswahl“: Art, Breite, runde Öffnung */
  private showCells(f: Furniture) {
    const box = document.getElementById("body-cells")!;
    const cells = f.cells?.length ? f.cells : shaftCells({ ...f });
    const widths = shaftSpans({ ...f, cells }).spans.map(([from, to]) => Math.round((to - from) * 2) / 2);
    const key = JSON.stringify([this.selected?.index, cells.map((c) => [c.kind, c.round, c.d, c.ow, c.oh]), widths, this.activeCell]);
    if (key === this.cellsShown || box.contains(document.activeElement)) return;
    this.cellsShown = key;
    box.replaceChildren(
      ...cells.map((cell, i) => {
        const row = document.createElement("div");
        row.className = i === this.activeCell ? "cell active" : "cell";
        const kind = document.createElement("select");
        kind.title = `Art von Schacht ${i + 1}`;
        for (const [value, name] of CELL_KINDS) kind.append(new Option(name, value, false, value === cell.kind));
        kind.addEventListener("change", () => {
          this.remember();
          shaftCells(f)[i].kind = kind.value as (typeof CELL_KINDS)[number][0];
          this.render();
        });
        const width = Object.assign(document.createElement("input"), { type: "number", min: "5", max: "400", step: "1", value: String(widths[i]), title: "Breite in cm" });
        width.addEventListener("change", () => {
          this.remember();
          const all = this.cellWidths(f);
          all[i] = Math.max(5, Math.min(400, Number(width.value) || all[i]));
          f.cells!.forEach((c, j) => (c.w = all[j]));
          this.setBodyLength(f, all.reduce((x, y) => x + y, 0));
          width.blur();
          this.render();
        });
        const deep = (f.row ?? "w") === "w" ? "h" : "w";
        /** Lässt Schacht und Baukörper mitwachsen, wenn die Öffnung sonst nicht hineinpasst */
        const fit = (alongSize: number, acrossSize: number) => {
          const all = this.cellWidths(f);
          if (alongSize && all[i] < alongSize + 4) {
            all[i] = alongSize + 4;
            f.cells!.forEach((o, j) => (o.w = all[j]));
            this.setBodyLength(f, all.reduce((x, y) => x + y, 0));
          }
          if (acrossSize && f[deep] < acrossSize + 4) f[deep] = acrossSize + 4;
        };
        const size = (value: number | undefined, title: string) =>
          Object.assign(document.createElement("input"), { type: "number", min: "0", max: "200", step: "1", value: value ? String(value) : "", placeholder: "auto", title });
        // Form der Öffnung und ihre lichten Maße, leer = passend zur Größe des Schachts
        const shape = document.createElement("select");
        shape.className = "shape";
        shape.title = "Form der Öffnung";
        shape.append(new Option("rechteckig", "rect", false, !cell.round), new Option("rund", "round", false, !!cell.round));
        const dia = size(cell.d, "Durchmesser der runden Öffnung in cm");
        const ow = size(cell.ow, "Lichte Breite der Öffnung in cm");
        const oh = size(cell.oh, "Lichte Tiefe der Öffnung in cm");
        ow.placeholder = "Breite";
        oh.placeholder = "Tiefe";
        const read = (input: HTMLInputElement) => Math.max(0, Math.min(200, Number(input.value) || 0));
        const store = () => {
          this.remember();
          const c = shaftCells(f)[i];
          const set = (key: "d" | "ow" | "oh", value: number) => {
            if (value) c[key] = value;
            else delete c[key];
          };
          if (shape.value === "round") c.round = true;
          else delete c.round;
          set("d", read(dia));
          set("ow", read(ow));
          set("oh", read(oh));
          if (c.round) fit(c.d ?? 0, c.d ?? 0);
          else fit(c.ow ?? 0, c.oh ?? 0);
          this.render();
        };
        const named = (text: string, unit: string, ...inputs: (HTMLElement | string)[]) => {
          const label = document.createElement("label");
          label.append(text, ...inputs, unit);
          return label;
        };
        const roundBox = named("Ø", "cm", dia);
        const rectBox = named("", "cm", ow, "×", oh);
        const toggle = () => {
          roundBox.hidden = shape.value !== "round";
          rectBox.hidden = shape.value === "round";
        };
        toggle();
        shape.addEventListener("change", () => {
          toggle();
          store();
        });
        for (const input of [dia, ow, oh]) {
          input.addEventListener("change", () => {
            store();
            input.blur();
          });
        }
        const opening = document.createElement("div");
        opening.className = "opening";
        opening.hidden = cell.kind === "solid";
        opening.append(named("Öffnung", "", shape), roundBox, rectBox);
        kind.addEventListener("change", () => (opening.hidden = kind.value === "solid"));
        const drop = Object.assign(document.createElement("button"), { type: "button", className: "secondary", textContent: "×", title: "Schacht entfernen", disabled: cells.length < 2 });
        drop.addEventListener("click", () => this.removeCell(f, i));
        row.append(kind, drop, named("Breite", "cm", width), opening);
        return row;
      }),
    );
  }

  /** Lage der Seite vor dem laufenden Zug */
  private pinned?: { x: number; y: number; w: number };
  /** Baukörper, der gerade aufgezogen wird */
  private bodyDraw?: { start: Point; index: number; free?: boolean };
  private wallFree?: { key: string; free: Set<string> };

  /** Erkannte Wand an einer Raumkante: `side` zeigt von der Kante in den eigenen Raum (quer zur Kante, ±1). */
  private edgeSides(index: number) {
    const g = this.grabEdge(index);
    const mid = { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 };
    // Ohne Nachbarraum liegt die Wand außen, also auf der Seite, auf der kein Raum ist
    const room = this.plan!.rooms[Math.floor(index / 1000)].polygon;
    const inward = inPolygon({ x: mid.x + g.nrm.x * 3, y: mid.y + g.nrm.y * 3 }, room) ? 1 : -1;
    const side = g.opposite !== undefined ? -Math.sign(g.opposite) : inward;
    return { g, mid, side };
  }

  /** Fläche der ausgewählten erkannten Wand, von der Raumkante bis zur gegenüberliegenden Seite. */
  private edgeMark(): Point[] | undefined {
    if (!this.plan || this.selected?.kind !== "edge") return undefined;
    const { g, side } = this.edgeSides(this.selected.index);
    const depth = g.opposite ?? -side * 30;
    const shift = (q: Point) => ({ x: q.x + g.nrm.x * depth, y: q.y + g.nrm.y * depth });
    return [g.ends.a, g.ends.b, shift(g.ends.b), shift(g.ends.a)];
  }
  private others?: { wall: object; count: number; probe: ReturnType<typeof wallProbe> };

  /** Wände des Plans ohne die Mauer `w`, während eines Zugs nur einmal berechnet */
  private othersProbe(w: FloorPlan["walls"][number]) {
    const plan = this.plan!;
    if (this.others?.wall !== w || this.others.count !== plan.walls.length) {
      this.others = { wall: w, count: plan.walls.length, probe: wallProbe({ ...plan, walls: plan.walls.filter((o) => o !== w) }) };
    }
    return this.others.probe;
  }

  /**
   * Griffe der ausgewählten Mauer: an den Enden für die Länge, an den Längsseiten für die Dicke.
   * Eine Seite, die an einer anderen Wand anliegt, bekommt keinen Griff.
   */
  private wallHandles(): (Point & { key: "a" | "b" | "l" | "r" | "own" | "opp" | "div" | "ca" | "cb"; deg?: number; index?: number })[] {
    const plan = this.plan;
    const body = this.body();
    if (body && (body.cells?.length ?? 0) > 1) {
      // Baukörper: ein Griff auf jeder Trennlinie zwischen zwei Schächten
      const { along, spans } = shaftSpans(body);
      const rad = (body.rotation * Math.PI) / 180;
      return spans.slice(0, -1).map(([, to], index) => {
        const [x, y] = along ? [to, 0] : [0, to];
        return { key: "div" as const, index, deg: body.rotation + 45, x: body.x + x * Math.cos(rad) - y * Math.sin(rad), y: body.y + x * Math.sin(rad) + y * Math.cos(rad) };
      });
    }
    if (plan && this.selected?.kind === "edge") {
      // Erkannte Wand: je ein Griff an beiden Seiten, etwas in den Raum gerückt, damit die Wand selbst greifbar bleibt
      const { g, mid, side } = this.edgeSides(this.selected.index);
      const out = (this.unit() / this.zoom.k) * 0.8;
      const deg = (Math.atan2(g.b.y - g.a.y, g.b.x - g.a.x) * 180) / Math.PI;
      const at = (o: number) => ({ x: mid.x + g.nrm.x * o, y: mid.y + g.nrm.y * o, deg });
      const hs: (Point & { key: "own" | "opp" | "ca" | "cb"; deg?: number })[] = [{ key: "own", ...at(side * out) }];
      if (g.opposite !== undefined) hs.push({ key: "opp", ...at(g.opposite - side * out) });
      // Ecken des Raums an dieser Kante: Ziehen verschiebt beide Wände, die sich dort treffen
      hs.push({ key: "ca", x: g.a.x, y: g.a.y, deg: deg + 45 }, { key: "cb", x: g.b.x, y: g.b.y, deg: deg + 45 });
      return hs;
    }
    const w = this.selected?.kind === "wall" && this.multi.length <= 1 ? plan?.walls[this.selected.index] : undefined;
    if (!plan || !w) return [];
    const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
    const d = { x: (w.b.x - w.a.x) / len, y: (w.b.y - w.a.y) / len };
    const n = { x: -d.y, y: d.x };
    const half = w.thickness / 2;
    const at = (along: number, side: number) => ({ x: w.a.x + d.x * along + n.x * side, y: w.a.y + d.y * along + n.y * side });
    // Welche Seiten frei sind, bleibt während des Ziehens fest
    const key = `${this.selected!.index}:${JSON.stringify(plan.walls)}:${plan.passages.length}:${plan.rooms.length}`;
    if (!this.drag && this.wallFree?.key !== key) {
      const others = wallProbe({ ...plan, walls: plan.walls.filter((o) => o !== w) });
      const free = new Set<string>();
      if (!others.isWall(at(-2, 0)) && !others.isWall(at(1, 0))) free.add("a");
      if (!others.isWall(at(len + 2, 0)) && !others.isWall(at(len - 1, 0))) free.add("b");
      for (const [name, side] of [["l", -1], ["r", 1]] as const) {
        const hits = [0.25, 0.5, 0.75].filter((t) => others.isWall(at(len * t, side * (half + 2)))).length;
        if (hits < 2) free.add(name);
      }
      this.wallFree = { key, free };
    }
    const free = this.wallFree?.free ?? new Set<string>();
    const deg = (Math.atan2(d.y, d.x) * 180) / Math.PI;
    // Bei dünnen Mauern rücken die Seitengriffe nach außen, damit die Mauer selbst greifbar bleibt
    const out = Math.max(0, (this.unit() / this.zoom.k) * 1.2 - half);
    const all = [
      { key: "a" as const, ...at(0, 0), deg },
      { key: "b" as const, ...at(len, 0), deg },
      { key: "l" as const, ...at(len / 2, -half - out), deg },
      { key: "r" as const, ...at(len / 2, half + out), deg },
    ];
    return all.filter((h) => free.has(h.key));
  }

  /** Griff des ausgewählten Möbels unter dem Zeiger */
  private handleAt(p: Point): Handle | undefined {
    if (this.selected?.kind !== "furniture" || !this.plan) return undefined;
    const f = this.multiFrame() ?? this.plan.furniture[this.selected.index];
    const u = this.unit() / this.zoom.k;
    const hs = furnitureHandles(f, u);
    // Drehgriff zuerst, dann Ecken vor Kanten
    const order = [...hs].sort((a, b) => Number(b.kind !== "scale") - Number(a.kind !== "scale") || Math.abs(b.sx * b.sy) - Math.abs(a.sx * a.sy));
    return order.find((h) => Math.hypot(p.x - h.x, p.y - h.y) <= u * 0.9);
  }

  /**
   * Richtet den Endpunkt einer neuen Mauer aus: Er rastet auf die nächstliegende Richtung ein,
   * also waagerecht, senkrecht oder parallel bzw. quer zur zuletzt angeklickten Wand.
   */
  private constrain(a: Point, p: Point, free: boolean): Point {
    if (free || !this.ui.wallStraight.checked) return p;
    const angles = [0, 90];
    if (this.refAngle !== undefined && this.refAngle % 90 !== 0) angles.push(this.refAngle, this.refAngle + 90);
    let best = p;
    let bestDist = Infinity;
    for (const deg of angles) {
      const rad = (deg * Math.PI) / 180;
      const d = { x: Math.cos(rad), y: Math.sin(rad) };
      const t = (p.x - a.x) * d.x + (p.y - a.y) * d.y;
      const q = { x: a.x + d.x * t, y: a.y + d.y * t };
      const dist = Math.hypot(q.x - p.x, q.y - p.y);
      if (dist < bestDist) {
        best = q;
        bestDist = dist;
      }
    }
    return best;
  }

  /** Übernimmt Dicke und Richtung der Wand an der Stelle `p` als Vorgabe für neue Mauern. */
  private adoptWall(p: Point) {
    const found = wallProbe(this.plan!).measure(p);
    if (!found) return;
    const thickness = Math.min(80, Math.max(4, found.thickness));
    this.ui.wallThickness.value = String(thickness);
    this.refAngle = found.angle;
    this.note(`Dicke ${String(thickness).replace(".", ",")} cm übernommen. Ziehe jetzt die neue Mauer.`);
  }

  /** Zeigt im Mauerwerkzeug an, wie dick die Wand unter dem Zeiger ist. */
  private showWallTip(event: PointerEvent, p: Point) {
    cancelAnimationFrame(this.tipFrame);
    this.tipFrame = requestAnimationFrame(() => {
      if (this.tool !== "wall-add") return;
      const tip = this.ui.wallTip;
      const found = this.plan && this.tool === "wall-add" && !this.guideMoved ? wallProbe(this.plan).measure(p) : undefined;
      tip.hidden = !found;
      this.container.style.cursor = found ? "copy" : "crosshair";
      if (!found) return;
      const box = this.container.getBoundingClientRect();
      tip.style.left = `${event.clientX - box.left}px`;
      tip.style.top = `${event.clientY - box.top}px`;
      tip.textContent = `${String(found.thickness).replace(".", ",")} cm · Klick übernimmt die Dicke`;
    });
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
    const fs = this.unit() * 1.75;
    const rooms = plan.rooms.filter((r) => r.polygon.length >= 3);
    for (const [i, r] of rooms.entries()) {
      const c = inPolygon(r.label, r.polygon) ? r.label : centroid(r.polygon);
      if (Math.abs(p.x - c.x) <= r.name.length * fs * 0.32 + fs * 0.4 && Math.abs(p.y - c.y) <= fs * 0.8) {
        return { kind: "label", index: i };
      }
    }
    for (const [i, w] of plan.windows.entries()) {
      const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
      if (len && distToSegment(p, w.a, w.b) <= 20) return { kind: "window", index: i };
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
    // Raumwände: nächste Raumkante. Auf der Wand großzügig, im Raum nur dicht an der Kante,
    // damit auch dünne Innenwände zu greifen sind.
    const inside = plan.rooms.some((r) => r.type !== "balcony" && r.polygon.length >= 3 && inPolygon(p, r.polygon));
    const onDoor = plan.doors.findIndex((d) => distToSegment(p, d.a, d.b) <= 10);
    if (onDoor >= 0) return { kind: "door", index: onDoor };
    if (inside && best) return { kind: "door", index: best.index };
    let edge: { index: number; dist: number } | undefined;
    for (const [ri, r] of plan.rooms.entries()) {
      if (r.polygon.length < 3) continue;
      const reach = inside ? Math.max(8, this.unit()) : r.type === "balcony" ? 8 : 32;
      r.polygon.forEach((a, i) => {
        const dist = distToSegment(p, a, r.polygon[(i + 1) % r.polygon.length]);
        if (dist <= reach && (!edge || dist < edge.dist)) edge = { index: ri * 1000 + i, dist };
      });
    }
    if (edge) return { kind: "edge", index: (edge as { index: number }).index };
    return best ? { kind: "door", index: best.index } : undefined;
  }

  /** Bereitet das Verschieben einer Raumwand vor: alle Kanten derselben Wand, ihre Öffnungen und Fluchten */
  private grabEdge(index: number, chain = true) {
    const plan = this.plan!;
    const poly = plan.rooms[Math.floor(index / 1000)].polygon;
    const a = poly[index % 1000];
    const b = poly[(index % 1000 + 1) % poly.length];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    const nrm = { x: -d.y, y: d.x };
    const off = (q: Point) => (q.x - a.x) * nrm.x + (q.y - a.y) * nrm.y;
    const along = (q: Point) => (q.x - a.x) * d.x + (q.y - a.y) * d.y;
    const points = new Map<Point, { x: number; y: number }>();
    const lines: number[] = [];
    for (const r of plan.rooms) {
      r.polygon.forEach((q, i) => {
        const e = r.polygon[(i + 1) % r.polygon.length];
        const l = Math.hypot(e.x - q.x, e.y - q.y);
        if (l < 1 || Math.abs((e.x - q.x) * d.y - (e.y - q.y) * d.x) / l > 0.03) return;
        const lo = Math.min(along(q), along(e));
        const hi = Math.max(along(q), along(e));
        const overlap = Math.min(hi, len) - Math.max(lo, 0);
        // Dieselbe Wand: die Kante selbst und die gegenüberliegende Seite im Nachbarraum
        if (Math.abs(off(q)) <= 65 && overlap > 10) {
          points.set(q, { ...q });
          points.set(e, { ...e });
        } else lines.push(off(q));
      });
    }
    // Die ganze Wand: Kanten anderer Räume, die in derselben Flucht anschließen (auch über eine Querwand hinweg)
    let lo = 0;
    let hi = len;
    for (let grown = chain; grown; ) {
      grown = false;
      const offs = [...points.keys()].map(off);
      for (const r of plan.rooms) {
        r.polygon.forEach((q, i) => {
          const e = r.polygon[(i + 1) % r.polygon.length];
          if (points.has(q) && points.has(e)) return;
          const l = Math.hypot(e.x - q.x, e.y - q.y);
          if (l < 1 || Math.abs((e.x - q.x) * d.y - (e.y - q.y) * d.x) / l > 0.03) return;
          const o = off(q);
          if (!offs.some((v) => Math.abs(v - o) < 1)) return;
          const from = Math.min(along(q), along(e));
          const to = Math.max(along(q), along(e));
          if (from > hi + 70 || to < lo - 70) return;
          points.set(q, { ...q });
          points.set(e, { ...e });
          lo = Math.min(lo, from);
          hi = Math.max(hi, to);
          grown = true;
        });
      }
    }
    const ends = { a: { x: a.x + d.x * lo, y: a.y + d.y * lo }, b: { x: a.x + d.x * hi, y: a.y + d.y * hi } };
    for (let i = lines.length - 1; i >= 0; i--) if ([...points.keys()].some((q) => Math.abs(off(q) - lines[i]) < 0.01)) lines.splice(i, 1);
    const openings = [...plan.doors, ...plan.windows, ...plan.passages]
      .filter((o) => {
        // Nur Öffnungen, die in dieser Wand liegen, also parallel zu ihr verlaufen
        const l = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) || 1;
        const parallel = Math.abs((o.b.x - o.a.x) * d.y - (o.b.y - o.a.y) * d.x) / l < 0.2;
        return parallel && distToSegment({ x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 }, ends.a, ends.b) <= 45;
      })
      .map((o) => ({ o, a: { ...o.a }, b: { ...o.b } }));
    // Fluchten, auf die die Wand einrastet: gleiche Linie und eine Wandstärke daneben
    const own = [...points.keys()].map(off);
    // Gegenüberliegende Seite der Wand (im Nachbarraum), als Abstand quer zur Kante
    const far = [...points.keys()].map(off).filter((o) => Math.abs(o) >= 1);
    const opposite = far.length ? far.sort((x, y) => x - y)[Math.floor(far.length / 2)] : undefined;
    return { nrm, points, openings, lines, own, a, b, ends, off, opposite, clamp: undefined as { min: number; max: number } | undefined };
  }

  /** Lage der Wandkanten quer zur Achse a-b (Abstand von der Achse), gesucht hinter beiden Enden und entlang der Mauer. */
  private wallFaces(probe: ReturnType<typeof wallProbe>, a: Point, b: Point, range: number): number[] {
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    const n = { x: -d.y, y: d.x };
    const at = (along: number, side: number) => ({ x: a.x + d.x * along + n.x * side, y: a.y + d.y * along + n.y * side });
    const faces: number[] = [];
    const scan = (along: number) => {
      let prev = probe.isWall(at(along, -range - 0.5));
      for (let side = -range; side <= range; side += 0.5) {
        const now = probe.isWall(at(along, side));
        if (now !== prev) faces.push(side - 0.25);
        prev = now;
      }
    };
    const reach = (from: number, sign: number) => {
      for (let t = 0; t <= 30; t += 0.5) if (probe.isWall(at(from + sign * t, 0))) return t;
      return undefined;
    };
    const ahead = reach(len, 1);
    const behind = reach(0, -1);
    for (const depth of [3, 20, 40, 60]) {
      if (ahead !== undefined) scan(len + ahead + depth);
      if (behind !== undefined) scan(-behind - depth);
    }
    scan(len / 2);
    return faces;
  }

  /** Lässt eine neue Mauer beim Ziehen an vorhandenen Wänden einrasten. */
  private snapGuide(g: NonNullable<Editor["guide"]>, axisFixed: boolean) {
    this.snapWall(g, g.probe!, { lateral: !axisFixed, a: axisFixed ? "keep" : "extend", b: "extend" });
  }

  /**
   * Rastet eine Mauer an anderen Wänden ein. `lateral` legt die Längskanten bündig an Wandkanten,
   * die Enden schließen an eine Wand kurz davor an ("extend" verlängert, "move" verschiebt die ganze Mauer).
   */
  private snapWall(
    g: { a: Point; b: Point; thickness?: number },
    probe: ReturnType<typeof wallProbe>,
    mode: { lateral: boolean; a: "keep" | "extend" | "move"; b: "keep" | "extend" | "move"; far?: number },
  ) {
    const axisFixed = !mode.lateral;
    const far = mode.far ?? 30;
    const len = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
    if (len < 20) return;
    const d = { x: (g.b.x - g.a.x) / len, y: (g.b.y - g.a.y) / len };
    const n = { x: -d.y, y: d.x };
    const half = (g.thickness ?? this.thickness()) / 2;
    const at = (o: Point, along: number, side: number) => ({ x: o.x + d.x * along + n.x * side, y: o.y + d.y * along + n.y * side });
    // Abstand bis zur nächsten Wand in Zugrichtung (0, wenn der Punkt schon in einer Wand liegt)
    const reach = (o: Point, sign: number) => {
      for (let t = 0; t <= far; t += 0.5) if (probe.isWall(at(o, sign * t, 0))) return t;
      return undefined;
    };
    if (!axisFixed) {
      // Wandkanten quer zur Mauer suchen: knapp hinter beiden Enden und entlang der Mauer
      let best: number | undefined;
      const scan = (o: Point, along: number) => {
        let prev = probe.isWall(at(o, along, -half - 12.5));
        for (let side = -half - 12; side <= half + 12; side += 0.5) {
          const now = probe.isWall(at(o, along, side));
          if (now !== prev) {
            const face = side - 0.25;
            for (const edge of [-half, half]) {
              const delta = face - edge;
              if (Math.abs(delta) <= 10 && (best === undefined || Math.abs(delta) < Math.abs(best))) best = delta;
            }
          }
          prev = now;
        }
      };
      const ahead = reach(g.b, 1);
      const behind = reach(g.a, -1);
      // Auch tiefer hinter der Fläche suchen: Dort verlaufen die Kanten einer Wand, die in die Ecke mündet
      for (const depth of [3, 20, 40, 60]) {
        if (ahead !== undefined) scan(g.b, ahead + depth);
        if (behind !== undefined) scan(g.a, -behind - depth);
      }
      scan(g.a, len / 2);
      if (best !== undefined && Math.abs(best) > 0.3) {
        const shift = Math.round(best * 2) / 2;
        g.a = at(g.a, 0, shift);
        g.b = at(g.b, 0, shift);
      }
    }
    // Lücke bis zur Wand schließen
    const gap = mode.b === "keep" ? undefined : reach(g.b, 1);
    const back = mode.a === "keep" ? undefined : reach(g.a, -1);
    if (mode.a === "move" || mode.b === "move") {
      // Beim Verschieben wandert die ganze Mauer an die nähere Fläche
      const moves = [gap !== undefined && gap > 0 ? gap + 0.5 : 0, back !== undefined && back > 0 ? -back - 0.5 : 0].filter((t) => t);
      const t = moves.sort((x, y) => Math.abs(x) - Math.abs(y))[0];
      if (t) {
        g.a = at(g.a, t, 0);
        g.b = at(g.b, t, 0);
      }
      return;
    }
    if (gap !== undefined && gap > 0) g.b = at(g.b, gap + 1, 0);
    if (back !== undefined && back > 0) g.a = at(g.a, -back - 1, 0);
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
    if (!p || event.button > 1) return;
    this.container.setPointerCapture(event.pointerId);
    if (event.button === 1) {
      event.preventDefault();
      this.pan = { cx: event.clientX, cy: event.clientY, x: this.zoom.x, y: this.zoom.y };
      return;
    }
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
    const hitText = this.tool === "select" && (event.target as Element).closest?.('[data-edit="text"]');
    if (hitText) {
      const index = Number(hitText.getAttribute("data-index"));
      const t = this.plan!.texts![index];
      this.multi = [];
      this.selected = { kind: "text", index };
      this.drag = { start: p, origin: { x: t.x, y: t.y }, moved: false };
      this.render();
      return;
    }
    const hitDim = this.tool === "select" && (event.target as Element).closest?.('[data-edit="dimnote"],[data-edit="title"],[data-edit="note"]');
    if (hitDim) {
      this.multi = [];
      this.selected = { kind: hitDim.getAttribute("data-edit") as "dimnote" | "title" | "note", index: 0 };
      this.drag = { start: p, origin: { x: Number(hitDim.getAttribute("x")), y: Number(hitDim.getAttribute("y")) }, moved: false };
      this.render();
      return;
    }
    const hitBanner = this.tool === "select" && this.plan!.banner && (event.target as Element).closest?.("[data-bannertext],[data-banner]");
    if (hitBanner) {
      const banner = this.plan!.banner!;
      const index = hitBanner.getAttribute("data-bannertext");
      this.multi = [];
      this.selected = index === null ? { kind: "banner", index: 0 } : { kind: "bannertext", index: Number(index) };
      const from = index === null ? banner : banner.texts[Number(index)];
      // Umriss des ganzen Banners in Seitenanteilen, für das Einrasten am Rand
      const box = (this.container.querySelector('[data-banner="block"]') as SVGGraphicsElement).getBBox();
      this.drag = {
        start: p,
        origin: { x: from.x, y: from.y },
        moved: false,
        bannerBox: {
          x: (box.x - this.base.x) / this.base.w - banner.x,
          y: (box.y - this.base.y) / this.base.h - banner.y,
          w: box.width / this.base.w,
          h: box.height / this.base.h,
        },
      };
      this.render();
      return;
    }
    if (this.tool === "select") {
      const divider = this.wallHandles().find((h) => h.key === "div" && Math.hypot(p.x - h.x, p.y - h.y) <= (this.unit() / this.zoom.k) * 0.6);
      if (divider) {
        const f = this.body()!;
        this.drag = { start: p, origin: { x: f.x, y: f.y }, moved: false, divider: { index: divider.index!, spans: shaftSpans(f).spans } };
        return;
      }
      const handle = this.handleAt(p);
      if (handle) {
        const box = this.multiFrame();
        const f = box ?? this.plan!.furniture[this.selected!.index];
        this.drag = {
          start: p,
          origin: { x: f.x, y: f.y },
          moved: false,
          handle,
          from: { ...(f as Furniture) },
          group: box ? this.multi.map((i) => ({ index: i, ...this.plan!.furniture[i] })) : undefined,
        };
        return;
      }
      const grip = this.wallHandles().find((h) => h.key !== "div" && Math.hypot(p.x - h.x, p.y - h.y) <= (this.unit() / this.zoom.k) * 0.9);
      if (grip && (grip.key === "own" || grip.key === "opp")) {
        // Nur eine Seite der erkannten Wand ziehen: Die Wand wird dicker oder dünner
        const g = this.grabEdge(this.selected!.index);
        const c = g.opposite;
        const mine = grip.key === "own";
        for (const q of [...g.points.keys()]) if (Math.abs(g.off(q)) < 1 !== mine) g.points.delete(q);
        g.openings = [];
        g.own = [mine ? 0 : c!];
        if (c !== undefined) {
          const room = 4 - Math.abs(c);
          g.clamp = mine === c > 0 ? { min: -Infinity, max: -room } : { min: room, max: Infinity };
        }
        this.drag = { start: p, origin: { ...p }, moved: false, edge: g };
        return;
      }
      if (grip && (grip.key === "ca" || grip.key === "cb")) {
        const index = this.selected!.index;
        const room = Math.floor(index / 1000);
        const n = this.plan!.rooms[room].polygon.length;
        const next = (index % 1000 + (grip.key === "ca" ? n - 1 : 1)) % n;
        this.drag = { start: p, origin: { ...p }, moved: false, corner: [this.grabEdge(index), this.grabEdge(room * 1000 + next)] };
        return;
      }
      if (grip) {
        const w = this.plan!.walls[this.selected!.index];
        this.drag = { start: p, origin: { ...w.a }, moved: false, wallHandle: { key: grip.key as "a" | "b" | "l" | "r", a: { ...w.a }, b: { ...w.b }, thickness: w.thickness } };
        return;
      }
      const open = this.opening();
      if (open) {
        const reach = (this.unit() / this.zoom.k) * 1.1;
        const end = Math.hypot(p.x - open.a.x, p.y - open.a.y) <= reach ? "a" : Math.hypot(p.x - open.b.x, p.y - open.b.y) <= reach ? "b" : undefined;
        if (end) {
          this.drag = { start: p, origin: { ...open[end] }, moved: false, openingEnd: end };
          return;
        }
      }
      const before = this.selected;
      this.selected = this.hit(p);
      const sel = this.selected;
      // In einem unterteilten Baukörper merkt sich der Klick den getroffenen Schacht
      const hitBody = sel?.kind === "furniture" ? this.plan!.furniture[sel.index] : undefined;
      this.activeCell = hitBody?.type === "shaft" && (hitBody.cells?.length ?? 0) > 1 ? this.cellAt(hitBody, p) : undefined;
      if (sel?.kind !== "furniture") this.multi = [];
      if (sel?.kind === "furniture") {
        const all = this.plan!.furniture;
        const f = all[sel.index];
        // Zur Gruppe gehörende Möbel werden immer zusammen gewählt
        const members = f.group === undefined ? [sel.index] : all.flatMap((o, i) => (o.group === f.group ? [i] : []));
        if (event.ctrlKey || event.metaKey) {
          const base = this.multi.length ? this.multi : before?.kind === "furniture" ? [before.index] : [];
          this.multi = members.every((i) => base.includes(i))
            ? base.filter((i) => !members.includes(i))
            : [...new Set([...base, ...members])];
          this.drag = undefined;
          if (!this.multi.length) this.selected = undefined;
          this.render();
          return;
        }
        if (!this.multi.includes(sel.index)) this.multi = members.length > 1 ? members : [];
        this.drag = {
          start: p,
          origin: { x: f.x, y: f.y },
          moved: false,
          from: { ...f },
          group: this.multi.length > 1 ? this.multi.map((i) => ({ index: i, x: all[i].x, y: all[i].y })) : undefined,
        };
      } else if (sel?.kind === "label") {
        this.drag = { start: p, origin: { ...this.labelRoom(sel.index).label }, moved: false };
      } else if (sel?.kind === "door" || sel?.kind === "window") {
        const d = this.opening()!;
        const mid = { x: (d.a.x + d.b.x) / 2, y: (d.a.y + d.b.y) / 2 };
        // Die Wand wird ohne diese Tür abgetastet, sonst zählt ihre eigene Öffnung nicht als Wand
        this.drag = {
          start: p,
          origin: mid,
          moved: false,
          door: {
            length: Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y),
            grab: { x: p.x - mid.x, y: p.y - mid.y },
            probe: wallProbe(this.plan!),
          },
        };
      } else if (sel?.kind === "edge") {
        this.drag = { start: p, origin: { ...p }, moved: false, edge: this.grabEdge(sel.index, !event.shiftKey) };
      } else if (sel?.kind === "wall") {
        const w = this.plan!.walls[sel.index];
        this.drag = { start: p, origin: { ...w.a }, moved: false, wallEnd: { ...w.b } };
      } else {
        this.drag = undefined;
        // Auf freier Fläche verschiebt Ziehen den vergrößerten Ausschnitt
        if (!sel && this.zoom.k > 1) this.pan = { cx: event.clientX, cy: event.clientY, x: this.zoom.x, y: this.zoom.y };
      }
    } else {
      if (this.tool === "door-add" || this.tool === "window-add") {
        this.addOpening(this.tool === "door-add" ? "door" : "window", p);
        return;
      }
      if (this.tool === "body-add") {
        // Baukörper aufziehen: Er entsteht sofort und wächst mit dem Zug
        this.remember();
        this.plan!.furniture.push({ type: "shaft", x: p.x, y: p.y, w: 1, h: 1, rotation: 0, entry: 0, down: false, cells: [{ kind: "install" }] });
        this.bodyDraw = { start: p, index: this.plan!.furniture.length - 1 };
        return;
      }
      const remove = this.tool === "wall-remove";
      const split = this.tool === "room-split";
      this.guide = { a: p, b: p, remove, split, thickness: split ? 5 : remove ? undefined : this.thickness() };
      if (this.tool === "wall-add") {
        // Beginnt die Mauer auf einer Wand, kann sie diese in gleicher Dicke und Flucht fortsetzen
        this.guide.start = p;
        this.guide.own = this.thickness();
        this.guide.probe = wallProbe(this.plan!);
        this.guide.from = this.guide.probe.measure(p);
        // Knapp neben einer Wand angesetzt (etwa vor ihrem Ende): die nächste Wandstelle im Umkreis zählt
        for (let r = 3; r <= 9 && !this.guide.from; r += 3) {
          for (let deg = 0; deg < 360 && !this.guide.from; deg += 15) {
            const q = { x: p.x + Math.cos((deg * Math.PI) / 180) * r, y: p.y + Math.sin((deg * Math.PI) / 180) * r };
            this.guide.from = this.guide.probe.measure(q);
            if (this.guide.from) this.guide.start = q;
          }
        }
      }
    }
    this.render();
  }

  /** Teilt den Raum unter der Linie in zwei Räume. Der Teil ohne den bisherigen Namen wird der neue Raum. */
  private splitRoom(a: Point, b: Point) {
    const plan = this.plan!;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const room = plan.rooms.find((r) => r.polygon.length >= 3 && inPolygon(mid, r.polygon));
    const parts = room && splitPolygon(room.polygon, a, b);
    if (!room || !parts || parts.some((p) => polygonArea(p) < 5000)) {
      this.note("Hier lässt sich kein Raum teilen. Ziehe die Linie quer durch den Raum, von Wand zu Wand.");
      return;
    }
    this.remember();
    const label = inPolygon(room.label, room.polygon) ? room.label : centroid(room.polygon);
    const keep = inPolygon(label, parts[0]) ? 0 : inPolygon(label, parts[1]) ? 1 : polygonArea(parts[0]) >= polygonArea(parts[1]) ? 0 : 1;
    const fresh = parts[1 - keep];
    room.polygon = parts[keep];
    if (!inPolygon(room.label, room.polygon)) room.label = centroid(room.polygon);
    // Ein frei gesetzter Text im neuen Teil war als Raumname gedacht: Er wird zum Namen des Raums
    const textIndex = (plan.texts ?? []).findIndex((t) => inPolygon({ x: t.x, y: t.y }, fresh));
    const text = textIndex >= 0 ? plan.texts!.splice(textIndex, 1)[0] : undefined;
    const name = text?.text.trim() || "Raum";
    let n = plan.rooms.length + 1;
    while (plan.rooms.some((r) => r.id === `r${n}`)) n++;
    const c = centroid(fresh);
    plan.rooms.push({
      id: `r${n}`,
      name,
      type: roomTypeOf(name) ?? room.type,
      polygon: fresh,
      label: text ? { x: text.x, y: text.y } : inPolygon(c, fresh) ? c : fresh[0],
    });
    this.setTool("select");
    const index = plan.rooms.filter((r) => r.polygon.length >= 3).length - 1;
    this.selected = { kind: "label", index };
    this.note(text ? `„${name}“ ist jetzt ein eigener Raum mit eigener Fläche.` : "Der neue Raum ist ausgewählt. Trage links seinen Namen ein.");
    if (!text) {
      requestAnimationFrame(() => {
        const input = document.getElementById("t-text") as HTMLInputElement;
        input.focus();
        input.select();
      });
    }
  }

  private labelRoom(index: number) {
    return this.plan!.rooms.filter((r) => r.polygon.length >= 3)[index];
  }

  private move(event: PointerEvent) {
    if (this.pan) {
      const scale = this.extent().w / this.zoom.k / (this.container.clientWidth || 1);
      this.zoom.x = this.pan.x - (event.clientX - this.pan.cx) * scale;
      this.zoom.y = this.pan.y - (event.clientY - this.pan.cy) * scale;
      this.applyZoom();
      return;
    }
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
    if (this.tool === "wall-add") this.showWallTip(event, p);
    if (this.bodyDraw) {
      const f = this.plan!.furniture[this.bodyDraw.index];
      const a = this.bodyDraw.start;
      f.w = Math.max(1, Math.round(Math.abs(p.x - a.x)));
      f.h = Math.max(1, Math.round(Math.abs(p.y - a.y)));
      f.x = a.x + (Math.sign(p.x - a.x) || 1) * (f.w / 2);
      f.y = a.y + (Math.sign(p.y - a.y) || 1) * (f.h / 2);
      this.bodyDraw.free = event.altKey;
      this.render();
      return;
    }
    // Zeigt an, dass sich die Wand unter dem Zeiger greifen und verschieben lässt
    if (this.tool === "select" && !this.drag && !this.guide) {
      this.container.style.cursor = this.hit(p)?.kind === "edge" ? "move" : "default";
    }
    if (this.guide) {
      if (Math.hypot(p.x - this.guide.a.x, p.y - this.guide.a.y) > 15) this.guideMoved = true;
      const g = this.guide;
      if (g.from && g.start) {
        // Die Mauer rastet auf die nähere Ausrichtung ein: in Flucht der Wand oder quer dazu.
        // Läuft dort eine Wand in dieser Richtung, übernimmt sie deren Dicke und Achse.
        const drawn = (Math.atan2(p.y - g.start.y, p.x - g.start.x) * 180) / Math.PI;
        const off = Math.abs(((drawn - g.from.angle + 90 + 3600) % 180) - 90);
        const snapped = this.guideMoved && !event.altKey;
        const dir = off <= 45 ? g.from.angle : (g.from.angle + 90) % 180;
        const wall = snapped ? (off <= 45 ? g.from : g.probe?.span(g.start, dir)) : undefined;
        g.a = wall ? wall.center : g.start;
        g.thickness = wall ? Math.min(80, Math.max(4, wall.thickness)) : g.own;
        if (snapped) this.refAngle = g.from.angle;
      } else if (g.start) g.a = g.start;
      this.guide.b = this.guide.remove ? this.snap(this.guide.a, p) : this.constrain(this.guide.a, p, event.altKey);
      if (g.probe && !event.altKey && this.guideMoved) this.snapGuide(g, g.a !== g.start);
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
      if (this.drag.divider && this.body()) {
        const f = this.body()!;
        const { index, spans } = this.drag.divider;
        const { along } = shaftSpans(f);
        const rad = (f.rotation * Math.PI) / 180;
        const axis = along ? { x: Math.cos(rad), y: Math.sin(rad) } : { x: -Math.sin(rad), y: Math.cos(rad) };
        const from = spans[index][0];
        const to = spans[index + 1][1];
        const mid = (from + to) / 2;
        const least = Math.min(5, (to - from) / 2);
        let at = Math.max(from + least, Math.min(to - least, (p.x - f.x) * axis.x + (p.y - f.y) * axis.y));
        // Die Trennlinie rastet in der Mitte der beiden Schächte ein
        at = !event.altKey && Math.abs(at - mid) <= Math.max(1.5, (to - from) * 0.06) ? mid : Math.round(at * 2) / 2;
        f.cells!.forEach((c, i) => (c.w = i === index ? at - from : i === index + 1 ? to - at : spans[i][1] - spans[i][0]));
        this.render();
        return;
      }
      const grabs = this.selected.kind === "edge" ? (this.drag.corner ?? (this.drag.edge ? [this.drag.edge] : [])) : [];
      if (grabs.length) {
        // Jede Wand wandert quer zu sich selbst. An einer Ecke bewegen sich so beide Wände, die Winkel bleiben erhalten.
        const moves = new Map<Point, Point>();
        const shift = (q: Point, from: Point, n: Point, delta: number) => {
          const at = moves.get(q) ?? { ...from };
          moves.set(q, { x: at.x + n.x * delta, y: at.y + n.y * delta });
        };
        for (const g of grabs) {
          let delta = Math.round(dx * g.nrm.x + dy * g.nrm.y);
          if (!event.altKey) {
            // In die Flucht anderer paralleler Wände einrasten
            let reach = 9;
            for (const base of g.own) {
              for (const line of g.lines) {
                const miss = line - (base + delta);
                if (Math.abs(miss) < reach) {
                  reach = Math.abs(miss);
                  delta += miss;
                }
              }
            }
          }
          if (g.clamp) delta = Math.max(g.clamp.min, Math.min(g.clamp.max, delta));
          for (const [q, from] of g.points) shift(q, from, g.nrm, delta);
          for (const { o, a, b } of g.openings) {
            o.a = { x: a.x + g.nrm.x * delta, y: a.y + g.nrm.y * delta };
            o.b = { x: b.x + g.nrm.x * delta, y: b.y + g.nrm.y * delta };
          }
        }
        for (const [q, at] of moves) {
          q.x = at.x;
          q.y = at.y;
        }
        this.render();
        return;
      }
      if (this.selected.kind === "title" || this.selected.kind === "note") {
        this.plan![this.selected.kind === "title" ? "titlePos" : "notePos"] = { x: Math.round(this.drag.origin.x + dx), y: Math.round(this.drag.origin.y + dy) };
        this.render();
        return;
      }
      if (this.selected.kind === "dimnote") {
        this.plan!.dimNote = { ...this.plan!.dimNote, x: Math.round(this.drag.origin.x + dx), y: Math.round(this.drag.origin.y + dy) };
        this.render();
        return;
      }
      if (this.selected.kind === "text") {
        const t = this.plan!.texts![this.selected.index];
        t.x = Math.round(this.drag.origin.x + dx);
        t.y = Math.round(this.drag.origin.y + dy);
        this.render();
        return;
      }
      const banner = this.plan!.banner;
      if (banner && this.selected.kind === "bannertext") {
        const t = banner.texts[this.selected.index];
        const H = banner.size * this.base.w;
        t.x = this.drag.origin.x + dx / H;
        t.y = this.drag.origin.y + dy / H;
        this.render();
        return;
      }
      if (banner && this.selected.kind === "banner") {
        let x = this.drag.origin.x + dx / this.base.w;
        let y = this.drag.origin.y + dy / this.base.h;
        const box = this.drag.bannerBox;
        if (box && !event.altKey) {
          // Am Seitenrand und in der Seitenmitte einrasten
          const mx = 0.022;
          const my = (mx * this.base.w) / this.base.h;
          const near = (v: number, lo: number, size: number, m: number, reach: number) => {
            let best = v;
            let dist = reach;
            for (const target of [m, 0.5 - size / 2, 1 - m - size]) {
              const d = Math.abs(v + lo - target);
              if (d < dist) {
                dist = d;
                best = target - lo;
              }
            }
            return best;
          };
          x = near(x, box.x, box.w, mx, 0.03);
          y = near(y, box.y, box.h, my, 0.045);
          // Ohne Alt bleibt der Banner ganz auf dem Blatt
          x = Math.max(-box.x, Math.min(1 - box.w - box.x, x));
          y = Math.max(-box.y, Math.min(1 - box.h - box.y, y));
        }
        banner.x = x;
        banner.y = y;
        this.render();
        return;
      }
      const snapping = this.ui.snap.checked && !event.altKey;
      const open = this.opening();
      if (open && this.drag.openingEnd) {
        // Der gezogene Rand wandert entlang der Wand, der andere bleibt stehen
        const end = this.drag.openingEnd;
        const fixed = open[end === "a" ? "b" : "a"];
        const from = this.drag.origin;
        const len = Math.hypot(from.x - fixed.x, from.y - fixed.y) || 1;
        const d = { x: (from.x - fixed.x) / len, y: (from.y - fixed.y) / len };
        const t = Math.max(40, Math.round((p.x - fixed.x) * d.x + (p.y - fixed.y) * d.y));
        open[end] = { x: fixed.x + d.x * t, y: fixed.y + d.y * t };
        open.width = t;
      } else if (open && this.drag.door) {
        this.moveOpening(open, p, this.drag.door);
      } else if (this.selected.kind === "wall" && this.drag.wallHandle) {
        const w = this.plan!.walls[this.selected.index];
        const h = this.drag.wallHandle;
        const len = Math.hypot(h.b.x - h.a.x, h.b.y - h.a.y) || 1;
        const d = { x: (h.b.x - h.a.x) / len, y: (h.b.y - h.a.y) / len };
        const n = { x: -d.y, y: d.x };
        if (h.key === "a" || h.key === "b") {
          // Ende ziehen ändert nur die Länge, die Mauer bleibt in ihrer Flucht
          const fixed = h.key === "a" ? h.b : h.a;
          const sign = h.key === "a" ? -1 : 1;
          const t = Math.max(10, Math.round(((p.x - fixed.x) * d.x + (p.y - fixed.y) * d.y) * sign));
          w[h.key] = { x: fixed.x + d.x * t * sign, y: fixed.y + d.y * t * sign };
          if (!event.altKey) this.snapWall(w, this.othersProbe(w), { lateral: false, a: h.key === "a" ? "extend" : "keep", b: h.key === "b" ? "extend" : "keep", far: 10 });
        } else {
          // Längsseite ziehen ändert die Dicke, die gegenüberliegende Kante bleibt stehen
          const sign = h.key === "l" ? -1 : 1;
          let s = ((p.x - h.a.x) * n.x + (p.y - h.a.y) * n.y) * sign;
          // Die gezogene Seite rastet auf Wandkanten in der Nähe ein, darüber hinaus zieht man einfach weiter
          if (!event.altKey) {
            const faces = this.wallFaces(this.othersProbe(w), h.a, h.b, 90);
            const near = faces.map((f) => f * sign).filter((f) => Math.abs(f - s) <= 6).sort((x, y) => Math.abs(x - s) - Math.abs(y - s))[0];
            if (near !== undefined) s = near;
          }
          const thickness = Math.min(80, Math.max(4, Math.round((s + h.thickness / 2) * 2) / 2));
          const shift = ((thickness - h.thickness) / 2) * sign;
          w.thickness = thickness;
          w.a = { x: h.a.x + n.x * shift, y: h.a.y + n.y * shift };
          w.b = { x: h.b.x + n.x * shift, y: h.b.y + n.y * shift };
          this.ui.wallThickness.value = String(thickness);
        }
      } else if (this.selected.kind === "wall" && this.drag.wallEnd) {
        const w = this.plan!.walls[this.selected.index];
        w.a = { x: this.drag.origin.x + dx, y: this.drag.origin.y + dy };
        w.b = { x: this.drag.wallEnd.x + dx, y: this.drag.wallEnd.y + dy };
        if (!event.altKey) this.snapWall(w, this.othersProbe(w), { lateral: true, a: "move", b: "move", far: 10 });
      } else if (this.selected.kind === "label") {
        const label = this.labelRoom(this.selected.index).label;
        label.x = Math.round(this.drag.origin.x + dx);
        label.y = Math.round(this.drag.origin.y + dy);
      } else if (this.selected.kind === "furniture") {
        const f = this.plan!.furniture[this.selected.index];
        const from = this.drag.from!;
        const handle = this.drag.handle;
        if (this.drag.group && handle) {
          const all = this.plan!.furniture;
          const rad = (from.rotation * Math.PI) / 180;
          const cos = Math.cos(rad);
          const sin = Math.sin(rad);
          if (handle.kind === "rotate") {
            // Alle Möbel drehen sich um die Mitte des Rahmens
            const angle = (q: Point) => (Math.atan2(q.y - from.y, q.x - from.x) * 180) / Math.PI;
            let deg = angle(p) - angle(this.drag.start);
            deg = snapping ? Math.round(deg / 15) * 15 : Math.round(deg);
            const c = Math.cos((deg * Math.PI) / 180);
            const s = Math.sin((deg * Math.PI) / 180);
            for (const g of this.drag.group) {
              const ox = g.x - from.x;
              const oy = g.y - from.y;
              all[g.index].x = from.x + ox * c - oy * s;
              all[g.index].y = from.y + ox * s + oy * c;
              all[g.index].rotation = (((g.rotation! + deg) % 360) + 360) % 360;
            }
            this.multiRot = from.rotation + deg;
          } else {
            // Die gegenüberliegende Seite des Rahmens bleibt stehen. Ecken skalieren gleichmäßig.
            const ax = from.x + ((-handle.sx * from.w) / 2) * cos - ((-handle.sy * from.h) / 2) * sin;
            const ay = from.y + ((-handle.sx * from.w) / 2) * sin + ((-handle.sy * from.h) / 2) * cos;
            const lx = (p.x - ax) * cos + (p.y - ay) * sin;
            const ly = -(p.x - ax) * sin + (p.y - ay) * cos;
            let kx = handle.sx ? Math.max(0.1, (handle.sx * lx) / from.w) : 1;
            let ky = handle.sy ? Math.max(0.1, (handle.sy * ly) / from.h) : 1;
            if (handle.sx && handle.sy) kx = ky = Math.max(kx, ky);
            for (const g of this.drag.group) {
              const f = all[g.index];
              const gx = (g.x - ax) * cos + (g.y - ay) * sin;
              const gy = -(g.x - ax) * sin + (g.y - ay) * cos;
              f.x = ax + gx * kx * cos - gy * ky * sin;
              f.y = ay + gx * kx * sin + gy * ky * cos;
              // Liegt das Möbel quer zum Rahmen, tauschen Breite und Tiefe die Faktoren
              const turn = ((((g.rotation! - from.rotation) % 180) + 180) % 180);
              const across = Math.abs(turn - 90) < 1;
              const along = turn < 1 || turn > 179;
              const even = Math.sqrt(kx * ky);
              f.w = Math.max(10, Math.round(g.w! * (along ? kx : across ? ky : even)));
              f.h = Math.max(10, Math.round(g.h! * (along ? ky : across ? kx : even)));
            }
          }
        } else if (this.drag.group) {
          for (const g of this.drag.group) {
            this.plan!.furniture[g.index].x = Math.round(g.x + dx);
            this.plan!.furniture[g.index].y = Math.round(g.y + dy);
          }
        } else if (!handle) {
          f.x = Math.round(from.x + dx);
          f.y = Math.round(from.y + dy);
          if (snapping) this.snapToWalls(f, this.drag.edges!);
        } else if (handle.kind === "entry") {
          // Antritt der gewendelten Treppe: Abstand der Vorderkante vom Pfosten
          const rad = (from.rotation * Math.PI) / 180;
          const lx = (p.x - from.x) * Math.cos(rad) + (p.y - from.y) * Math.sin(rad);
          const side = from.type === "stairs_winder_left" ? -1 : 1;
          const raw = Math.max(0, Math.min(300, side * lx - from.w / 2));
          f.entry = raw < 8 ? 0 : Math.round(raw);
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
    if (this.bodyDraw && this.plan) {
      const draw = this.bodyDraw;
      this.bodyDraw = undefined;
      const f = this.plan.furniture[draw.index];
      if (f.w < 8 || f.h < 8) {
        // Nur geklickt: übliches Maß eines Schachts, mittig auf dem Klick
        f.w = 25;
        f.h = 25;
        f.x = draw.start.x;
        f.y = draw.start.y;
      }
      if (!draw.free) this.snapToWalls(f, snapEdges(this.plan));
      f.x = Math.round(f.x * 2) / 2;
      f.y = Math.round(f.y * 2) / 2;
      this.setTool("select");
      this.selected = { kind: "furniture", index: draw.index };
      this.note("Baukörper angelegt. Form und Aussparung stellst du links ein.");
    }
    this.others = undefined;
    this.pinDrag = undefined;
    this.pan = undefined;
    this.drag = undefined;
    const guide = this.guide;
    this.guide = undefined;
    // Ein Klick ohne Ziehen auf eine Wand übernimmt deren Dicke
    if (guide && !guide.remove && !guide.split && !this.guideMoved && this.plan) this.adoptWall(guide.a);
    this.guideMoved = false;
    if (guide && this.plan && Math.hypot(guide.b.x - guide.a.x, guide.b.y - guide.a.y) > 15) {
      if (guide.split) {
        this.splitRoom(guide.a, guide.b);
      } else if (guide.remove) {
        if (liesOnWall(this.plan, guide.a, guide.b)) {
          this.remember();
          this.plan.passages.push({ a: guide.a, b: guide.b });
          this.ui.hint.textContent = HINTS["wall-remove"];
        } else {
          this.note("An dieser Stelle liegt keine Wand. Ziehe die Linie direkt auf dem Wandstück.");
        }
      } else {
        this.remember();
        const [a, b] = this.joinWalls(guide.a, guide.b);
        const thickness = guide.thickness ?? this.thickness();
        if (thickness !== this.thickness()) this.ui.wallThickness.value = String(thickness);
        this.plan.walls.push({ a, b, thickness });
        this.selected = { kind: "wall", index: this.plan.walls.length - 1 };
      }
    }
    this.render();
  }

  /**
   * Setzt eine Tür an die Wandstelle, die dem Zeiger am nächsten liegt. Die Tür richtet sich nach
   * der Wand aus und schlägt in den Raum auf, auf dessen Seite der Zeiger steht. Die alte Öffnung
   * schließt sich von selbst, weil Wände überall dort stehen, wo keine Öffnung liegt.
   */
  private moveOpening(
    door: FloorPlan["doors"][number] | FloorPlan["windows"][number],
    p: Point,
    info: { length: number; grab: Point; probe: ReturnType<typeof wallProbe> },
  ) {
    const plan = this.plan!;
    let spot: Point | undefined;
    for (let r = 0; r <= 90 && !spot; r += 3) {
      for (let i = 0; i < (r ? 16 : 1) && !spot; i++) {
        const a = (i * Math.PI) / 8;
        const q = { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r };
        if (info.probe.isWall(q)) spot = q;
      }
    }
    const wall = spot && info.probe.measure(spot);
    if (!wall) return;
    const rad = (wall.angle * Math.PI) / 180;
    let d = { x: Math.cos(rad), y: Math.sin(rad) };
    // Bisherige Richtung von a nach b möglichst beibehalten, damit der Anschlag nicht springt
    if (d.x * (door.b.x - door.a.x) + d.y * (door.b.y - door.a.y) < 0) d = { x: -d.x, y: -d.y };
    // Entlang der Wand auf den Zeiger schieben
    const t = (p.x - info.grab.x - wall.center.x) * d.x + (p.y - info.grab.y - wall.center.y) * d.y;
    const c = { x: wall.center.x + d.x * t, y: wall.center.y + d.y * t };
    const half = info.length / 2;
    const end = (sign: number) => ({ x: c.x + d.x * half * sign, y: c.y + d.y * half * sign });
    // Nur dort absetzen, wo die Wand für die ganze Tür reicht
    if (![-0.9, 0, 0.9].every((k) => info.probe.isWall({ x: c.x + d.x * half * k, y: c.y + d.y * half * k }))) return;
    door.a = end(-1);
    door.b = end(1);
    const nrm = { x: -d.y, y: d.x };
    const side = (p.x - c.x) * nrm.x + (p.y - c.y) * nrm.y >= 0 ? 1 : -1;
    const roomAt = (s: number) => {
      const q = { x: c.x + nrm.x * s * (wall.thickness / 2 + 12), y: c.y + nrm.y * s * (wall.thickness / 2 + 12) };
      return plan.rooms.find((r) => r.polygon.length >= 3 && inPolygon(q, r.polygon));
    };
    const room = roomAt(side) ?? roomAt(-side);
    if (room && "swingInto" in door) {
      door.swingInto = room.id;
      door.reverse = false;
    }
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
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      (document.activeElement as HTMLElement | null)?.blur?.();
      document.getElementById("save")?.click();
      return;
    }
    if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
    const plain = !event.ctrlKey && !event.metaKey && !event.altKey;
    const tool = plain ? ({ a: "select", m: "wall-add", e: "wall-remove", s: "body-add", g: "room-split", d: "door-add", f: "window-add" } as Record<string, Tool>)[event.key.toLowerCase()] : undefined;
    if (tool) {
      this.setTool(tool);
      return;
    }
    if (plain && event.key.toLowerCase() === "t") {
      event.preventDefault();
      this.addText();
      return;
    }
    if (plain && event.key.toLowerCase() === "b") {
      document.getElementById("library-toggle")?.click();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
      event.preventDefault();
      this.undo();
    } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d") {
      event.preventDefault();
      this.duplicate();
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

  /** Legt ein Möbel an. at = Stelle im Fenster (aus der Bibliothek gezogen), sonst mitten im passenden Raum. */
  /** Setzt ein neues Fenster oder eine neue Tür in die Wand an der Stelle. Passt die übliche Breite nicht, wird sie schmaler. */
  addOpening(kind: "door" | "window", at: Point | { clientX: number; clientY: number }): boolean {
    const plan = this.plan;
    const p = "clientX" in at ? this.point(at as MouseEvent) : at;
    if (!plan || !p) return false;
    const probe = wallProbe(plan);
    for (const length of kind === "window" ? [126, 101, 76, 51] : [88.5, 76, 63.5]) {
      const start = { x: p.x, y: p.y };
      const base = { a: start, b: { x: p.x + 1, y: p.y }, width: length };
      const item = kind === "window" ? base : { ...base, symbol: "arc" as const, hinge: "a" as const, swingInto: "", entrance: false, reverse: false };
      this.moveOpening(item, p, { length, grab: { x: 0, y: 0 }, probe });
      if (item.a === start) continue;
      this.remember();
      if (kind === "window") plan.windows.push(item);
      else plan.doors.push(item as FloorPlan["doors"][number]);
      this.setTool("select");
      this.multi = [];
      this.selected = { kind, index: (kind === "window" ? plan.windows : plan.doors).length - 1 };
      this.render();
      return true;
    }
    this.note(`Hier passt ${kind === "window" ? "kein Fenster" : "keine Tür"} hin. Bitte auf ein freies Wandstück setzen.`);
    return false;
  }

  /** Hinweis für Bibliothekseinträge, die nur per Ziehen gesetzt werden */
  say(text: string) {
    this.note(text);
  }

  addFurniture(type: FurnitureType, at?: { clientX: number; clientY: number }) {
    if (!this.plan) return;
    const [, w, h] = CATALOG[type];
    const drop = at && this.point(at as MouseEvent);
    if (drop) {
      this.remember();
      this.plan.furniture.push({ type, x: Math.round(drop.x), y: Math.round(drop.y), w, h, rotation: 0, entry: 0, down: false });
      this.selected = { kind: "furniture", index: this.plan.furniture.length - 1 };
      this.multi = [];
      this.setTool("select");
      return;
    }
    const rooms = this.plan.rooms.filter((r) => r.polygon.length >= 3);
    const wanted = type.startsWith("balcony") || type === "flower_box" ? "balcony" : undefined;
    const room = rooms.find((r) => r.type === wanted) ?? rooms.find((r) => r.type === "living") ?? rooms[0];
    const c = centroid(room.polygon);
    this.remember();
    this.plan.furniture.push({ type, x: Math.round(c.x), y: Math.round(c.y), w, h, rotation: 0, entry: 0, down: false });
    this.selected = { kind: "furniture", index: this.plan.furniture.length - 1 };
    this.multi = [];
    this.setTool("select");
  }

  /** Fügt einen freien Text ein, an der Stelle oder mitten im sichtbaren Ausschnitt, und springt ins Textfeld */
  private addText(at?: Point) {
    if (!this.plan) return;
    this.setTool("select");
    const view = { x: this.base.x + this.zoom.x, y: this.base.y + this.zoom.y, w: this.extent().w / this.zoom.k, h: this.extent().h / this.zoom.k };
    this.remember();
    this.plan.texts = [
      ...(this.plan.texts ?? []),
      { text: "Text", x: Math.round(at?.x ?? view.x + view.w / 2), y: Math.round(at?.y ?? view.y + view.h / 2), size: Math.round(this.unit() * 1.75), color: "#3a3a3a" },
    ];
    this.multi = [];
    this.selected = { kind: "text", index: this.plan.texts.length - 1 };
    this.render();
    const input = document.getElementById("t-text") as HTMLInputElement;
    setTimeout(() => {
      input.focus();
      input.select();
    }, 50);
  }

  /** Setzt die Aktionsleiste unter die Auswahl. Beim Ziehen ist sie ausgeblendet. */
  private placeBar() {
    const bar = document.getElementById("selbar");
    const svg = this.container.querySelector("svg");
    const wrap = this.container.parentElement;
    if (!bar || !svg || !wrap) return;
    const sel = this.selected;
    const plan = this.plan;
    let at: Point | undefined;
    let reach = 0;
    if (sel && plan && this.tool === "select" && !this.drag?.moved) {
      if (sel.kind === "furniture") {
        const items = (this.multi.length > 1 ? this.multi : [sel.index]).map((i) => plan.furniture[i]).filter(Boolean);
        if (items.length) {
          at = { x: items.reduce((sum, f) => sum + f.x, 0) / items.length, y: items.reduce((sum, f) => sum + f.y, 0) / items.length };
          reach = Math.max(...items.map((f) => Math.hypot(f.x - at!.x, f.y - at!.y) + Math.hypot(f.w, f.h) / 2));
        }
      } else if (sel.kind === "door" || sel.kind === "window" || sel.kind === "wall") {
        const o = sel.kind === "door" ? plan.doors[sel.index] : sel.kind === "window" ? plan.windows[sel.index] : plan.walls[sel.index];
        if (o) {
          at = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
          reach = sel.kind === "wall" ? Math.abs(o.b.y - o.a.y) / 2 + 20 : Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
        }
      } else if (sel.kind === "text") {
        const t = plan.texts?.[sel.index];
        if (t) {
          at = { x: t.x, y: t.y };
          reach = t.size;
        }
      }
    }
    const matrix = svg.getScreenCTM();
    const usable = [...bar.querySelectorAll<HTMLButtonElement>("button")].some((b) => !b.disabled);
    if (!at || !matrix || !usable) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    const box = wrap.getBoundingClientRect();
    const p = new DOMPoint(at.x, at.y).matrixTransform(matrix);
    const r = reach * matrix.a;
    const w = bar.offsetWidth;
    const h = bar.offsetHeight;
    let top = p.y - box.top + r + 14;
    if (top + h > box.height - 4) top = p.y - box.top - r - h - 14;
    bar.style.left = `${Math.max(4, Math.min(box.width - w - 4, p.x - box.left - w / 2))}px`;
    bar.style.top = `${Math.max(4, Math.min(box.height - h - 4, top))}px`;
  }

  /** Legt eine Kopie der gewählten Möbel oder des Textes leicht versetzt daneben */
  private duplicate() {
    const sel = this.selected;
    if (!sel || !this.plan) return;
    if (sel.kind === "text" && this.plan.texts?.[sel.index]) {
      this.remember();
      const t = this.plan.texts[sel.index];
      this.plan.texts.push({ ...structuredClone(t), x: t.x + 30, y: t.y + 30 });
      this.selected = { kind: "text", index: this.plan.texts.length - 1 };
    } else if (sel.kind === "furniture") {
      const picked = this.multi.length > 1 ? [...this.multi] : [sel.index];
      this.remember();
      const start = this.plan.furniture.length;
      // Kopien einer Gruppe bilden eine eigene Gruppe
      const group = picked.length > 1 ? Math.max(0, ...this.plan.furniture.map((f) => f.group ?? 0)) + 1 : undefined;
      for (const i of picked) {
        const f = this.plan.furniture[i];
        const copy = { ...structuredClone(f), x: f.x + 30, y: f.y + 30 };
        if (group !== undefined && f.group !== undefined) copy.group = group;
        else delete copy.group;
        this.plan.furniture.push(copy);
      }
      this.selected = { kind: "furniture", index: start };
      this.multi = picked.length > 1 ? picked.map((_, k) => start + k) : [];
    } else return;
    this.render();
  }

  private rotate() {
    if (this.selected?.kind !== "furniture" || !this.plan) return;
    this.remember();
    if (this.multi.length > 1) {
      // Gemeinsam um den Mittelpunkt der Auswahl drehen
      const items = this.multi.map((i) => this.plan!.furniture[i]);
      const cx = items.reduce((sum, o) => sum + o.x, 0) / items.length;
      const cy = items.reduce((sum, o) => sum + o.y, 0) / items.length;
      for (const o of items) {
        const dx = o.x - cx;
        const dy = o.y - cy;
        o.x = Math.round(cx - dy);
        o.y = Math.round(cy + dx);
        o.rotation = (o.rotation + 90) % 360;
      }
      this.multiRot += 90;
      this.render();
      return;
    }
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
    if (!sel || !this.plan || sel.kind === "label" || sel.kind === "edge") return;
    this.remember();
    if (sel.kind === "title" || sel.kind === "note" || sel.kind === "dimnote") {
      // Blatttexte werden nicht gelöscht, sondern an ihren Platz zurückgesetzt
      if (sel.kind === "title") delete this.plan.titlePos;
      else if (sel.kind === "note") delete this.plan.notePos;
      else if (this.plan.dimNote) this.plan.dimNote = { text: this.plan.dimNote.text };
      this.render();
      return;
    }
    if (sel.kind === "text") this.plan.texts?.splice(sel.index, 1);
    else if (sel.kind === "banner") delete this.plan.banner;
    else if (sel.kind === "bannertext") this.plan.banner?.texts.splice(sel.index, 1);
    else if (sel.kind === "furniture" && this.multi.length > 1) {
      for (const i of [...this.multi].sort((a, b) => b - a)) this.plan.furniture.splice(i, 1);
    } else if (sel.kind === "furniture") this.plan.furniture.splice(sel.index, 1);
    else if (sel.kind === "door") this.plan.doors.splice(sel.index, 1);
    else if (sel.kind === "window") this.plan.windows.splice(sel.index, 1);
    else this.plan.walls.splice(sel.index, 1);
    this.selected = undefined;
    this.multi = [];
    this.render();
  }
}
