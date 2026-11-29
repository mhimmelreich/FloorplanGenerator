import type { Door, FloorKind, FloorPlan, Point, Room, RoomType } from "./schema.ts";
import { DIM_NOTE } from "./schema.ts";
import { drawFurniture, FURNITURE_DEFS, WALL_COLOR } from "./furniture.ts";

export interface RenderOptions {
  /** Hält die Seite fest (linke obere Ecke und Breite in cm), statt sie an den Plan anzupassen. Im Editor während eines Zugs an einer Wand. */
  page?: { x: number; y: number; w: number };
  /** Wandstärke der Außenwände in cm. Innenwände ergeben sich aus den Raumabständen. */
  wallThickness?: number;
  /** Hinweistext unten rechts. Leerer Text blendet ihn aus. */
  note?: string;
  /** Farbe des Eingangspfeils. */
  accent?: string;
  /** Pixelbreite des erzeugten Bildes (Seitenverhältnis DIN A4 quer). */
  widthPx?: number;
  /** Im Editor ausgewähltes Element, wird hervorgehoben. */
  selected?: Selection;
  /** Hilfslinie des Editors beim Ziehen einer Mauer. */
  guide?: { a: Point; b: Point; remove: boolean; thickness?: number; split?: boolean };
  /** Griffe der ausgewählten Mauer (Enden und Längsseiten) oder der Trennlinien eines Baukörpers */
  wallHandles?: (Point & { deg?: number })[];
  /** Fläche der ausgewählten erkannten Wand */
  wallMark?: Point[];
  /** Umriss des angeklickten Schachts in einem Baukörper */
  cellMark?: Point[];
  /** Mehrere gemeinsam ausgewählte Möbel (Indizes). Ab zwei werden nur Rahmen gezeigt, keine Griffe. */
  selectedGroup?: number[];
  /** Rahmen der Mehrfachauswahl, an dem die Griffe sitzen */
  groupFrame?: Box;
  /** Geladene Schriften der Bibliothek: Kennung → Daten-URL */
  fonts?: Record<string, string>;
  /** Schriften in die Grafik einbetten (für den Download) */
  embedFonts?: boolean;
  /** Bemaßung einblenden: Maßketten oben und links, Fläche unter dem Raumnamen. */
  dimensions?: boolean;
  /** Vergrößerung im Editor: Griffe bleiben auf dem Bildschirm gleich groß. */
  zoom?: number;
}

/** Griffe eines ausgewählten Möbels: acht zum Skalieren, einer zum Drehen. `u` ist 1 % der Seitenbreite. */
export interface Handle {
  kind: "scale" | "rotate" | "entry";
  sx: number;
  sy: number;
  x: number;
  y: number;
}

export function furnitureHandles(
  f: { x: number; y: number; w: number; h: number; rotation: number; type?: string; entry?: number },
  u: number,
): Handle[] {
  const rad = (f.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const at = (lx: number, ly: number) => ({ x: f.x + lx * cos - ly * sin, y: f.y + lx * sin + ly * cos });
  const list: Handle[] = [];
  for (const sy of [-1, 0, 1]) {
    for (const sx of [-1, 0, 1]) {
      if (sx || sy) list.push({ kind: "scale", sx, sy, ...at((sx * f.w) / 2, (sy * f.h) / 2) });
    }
  }
  if (f.type?.startsWith("stairs_winder")) {
    // Griff auf der Vorderkante der Antrittsstufe
    const side = f.type === "stairs_winder_left" ? -1 : 1;
    const base = Math.max(-f.h / 2 + 40, f.h / 2 - f.w);
    list.push({ kind: "entry", sx: side, sy: 0, ...at(side * (f.w / 2 + Math.max(0, f.entry ?? 0)), (base + f.h / 2) / 2 + Math.min(f.w, f.h / 2 - base) * 0.28) });
  }
  list.push({ kind: "rotate", sx: 0, sy: -1, ...at(0, -f.h / 2 - u * 2.2) });
  return list;
}

type Box = { x: number; y: number; w: number; h: number; rotation: number };

/** Gemeinsamer Rahmen mehrerer Möbel, ausgerichtet am Winkel `rotation` */
export function groupFrame(items: Box[], rotation: number): Box {
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const f of items) {
    const r = (f.rotation * Math.PI) / 180;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const px = f.x + (sx * f.w * Math.cos(r)) / 2 - (sy * f.h * Math.sin(r)) / 2;
      const py = f.y + (sx * f.w * Math.sin(r)) / 2 + (sy * f.h * Math.cos(r)) / 2;
      const lx = px * cos + py * sin;
      const ly = -px * sin + py * cos;
      x0 = Math.min(x0, lx); x1 = Math.max(x1, lx); y0 = Math.min(y0, ly); y1 = Math.max(y1, ly);
    }
  }
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  return { x: cx * cos - cy * sin, y: cx * sin + cy * cos, w: x1 - x0, h: y1 - y0, rotation };
}

export interface Selection {
  kind: "furniture" | "wall" | "label" | "door" | "window" | "banner" | "bannertext" | "text" | "edge" | "dimnote" | "title" | "note";
  index: number;
}

const n = (v: number) => Math.round(v * 100) / 100;
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Schriftstil eines Textes als SVG-Attribute */
function styleAttrs(style: { bold?: boolean; underline?: boolean; outline?: boolean } | undefined, size: number): string {
  return (
    ` font-weight="${style?.bold ? 700 : 500}"` +
    (style?.underline ? ` text-decoration="underline"` : "") +
    (style?.outline === false
      ? ""
      : ` paint-order="stroke" stroke="#ffffff" stroke-opacity="0.55" stroke-width="${n(size * 0.22)}" stroke-linejoin="round"`)
  );
}

// ---------- Geometrie ----------

export function inPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

export function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function distToPolygon(p: Point, poly: Point[]): number {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    d = Math.min(d, distToSegment(p, poly[i], poly[(i + 1) % poly.length]));
  }
  return d;
}

/**
 * Teilt einen Raum entlang der Geraden durch a und b. Geschnitten wird an den beiden Raumkanten, die
 * der Mitte der gezogenen Linie am nächsten liegen. Liefert die zwei Teilflächen oder nichts, wenn
 * die Linie den Raum nicht sauber durchquert.
 */
export function splitPolygon(poly: Point[], a: Point, b: Point): [Point[], Point[]] | undefined {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1 || poly.length < 3) return undefined;
  const d = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  let before: { t: number; i: number; p: Point } | undefined;
  let after: { t: number; i: number; p: Point } | undefined;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    const e = { x: q.x - p.x, y: q.y - p.y };
    const det = d.x * e.y - d.y * e.x;
    if (Math.abs(det) < 1e-9) continue;
    const t = ((p.x - m.x) * e.y - (p.y - m.y) * e.x) / det;
    const s = ((p.x - m.x) * d.y - (p.y - m.y) * d.x) / det;
    if (s < 0 || s >= 1) continue;
    const hit = { t, i, p: { x: Math.round((m.x + d.x * t) * 10) / 10, y: Math.round((m.y + d.y * t) * 10) / 10 } };
    if (t < 0 && (!before || t > before.t)) before = hit;
    if (t >= 0 && (!after || t < after.t)) after = hit;
  }
  if (!before || !after || before.i === after.i) return undefined;
  const walk = (from: typeof before, to: typeof before) => {
    const out: Point[] = [from.p];
    for (let i = (from.i + 1) % poly.length; ; i = (i + 1) % poly.length) {
      out.push(poly[i]);
      if (i === to.i) break;
    }
    out.push(to.p);
    return out.filter((p, k) => {
      const prev = out[(k + out.length - 1) % out.length];
      return Math.hypot(p.x - prev.x, p.y - prev.y) > 0.5;
    });
  };
  const one = walk(before, after);
  const two = walk(after, before);
  if (one.length < 3 || two.length < 3) return undefined;
  return [one, two];
}

/** Fläche eines Polygons in cm² */
export function polygonArea(poly: Point[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    sum += p.x * q.y - q.x * p.y;
  }
  return Math.abs(sum) / 2;
}

export function centroid(poly: Point[]): Point {
  const s = poly.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
  return { x: s.x / poly.length, y: s.y / poly.length };
}

const pathOf = (poly: Point[]) =>
  "M" + poly.map((p) => `${n(p.x)} ${n(p.y)}`).join("L") + "Z";

/** Eine Wandöffnung, eingepasst in die tatsächlich vorhandene Wand. */
interface Opening {
  /** Mittelpunkt auf der Wandachse */
  c: Point;
  /** Einheitsvektor entlang der Wand (von a nach b) */
  d: Point;
  /** Einheitsvektor quer zur Wand */
  nrm: Point;
  length: number;
  thickness: number;
}

class Geometry {
  readonly indoor: Room[];
  constructor(
    readonly plan: FloorPlan,
    readonly t: number,
  ) {
    this.indoor = plan.rooms.filter((r) => r.type !== "balcony" && r.polygon.length >= 3);
  }

  roomAt(p: Point, rooms: Room[] = this.plan.rooms): Room | undefined {
    return rooms.find((r) => r.polygon.length >= 3 && inPolygon(p, r.polygon));
  }

  /** Wand ist alles, was höchstens `t` von einem Innenraum entfernt und in keinem Innenraum liegt. */
  isWall(p: Point): boolean {
    if (this.plan.walls.some((w) => distToSegment(p, w.a, w.b) <= w.thickness / 2)) return true;
    if (this.roomAt(p, this.indoor)) return false;
    if (this.indoor.some((r) => distToPolygon(p, r.polygon) <= this.t)) return true;
    // Außenecken sind eckig wie in der Zeichnung, nicht rund: Der Punkt liegt nahe der Ecke und
    // höchstens eine Wandstärke neben beiden anliegenden Wandlinien.
    const line = (a: Point, b: Point) => {
      const l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / l;
    };
    return this.indoor.some((r) =>
      r.polygon.some((v, i) => {
        if (Math.hypot(p.x - v.x, p.y - v.y) > this.t * 1.45) return false;
        const prev = r.polygon[(i + r.polygon.length - 1) % r.polygon.length];
        const next = r.polygon[(i + 1) % r.polygon.length];
        return line(prev, v) <= this.t && line(v, next) <= this.t;
      }),
    );
  }

  /**
   * Passt eine vom Modell ungefähr angegebene Öffnung in die Wand ein:
   * richtet sie an den Achsen aus und bestimmt Wandmitte und Wandstärke.
   */
  fitOpening(a: Point, b: Point): Opening | undefined {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (length < 20) return undefined;
    // Fast achsparallele Öffnungen exakt ausrichten.
    if (Math.abs(dx) > Math.abs(dy) * 5) dy = 0;
    else if (Math.abs(dy) > Math.abs(dx) * 5) dx = 0;
    const l = Math.hypot(dx, dy);
    const d = { x: dx / l, y: dy / l };
    const nrm = { x: -d.y, y: d.x };
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const at = (s: number, u = 0) => ({
      x: m.x + nrm.x * s + d.x * u,
      y: m.y + nrm.y * s + d.y * u,
    });
    // Quer zur Wand abtasten, an drei Stellen entlang der Öffnung.
    const reach = this.t * 2 + 20;
    const wallAt = (s: number) =>
      [-0.3, 0, 0.3].filter((u) => this.isWall(at(s, u * length))).length >= 2;
    let start: number | undefined;
    for (let off = 0; off <= reach && start === undefined; off++) {
      if (wallAt(off)) start = off;
      else if (wallAt(-off)) start = -off;
    }
    if (start === undefined) return undefined;
    let lo = start;
    let hi = start;
    while (lo - 1 >= -reach * 2 && wallAt(lo - 1)) lo--;
    while (hi + 1 <= reach * 2 && wallAt(hi + 1)) hi++;
    const mid = (lo + hi) / 2;
    return { c: at(mid), d, nrm, length, thickness: hi - lo + 1 };
  }
}

function openingRect(o: Opening, grow = 0): string {
  const hl = o.length / 2;
  const ht = o.thickness / 2 + grow;
  const pts = [
    [-hl, -ht],
    [hl, -ht],
    [hl, ht],
    [-hl, ht],
  ].map(([u, s]) => ({ x: o.c.x + o.d.x * u + o.nrm.x * s, y: o.c.y + o.d.y * u + o.nrm.y * s }));
  return pathOf(pts);
}

// ---------- Bodenbeläge ----------

/** Belag, der für eine Raumart gilt, solange im Raum nichts gewählt ist */
const DEFAULT_FLOOR: Partial<Record<RoomType, FloorKind>> = { kitchen: "tiles", bath: "tiles_diagonal", wc: "tiles_diagonal", balcony: "slabs" };
const PLAIN = "#e9e4db";
const STONE_FLOORS = new Set<FloorKind>(["tiles", "tiles_diagonal", "slabs"]);

export const floorKind = (room: Room): FloorKind => room.floor?.kind ?? DEFAULT_FLOOR[room.type] ?? "plain";
/** Füllung eines Raumbodens als SVG-Attribute */
function floorFill(room: Room | undefined): string {
  const kind = room ? floorKind(room) : "plain";
  const opacity = Math.max(0.05, Math.min(1, room?.floor?.opacity ?? 1));
  return `fill="${kind === "plain" ? PLAIN : `url(#fp-fl-${kind})`}"${opacity < 1 ? ` fill-opacity="${n(opacity)}"` : ""}`;
}

const FLOOR_DEFS = `
<pattern id="fp-fl-tiles_diagonal" width="56" height="56" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
  <rect width="56" height="56" fill="#f1f0ed"/>
  <path d="M0 0H56M0 0V56" stroke="#bdbab4" stroke-width="1.4" fill="none"/>
</pattern>
<pattern id="fp-fl-tiles" width="60" height="60" patternUnits="userSpaceOnUse">
  <rect width="60" height="60" fill="#e2e1dd"/>
  <path d="M0 0H60M0 0V60" stroke="#b9b6b0" stroke-width="1.4" fill="none"/>
</pattern>
<pattern id="fp-fl-slabs" width="90" height="90" patternUnits="userSpaceOnUse">
  <rect width="90" height="90" fill="#b8b9ba"/>
  <path d="M0 0H90M0 0V90" stroke="#9c9d9e" stroke-width="1.4" fill="none"/>
</pattern>
<pattern id="fp-fl-carpet" width="6" height="6" patternUnits="userSpaceOnUse">
  <rect width="6" height="6" fill="#d8d3ca"/>
  <path d="M1 1h1M4 4h1" stroke="#c6c0b5" stroke-width="1" fill="none"/>
</pattern>
<pattern id="fp-fl-strip" width="120" height="21" patternUnits="userSpaceOnUse"><rect width="120" height="21" fill="#e3cba6"/><path d="M0 0H120M0 7H120M0 14H120M0 0V7M40 7V14M80 14V21" stroke="#b6976b" stroke-width="0.9" fill="none"/></pattern>
<pattern id="fp-fl-planks" width="220" height="36" patternUnits="userSpaceOnUse"><rect width="220" height="36" fill="#e3cba6"/><path d="M0 0H220M0 18H220M0 0V18M110 18V36" stroke="#b6976b" stroke-width="0.9" fill="none"/></pattern>
<pattern id="fp-fl-herringbone" width="60" height="24" patternUnits="userSpaceOnUse"><rect width="60" height="24" fill="#e3cba6"/><path d="M0 0V24M30 0V24M0 -36L30 -6M30 -6L60 -36M0 -24L30 6M30 6L60 -24M0 -12L30 18M30 18L60 -12M0 0L30 30M30 30L60 0M0 12L30 42M30 42L60 12M0 24L30 54M30 54L60 24" stroke="#b6976b" stroke-width="0.9" fill="none"/></pattern>
<pattern id="fp-fl-cube" width="60" height="60" patternUnits="userSpaceOnUse"><rect width="60" height="60" fill="#e3cba6"/><path d="M0 0H60M0 0V60M30 0V60M0 30H60M0 6H30M30 36H60M0 12H30M30 42H60M0 18H30M30 48H60M0 24H30M30 54H60M36 0V30M6 30V60M42 0V30M12 30V60M48 0V30M18 30V60M54 0V30M24 30V60" stroke="#b6976b" stroke-width="0.9" fill="none"/></pattern>
<filter id="fp-grain" x="0" y="0" width="100%" height="100%">
  <feTurbulence type="fractalNoise" baseFrequency="0.012 0.02" numOctaves="4" seed="7"/>
  <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  1.6 0 0 0 -0.55"/>
</filter>
<filter id="fp-shadow" x="-5%" y="-5%" width="112%" height="112%">
  <feDropShadow dx="5" dy="6" stdDeviation="5" flood-color="#000" flood-opacity="0.3"/>
</filter>
<filter id="fp-shadow-sm" x="-20%" y="-20%" width="150%" height="150%">
  <feDropShadow dx="1.5" dy="2" stdDeviation="2" flood-color="#000" flood-opacity="0.28"/>
</filter>`;

// ---------- Rendering ----------

/** Wandabfragen für den Editor */
export function wallProbe(plan: FloorPlan, wallThickness = 30) {
  const geo = new Geometry(plan, wallThickness);
  const isWall = (p: Point) => geo.isWall(p);
  return {
    isWall,
    /** Dicke und Mitte einer Wand, die an der Stelle `p` in Richtung `angle` verläuft. */
    span(p: Point, angle: number): { thickness: number; center: Point } | undefined {
      if (!isWall(p)) return undefined;
      const rad = ((angle + 90) * Math.PI) / 180;
      const d = { x: Math.cos(rad), y: Math.sin(rad) };
      let lo = 0;
      let hi = 0;
      while (lo > -150 && isWall({ x: p.x + d.x * (lo - 0.5), y: p.y + d.y * (lo - 0.5) })) lo -= 0.5;
      while (hi < 150 && isWall({ x: p.x + d.x * (hi + 0.5), y: p.y + d.y * (hi + 0.5) })) hi += 0.5;
      if (hi - lo >= 100) return undefined;
      const mid = (lo + hi) / 2;
      return { thickness: Math.round((hi - lo + 0.5) * 2) / 2, center: { x: p.x + d.x * mid, y: p.y + d.y * mid } };
    },
    /**
     * Misst an der angeklickten Stelle Dicke und Richtung der Wand: Die Dicke ist die kürzeste
     * Strecke quer durch die Wand, die Wand verläuft senkrecht dazu.
     */
    measure(p: Point): { thickness: number; angle: number; center: Point } | undefined {
      if (!isWall(p)) return undefined;
      const extent = (deg: number) => {
        const rad = (deg * Math.PI) / 180;
        const d = { x: Math.cos(rad), y: Math.sin(rad) };
        let lo = 0;
        let hi = 0;
        while (lo > -150 && isWall({ x: p.x + d.x * (lo - 0.5), y: p.y + d.y * (lo - 0.5) })) lo -= 0.5;
        while (hi < 150 && isWall({ x: p.x + d.x * (hi + 0.5), y: p.y + d.y * (hi + 0.5) })) hi += 0.5;
        return hi - lo;
      };
      let best = Infinity;
      const all: number[] = [];
      for (let deg = 0; deg < 180; deg += 3) {
        all.push(extent(deg));
        best = Math.min(best, all[all.length - 1]);
      }
      if (best >= 140) return undefined;
      // Mitte des flachen Minimums bestimmen (Kreismittel über den doppelten Winkel)
      let sx = 0;
      let sy = 0;
      all.forEach((e, i) => {
        if (e <= best * 1.02 + 0.5) {
          sx += Math.cos((i * 6 * Math.PI) / 180);
          sy += Math.sin((i * 6 * Math.PI) / 180);
        }
      });
      const across = ((Math.atan2(sy, sx) * 180) / Math.PI / 2 + 180) % 180;
      let angle = (across + 90) % 180;
      // Fast achsparallele Wände exakt ausrichten
      for (const exact of [0, 90, 180]) if (Math.abs(angle - exact) <= 4) angle = exact % 180;
      // Mitte der Wand quer zur Wandrichtung
      const rad = (across * Math.PI) / 180;
      const d = { x: Math.cos(rad), y: Math.sin(rad) };
      let lo = 0;
      let hi = 0;
      while (lo > -150 && isWall({ x: p.x + d.x * (lo - 0.5), y: p.y + d.y * (lo - 0.5) })) lo -= 0.5;
      while (hi < 150 && isWall({ x: p.x + d.x * (hi + 0.5), y: p.y + d.y * (hi + 0.5) })) hi += 0.5;
      const mid = (lo + hi) / 2;
      return {
        thickness: Math.round((hi - lo + 0.5) * 2) / 2,
        angle,
        center: { x: p.x + d.x * mid, y: p.y + d.y * mid },
      };
    },
  };
}

/** Ein Quader des Wandkörpers in Plankoordinaten (cm), für die 3D-Ansicht */
export interface WallBlock {
  x: number;
  y: number;
  w: number;
  h: number;
  /** "wall" volle Höhe, "door" nur der Sturz über der Tür, "window" Brüstung und Sturz */
  kind: "wall" | "door" | "window";
}

/**
 * Zerlegt die Wände in achsparallele Quader. Die Wände sind im Modell nicht einzeln gespeichert,
 * deshalb wird die Fläche gerastert und zu möglichst großen Rechtecken zusammengefasst.
 */
export function wallBlocks(plan: FloorPlan, wallThickness = 30, cell = 2.5): WallBlock[] {
  const geo = new Geometry(plan, wallThickness);
  const pts = geo.indoor.flatMap((r) => r.polygon);
  if (!pts.length) return [];
  const minX = Math.min(...pts.map((p) => p.x)) - wallThickness - cell;
  const minY = Math.min(...pts.map((p) => p.y)) - wallThickness - cell;
  const cols = Math.ceil((Math.max(...pts.map((p) => p.x)) + wallThickness + cell - minX) / cell);
  const rows = Math.ceil((Math.max(...pts.map((p) => p.y)) + wallThickness + cell - minY) / cell);
  const fit = (list: { a: Point; b: Point }[], code: number) =>
    list.flatMap((o) => {
      const f = geo.fitOpening(o.a, o.b);
      return f ? [{ ...f, code }] : [];
    });
  // 1 Wand, 2 Tür, 3 Fenster, 0 frei (auch Durchgänge)
  const openings = [...fit(plan.passages, 0), ...fit(plan.doors, 2), ...fit(plan.windows, 3)];
  const grid = new Uint8Array(cols * rows);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const p = { x: minX + (i + 0.5) * cell, y: minY + (j + 0.5) * cell };
      if (!geo.isWall(p)) continue;
      let code = 1;
      for (const o of openings) {
        const dx = p.x - o.c.x;
        const dy = p.y - o.c.y;
        if (Math.abs(dx * o.d.x + dy * o.d.y) <= o.length / 2 && Math.abs(dx * o.nrm.x + dy * o.nrm.y) <= o.thickness / 2 + cell) {
          code = o.code;
          break;
        }
      }
      grid[j * cols + i] = code;
    }
  }
  // Läufe je Zeile bilden und gleiche Läufe aufeinanderfolgender Zeilen verschmelzen
  const kinds = ["", "wall", "door", "window"] as const;
  const blocks: WallBlock[] = [];
  let open = new Map<string, WallBlock>();
  for (let j = 0; j < rows; j++) {
    const next = new Map<string, WallBlock>();
    let i = 0;
    while (i < cols) {
      const code = grid[j * cols + i];
      let end = i;
      while (end < cols && grid[j * cols + end] === code) end++;
      if (code) {
        const key = `${i}:${end}:${code}`;
        const above = open.get(key);
        if (above) {
          above.h += cell;
          next.set(key, above);
        } else {
          const block: WallBlock = { x: minX + i * cell, y: minY + j * cell, w: (end - i) * cell, h: cell, kind: kinds[code] as WallBlock["kind"] };
          blocks.push(block);
          next.set(key, block);
        }
      }
      i = end;
    }
    open = next;
  }
  return blocks;
}

/** Kanten, an denen Möbel einrasten: Wandflächen der Räume und beide Seiten eingezogener Mauern. */
export function snapEdges(plan: FloorPlan): { a: Point; b: Point }[] {
  const edges: { a: Point; b: Point }[] = [];
  for (const r of plan.rooms) {
    if (r.polygon.length < 3) continue;
    r.polygon.forEach((a, i) => edges.push({ a, b: r.polygon[(i + 1) % r.polygon.length] }));
  }
  for (const w of plan.walls) {
    const len = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    if (!len) continue;
    const ox = (-(w.b.y - w.a.y) / len) * (w.thickness / 2);
    const oy = ((w.b.x - w.a.x) / len) * (w.thickness / 2);
    for (const s of [1, -1]) {
      edges.push({ a: { x: w.a.x + ox * s, y: w.a.y + oy * s }, b: { x: w.b.x + ox * s, y: w.b.y + oy * s } });
    }
  }
  return edges;
}

/** Prüft, ob eine gezogene Linie auf einer Wand liegt (für „Mauer entfernen“). */
export function liesOnWall(plan: FloorPlan, a: Point, b: Point, wallThickness = 30): boolean {
  return !!new Geometry(plan, wallThickness).fitOpening(a, b);
}

/** Seite der Wand, auf der das Türblatt aufschlägt (side), und die Außenseite der Tür */
function swingSide(geo: Geometry, rooms: Room[], door: Door, o: Opening) {
  const probe = (s: number) => ({
    x: o.c.x + o.nrm.x * s * (o.thickness / 2 + 6),
    y: o.c.y + o.nrm.y * s * (o.thickness / 2 + 6),
  });
  const target = rooms.find((r) => r.id === door.swingInto);
  let side = 1;
  if (target) {
    if (inPolygon(probe(-1), target.polygon)) side = -1;
    else if (!inPolygon(probe(1), target.polygon)) {
      side = distToPolygon(probe(1), target.polygon) <= distToPolygon(probe(-1), target.polygon) ? 1 : -1;
    }
  } else if (!geo.roomAt(probe(1)) && geo.roomAt(probe(-1))) {
    side = -1;
  }
  const outside = -side;
  if (door.reverse) side = -side;
  return { side, outside };
}

/** Schwenkbereich jeder Tür als Vieleck (Viertelkreis vom Anschlag aus) */
export function doorSwings(plan: FloorPlan, wallThickness = 30): Point[][] {
  const geo = new Geometry(plan, wallThickness);
  const rooms = plan.rooms.filter((r) => r.polygon.length >= 3);
  const out: Point[][] = [];
  for (const door of plan.doors) {
    const o = geo.fitOpening(door.a, door.b);
    if (!o || door.leaf === false) continue;
    const { side } = swingSide(geo, rooms, door, o);
    const end = (s: number) => ({ x: o.c.x + o.d.x * s * (o.length / 2), y: o.c.y + o.d.y * s * (o.length / 2) });
    const hingeRef = door.hinge === "a" ? door.a : door.b;
    const hs = Math.hypot(end(1).x - hingeRef.x, end(1).y - hingeRef.y) < Math.hypot(end(-1).x - hingeRef.x, end(-1).y - hingeRef.y) ? 1 : -1;
    const hinge = { x: end(hs).x + o.nrm.x * side * (o.thickness / 2), y: end(hs).y + o.nrm.y * side * (o.thickness / 2) };
    // Vom geschlossenen Blatt (Richtung Schlossseite) bis zum offenen Blatt (quer zur Wand)
    const shut = { x: -o.d.x * hs, y: -o.d.y * hs };
    const open = { x: o.nrm.x * side, y: o.nrm.y * side };
    const poly: Point[] = [hinge];
    for (let i = 0; i <= 8; i++) {
      const a = (i / 8) * (Math.PI / 2);
      poly.push({ x: hinge.x + (shut.x * Math.cos(a) + open.x * Math.sin(a)) * o.length, y: hinge.y + (shut.y * Math.cos(a) + open.y * Math.sin(a)) * o.length });
    }
    out.push(poly);
  }
  return out;
}

/** Überlappen sich zwei konvexe Vielecke? (Trennachsen) */
function convexOverlap(p: Point[], q: Point[]): boolean {
  for (const poly of [p, q]) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const nx = b.y - a.y;
      const ny = a.x - b.x;
      let pMin = Infinity, pMax = -Infinity, qMin = Infinity, qMax = -Infinity;
      for (const v of p) { const d = v.x * nx + v.y * ny; pMin = Math.min(pMin, d); pMax = Math.max(pMax, d); }
      for (const v of q) { const d = v.x * nx + v.y * ny; qMin = Math.min(qMin, d); qMax = Math.max(qMax, d); }
      if (pMax <= qMin || qMax <= pMin) return false;
    }
  }
  return true;
}

type Item = FloorPlan["furniture"][number];
const itemBox = (f: Pick<Item, "x" | "y" | "w" | "h" | "rotation">, inset = 0): Point[] => {
  const a = (f.rotation * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const hw = Math.max(1, f.w / 2 - inset);
  const hh = Math.max(1, f.h / 2 - inset);
  return [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([x, y]) => ({ x: f.x + x * c - y * s, y: f.y + x * s + y * c }));
};

/**
 * Hält die Schwenkbereiche der Türen frei: Möbel, die hineinragen, rücken im Raum zur Seite.
 * Geht das nicht, werden sie gekürzt, zuletzt entfernt. Treppen und Schächte bleiben, wie sie sind.
 * Gibt die Zahl der geänderten Möbel zurück.
 */
export function clearDoorSwings(plan: FloorPlan): number {
  const swings = doorSwings(plan);
  if (!swings.length) return 0;
  const fixed = (f: Item) => f.type.startsWith("stairs") || f.type === "shaft";
  const onTop = (f: Item) => f.type === "stove" || f.type === "sink" || f.type === "rug";
  const blocked = (f: Pick<Item, "x" | "y" | "w" | "h" | "rotation">) => swings.some((s) => convexOverlap(itemBox(f, 1.5), s));
  let changed = 0;
  const gone = new Set<Item>();
  for (const f of plan.furniture) {
    if (fixed(f) || !blocked(f)) continue;
    changed++;
    const room = plan.rooms.find((r) => inPolygon({ x: f.x, y: f.y }, r.polygon));
    const others = plan.furniture.filter((o) => o !== f && !gone.has(o) && !onTop(o) && !(onTop(f) && o.type === "kitchen_counter"));
    const free = (t: Pick<Item, "x" | "y" | "w" | "h" | "rotation">) =>
      !blocked(t) &&
      (!room || itemBox(t, 3).every((p) => inPolygon(p, room.polygon))) &&
      (onTop(f) || !others.some((o) => convexOverlap(itemBox(t, 2), itemBox(o, 2))));
    const a = (f.rotation * Math.PI) / 180;
    const axes = [{ x: Math.cos(a), y: Math.sin(a) }, { x: -Math.sin(a), y: Math.cos(a) }];
    let best: Pick<Item, "x" | "y" | "w" | "h"> | undefined;
    // 1. Verschieben, kürzester Weg zuerst
    for (let d = 5; d <= 250 && !best && f.type !== "kitchen_counter"; d += 5) {
      for (const ax of axes) {
        for (const sign of [1, -1]) {
          const t = { ...f, x: f.x + ax.x * d * sign, y: f.y + ax.y * d * sign };
          if (!best && free(t)) best = t;
        }
      }
    }
    // 2. Entlang der langen Seite kürzen, von dem Ende aus, das in den Schwenkbereich ragt
    if (!best) {
      const long = f.w >= f.h ? 0 : 1;
      const len = long === 0 ? f.w : f.h;
      for (let cut = 5; cut <= len - 40 && !best; cut += 5) {
        for (const sign of [1, -1]) {
          const t = { ...f, x: f.x - (axes[long].x * cut * sign) / 2, y: f.y - (axes[long].y * cut * sign) / 2, w: long === 0 ? f.w - cut : f.w, h: long === 1 ? f.h - cut : f.h };
          if (!best && free(t)) best = t;
        }
      }
    }
    if (best) Object.assign(f, { x: Math.round(best.x), y: Math.round(best.y), w: Math.round(best.w), h: Math.round(best.h) });
    else gone.add(f);
  }
  if (gone.size) plan.furniture = plan.furniture.filter((f) => !gone.has(f));
  return changed;
}

export function renderSvg(plan: FloorPlan, options: RenderOptions = {}): string {
  const t = options.wallThickness ?? 30;
  const note = plan.note ?? options.note ?? "Plan, nicht maßstäblich";
  const accent = options.accent ?? "#d5463d";
  const widthPx = options.widthPx ?? 2480;
  const geo = new Geometry(plan, t);
  const rooms = plan.rooms.filter((r) => r.polygon.length >= 3);
  if (!rooms.length) throw new Error("Der Grundriss enthält keine Räume.");

  // Ausdehnung des Plans inklusive Außenwänden
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of rooms) {
    const pad = r.type === "balcony" ? 6 : t;
    for (const p of r.polygon) {
      minX = Math.min(minX, p.x - pad);
      minY = Math.min(minY, p.y - pad);
      maxX = Math.max(maxX, p.x + pad);
      maxY = Math.max(maxY, p.y + pad);
    }
  }
  const pw = maxX - minX;
  const ph = maxY - minY;

  // Seite im Format DIN A4 quer; der Plan wird mit Rändern eingepasst.
  const ratio = 297 / 210;
  const fx = 0.9;
  const fyTop = 0.17;
  const fyBottom = 0.13;
  // Mit festgehaltener Seite bleibt der Ausschnitt stehen, auch wenn sich die Ausdehnung des Plans ändert
  const pageW = options.page?.w ?? Math.max(pw / fx, (ph / (1 - fyTop - fyBottom)) * ratio);
  const pageH = pageW / ratio;
  const vx = options.page?.x ?? minX - (pageW - pw) / 2;
  const availTop = pageH * fyTop;
  const availH = pageH * (1 - fyTop - fyBottom);
  const vy = options.page?.y ?? minY - availTop - (availH - ph) / 2;
  const u = pageW / 100; // Layout-Einheit: 1 % der Seitenbreite

  const out: string[] = [];
  const page = `x="${n(vx)}" y="${n(vy)}" width="${n(pageW)}" height="${n(pageH)}"`;

  // Öffnungen in die Wände einpassen
  const doors = plan.doors
    .map((door) => ({ door, o: geo.fitOpening(door.a, door.b) }))
    .filter((x): x is { door: Door; o: Opening } => !!x.o);
  const windowList = plan.windows
    .map((w) => ({ o: geo.fitOpening(w.a, w.b), depth: w.depth ?? 0 }))
    .filter((x): x is { o: Opening; depth: number } => !!x.o);
  const windows = windowList.map((x) => x.o);
  const passages = plan.passages
    .map((p) => geo.fitOpening(p.a, p.b))
    .filter((o): o is Opening => !!o);
  const cuts = [...doors.map((x) => x.o), ...windows, ...passages];

  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${n(vx)} ${n(vy)} ${n(pageW)} ${n(pageH)}" width="${widthPx}" height="${Math.round(
      widthPx / ratio,
    )}" font-family="'Segoe UI', 'Helvetica Neue', Helvetica, Arial, sans-serif">`,
  );
  out.push(`<defs>${FLOOR_DEFS}${FURNITURE_DEFS}`);
  out.push(
    `<mask id="fp-wallmask" maskUnits="userSpaceOnUse" ${page}>` +
      `<rect ${page} fill="#000"/>` +
      `<g fill="#fff" stroke="#fff" stroke-width="${n(t * 2)}" stroke-linejoin="miter" stroke-miterlimit="4">` +
      geo.indoor.map((r) => `<path d="${pathOf(r.polygon)}"/>`).join("") +
      `</g><g fill="#000">` +
      geo.indoor.map((r) => `<path d="${pathOf(r.polygon)}"/>`).join("") +
      `</g><g stroke="#fff" fill="none" stroke-linecap="butt">` +
      plan.walls
        .map(
          (w) =>
            `<line x1="${n(w.a.x)}" y1="${n(w.a.y)}" x2="${n(w.b.x)}" y2="${n(w.b.y)}" stroke-width="${n(w.thickness)}"/>`,
        )
        .join("") +
      `</g><g fill="#000">` +
      cuts.map((o) => `<path d="${openingRect(o, 1)}"/>`).join("") +
      `</g></mask>`,
  );
  out.push(
    `<clipPath id="fp-textured">` +
      rooms
        .filter((r) => STONE_FLOORS.has(floorKind(r)))
        .map((r) => `<path d="${pathOf(r.polygon)}"/>`)
        .join("") +
      `</clipPath>`,
  );
  out.push(`</defs>`);
  out.push(`<rect ${page} fill="#ffffff"/>`);

  // Böden: Balkone zuerst, damit Innenräume und Wände darüber liegen
  const ordered = [...rooms].sort(
    (a, b) => Number(b.type === "balcony") - Number(a.type === "balcony"),
  );
  for (const r of ordered) {
    const d = pathOf(r.polygon);
    if (r.type === "balcony") {
      out.push(
        `<path d="${d}" ${floorFill(r)} stroke="#f4f4f4" stroke-width="7" stroke-linejoin="miter" filter="url(#fp-shadow-sm)"/>`,
      );
    } else {
      out.push(`<path d="${d}" ${floorFill(r)}/>`);
    }
  }
  // Steinmaserung auf gefliesten Flächen
  out.push(
    `<g clip-path="url(#fp-textured)"><rect ${page} filter="url(#fp-grain)" opacity="0.32"/></g>`,
  );
  const doorSide = (door: Door, o: Opening) => swingSide(geo, rooms, door, o);
  // Boden in Tür- und Durchgangsöffnungen: Der Belag läuft bis zur Flucht des Türanschlags,
  // also von der Seite ohne Türblatt durch die ganze Wand. Offene Durchgänge teilen sich mittig.
  const sideRoom = (o: Opening, s: number) =>
    geo.roomAt({ x: o.c.x + o.nrm.x * s * (o.thickness / 2 + 4), y: o.c.y + o.nrm.y * s * (o.thickness / 2 + 4) });
  const part = (o: Opening, s0: number, s1: number) => {
    const hl = o.length / 2 + 2;
    return pathOf(
      [[-hl, s0], [hl, s0], [hl, s1], [-hl, s1]].map(([u, v]) => ({ x: o.c.x + o.d.x * u + o.nrm.x * v, y: o.c.y + o.d.y * u + o.nrm.y * v })),
    );
  };
  for (const { door, o } of doors) {
    const leaf = doorSide(door, o).side;
    const ht = o.thickness / 2 + 2;
    out.push(`<path d="${part(o, -ht, ht)}" ${floorFill(sideRoom(o, -leaf) ?? sideRoom(o, leaf))}/>`);
  }
  for (const o of passages) {
    const ht = o.thickness / 2 + 2;
    for (const s of [1, -1]) out.push(`<path d="${part(o, 0, s * ht)}" ${floorFill(sideRoom(o, s) ?? sideRoom(o, -s))}/>`);
  }

  // Möbel (Schächte gehören zur Wand und kommen später)
  for (const f of plan.furniture) if (f.type !== "shaft") out.push(drawFurniture(f, plan.look));

  // Wände
  out.push(
    `<g filter="url(#fp-shadow)"><rect ${page} fill="${WALL_COLOR}" mask="url(#fp-wallmask)"/></g>`,
  );
  for (const f of plan.furniture) if (f.type === "shaft") out.push(drawFurniture(f));

  // Fenster. Schlanke Verglasungen (Wintergarten) sitzen an der Außenkante, der Boden läuft bis dorthin.
  for (const { o, depth } of windowList) {
    const hl = o.length / 2;
    const slim = depth > 0 && depth < o.thickness - 1;
    const ht = slim ? depth / 2 : Math.min(o.thickness / 2, 9);
    const inside = [1, -1].filter((s) => sideRoom(o, s));
    const cy = slim && inside.length === 1 ? -inside[0] * (o.thickness / 2 - ht) : 0;
    const tr = `matrix(${n(o.d.x)} ${n(o.d.y)} ${n(o.nrm.x)} ${n(o.nrm.y)} ${n(o.c.x)} ${n(o.c.y)})`;
    const post = (x: number) =>
      `<rect x="${n(x - 5)}" y="${n(cy - ht)}" width="10" height="${n(ht * 2)}" fill="#fff" stroke="#b5b2ad" stroke-width="0.8"/>`;
    const glass = Math.min(4, ht * 0.8);
    if (slim) out.push(`<path d="${part(o, -o.thickness / 2 - 1, o.thickness / 2 + 1)}" ${floorFill(sideRoom(o, inside[0] ?? 1))}/>`);
    out.push(
      `<g transform="${tr}">` +
        (slim ? "" : `<rect x="${n(-hl)}" y="${n(-o.thickness / 2)}" width="${n(o.length)}" height="${n(o.thickness)}" fill="#f7f7f6"/>`) +
        `<rect x="${n(-hl)}" y="${n(cy - ht)}" width="${n(o.length)}" height="${n(ht * 2)}" fill="#fff" stroke="#b5b2ad" stroke-width="0.8"/>` +
        `<rect x="${n(-hl + 5)}" y="${n(cy - glass / 2)}" width="${n(o.length - 10)}" height="${n(glass)}" fill="#bfe3ea" stroke="#9fc4cc" stroke-width="0.5"/>` +
        post(-hl + 5) +
        post(hl - 5) +
        (o.length > 150 ? post(0) : "") +
        `</g>`,
    );
  }

  // Türen
  let entrance: { o: Opening; outside: number } | undefined;
  for (const { door, o } of doors) {
    const { side, outside } = doorSide(door, o);
    // Ausrichtung der Öffnung kann gegenüber a→b gedreht sein: Anschlag über die Nähe bestimmen.
    const end = (s: number) => ({ x: o.c.x + o.d.x * s * (o.length / 2), y: o.c.y + o.d.y * s * (o.length / 2) });
    const hingeRef = door.hinge === "a" ? door.a : door.b;
    const hs =
      Math.hypot(end(1).x - hingeRef.x, end(1).y - hingeRef.y) <
      Math.hypot(end(-1).x - hingeRef.x, end(-1).y - hingeRef.y)
        ? 1
        : -1;
    const face = (p: Point) => ({
      x: p.x + o.nrm.x * side * (o.thickness / 2),
      y: p.y + o.nrm.y * side * (o.thickness / 2),
    });
    const hinge = face(end(hs));
    const jamb = face(end(-hs));
    const tip = {
      x: hinge.x + o.nrm.x * side * o.length,
      y: hinge.y + o.nrm.y * side * o.length,
    };
    // Drehrichtung des Bogens von der Blattspitze zum gegenüberliegenden Türrand
    const cross =
      (tip.x - hinge.x) * (jamb.y - hinge.y) - (tip.y - hinge.y) * (jamb.x - hinge.x);
    if (door.leaf !== false) out.push(
      `<path d="M${n(tip.x)} ${n(tip.y)}A${n(o.length)} ${n(o.length)} 0 0 ${cross > 0 ? 1 : 0} ${n(jamb.x)} ${n(jamb.y)}" fill="none" stroke="#6d6a66" stroke-width="1.3" stroke-dasharray="3 4"/>` +
        `<line x1="${n(hinge.x)}" y1="${n(hinge.y)}" x2="${n(tip.x)}" y2="${n(tip.y)}" stroke="#6d6a66" stroke-width="1.3" stroke-dasharray="3 4"/>`,
    );
    if (door.entrance && !entrance) entrance = { o, outside };
  }

  // Raumnamen
  const fs = u * 1.75;
  for (const r of rooms) {
    if (!r.name.trim()) continue;
    const p = inPolygon(r.label, r.polygon) ? r.label : centroid(r.polygon);
    out.push(
      `<text x="${n(p.x)}" y="${n(p.y)}" font-size="${n(fs)}" fill="#3a3a3a" text-anchor="middle" dominant-baseline="central"${styleAttrs(r.style, fs)}>${esc(r.name)}</text>`,
    );
  }

  // Eingangspfeil
  if (entrance) {
    const { o, outside } = entrance;
    const s = u * 2;
    const dist = o.thickness / 2 + s * 1.15;
    const cx = o.c.x + o.nrm.x * outside * dist;
    const cy = o.c.y + o.nrm.y * outside * dist;
    // Pfeil zeigt in die Wohnung, also entgegen der Außenrichtung
    const ang = (Math.atan2(-o.nrm.y * outside, -o.nrm.x * outside) * 180) / Math.PI + 90;
    out.push(
      `<path transform="translate(${n(cx)} ${n(cy)}) rotate(${n(ang)}) scale(${n(s)})" d="M0 -1L1 0V1L0 0.3L-1 1V0Z" fill="${accent}"/>`,
    );
  }

  // Überschrift und Hinweis
  const frame = (x0: number, y: number, wide: number, high: number) =>
    `<rect x="${n(x0 - u * 0.4)}" y="${n(y - high * 0.95)}" width="${n(wide + u * 0.8)}" height="${n(high * 1.35)}" fill="none" stroke="#2f7fd1" stroke-width="${n(u * 0.16)}" stroke-dasharray="${n(u * 0.6)} ${n(u * 0.4)}" pointer-events="none"/>`;
  if (plan.title.trim()) {
    const x = plan.titlePos?.x ?? vx + u * 2.2;
    const y = plan.titlePos?.y ?? vy + u * 10;
    out.push(
      `<text x="${n(x)}" y="${n(y)}" font-size="${n(u * 2.3)}" font-weight="700" fill="#3a3a3a" data-edit="title" style="cursor:move">${esc(plan.title)}</text>`,
    );
    if (options.selected?.kind === "title") out.push(frame(x, y, plan.title.length * u * 1.3, u * 2.3));
  }
  if (note) {
    const x = plan.notePos?.x ?? vx + pageW - u * 2.2;
    const y = plan.notePos?.y ?? vy + pageH - u * 2.6;
    out.push(
      `<text x="${n(x)}" y="${n(y)}" font-size="${n(u * 1.15)}" font-weight="500" fill="#3a3a3a" text-anchor="end" data-edit="note" style="cursor:move">${esc(note)}</text>`,
    );
    if (options.selected?.kind === "note") out.push(frame(x - note.length * u * 0.62, y, note.length * u * 0.62, u * 1.15));
  }
  // Hinweis zur Bemaßung, über dem Hinweis unten rechts und verschiebbar
  if (options.dimensions) {
    const text = plan.dimNote?.text ?? DIM_NOTE;
    if (text.trim()) {
      const x = plan.dimNote?.x ?? vx + pageW - u * 2.2;
      const y = plan.dimNote?.y ?? vy + pageH - u * (note ? 4.5 : 2.6);
      out.push(
        `<text x="${n(x)}" y="${n(y)}" font-size="${n(u * 0.95)}" fill="#3a3a3a" text-anchor="end" data-edit="dimnote" style="cursor:move">${esc(text)}</text>`,
      );
      if (options.selected?.kind === "dimnote") {
        const wide = text.length * u * 0.5;
        out.push(
          `<rect x="${n(x - wide - u * 0.4)}" y="${n(y - u * 1.2)}" width="${n(wide + u * 0.8)}" height="${n(u * 1.7)}" fill="none" stroke="#2f7fd1" stroke-width="${n(u * 0.16)}" stroke-dasharray="${n(u * 0.6)} ${n(u * 0.4)}" pointer-events="none"/>`,
        );
      }
    }
  }
  // Nordpfeil unten links
  if (plan.compass?.show) {
    const cx = vx + u * 4.6;
    const cy = vy + pageH - u * 5.6;
    const r = u * 1.9;
    out.push(
      `<g transform="translate(${n(cx)} ${n(cy)}) rotate(${n(plan.compass.north)})" data-compass="1">` +
        `<circle r="${n(r)}" fill="#fff" stroke="#3a3a3a" stroke-width="${n(u * 0.12)}"/>` +
        `<path d="M0 ${n(-r * 0.82)}L${n(r * 0.42)} ${n(r * 0.55)}L0 ${n(r * 0.25)}Z" fill="#3a3a3a"/>` +
        `<path d="M0 ${n(-r * 0.82)}L${n(-r * 0.42)} ${n(r * 0.55)}L0 ${n(r * 0.25)}Z" fill="#fff" stroke="#3a3a3a" stroke-width="${n(u * 0.08)}" stroke-linejoin="round"/>` +
        `</g>` +
        // Das N steht aufrecht vor der Pfeilspitze
        `<text x="${n(cx + Math.sin((plan.compass.north * Math.PI) / 180) * r * 1.5)}" y="${n(cy - Math.cos((plan.compass.north * Math.PI) / 180) * r * 1.5 + u * 0.45)}" font-size="${n(u * 1.25)}" font-weight="700" fill="#3a3a3a" text-anchor="middle">N</text>`,
    );
  }
  // Frei platzierte Texte
  (plan.texts ?? []).forEach((t, i) => {
    const picked = options.selected?.kind === "text" && options.selected.index === i;
    out.push(
      `<text data-edit="text" data-index="${i}" x="${n(t.x)}" y="${n(t.y)}" font-size="${n(t.size)}" fill="${esc(t.color)}" text-anchor="middle" dominant-baseline="central" style="cursor:move"${styleAttrs(t.style, t.size)}>${esc(t.text)}</text>`,
    );
    if (picked) {
      const half = t.text.length * t.size * 0.29 + t.size * 0.3;
      out.push(
        `<rect x="${n(t.x - half)}" y="${n(t.y - t.size * 0.75)}" width="${n(half * 2)}" height="${n(t.size * 1.5)}" fill="none" stroke="#2f7fd1" stroke-width="${n(u * 0.16)}" stroke-dasharray="${n(u * 0.6)} ${n(u * 0.4)}" pointer-events="none"/>`,
      );
    }
  });
  if (options.dimensions) {
    // Maße wie auf Bauplänen: unter einem Meter in cm, darüber in m
    const fmt = (v: number) => {
      const r = Math.round(v * 2) / 2;
      return r < 100 ? String(r).replace(".", ",") : (r / 100).toFixed(2).replace(".", ",");
    };
    const ink = `stroke="#4a4a4a" stroke-width="${n(u * 0.09)}" fill="none"`;
    const tick = u * 0.45;
    const dfs = u * 0.95;
    const box = (r: Room) => ({
      x0: Math.min(...r.polygon.map((p) => p.x)),
      x1: Math.max(...r.polygon.map((p) => p.x)),
      y0: Math.min(...r.polygon.map((p) => p.y)),
      y1: Math.max(...r.polygon.map((p) => p.y)),
    });
    const boxes = geo.indoor.map(box);
    if (boxes.length) {
      const gx0 = Math.min(...boxes.map((b) => b.x0));
      const gx1 = Math.max(...boxes.map((b) => b.x1));
      const gy0 = Math.min(...boxes.map((b) => b.y0));
      const gy1 = Math.max(...boxes.map((b) => b.y1));
      /** Eine Maßkette entlang x (horizontal) oder y über die Stützstellen `stops` */
      const chain = (stops: number[], at: number, horizontal: boolean) => {
        const pts = [...new Set(stops.map((v) => Math.round(v * 2) / 2))].sort((a, b) => a - b).filter((v, i, all) => !i || v - all[i - 1] > 2);
        if (pts.length < 2) return;
        const P = (v: number, off = 0) => (horizontal ? `${n(v)} ${n(at + off)}` : `${n(at + off)} ${n(v)}`);
        out.push(`<path d="M${P(pts[0])}L${P(pts[pts.length - 1])}" ${ink}/>`);
        for (const v of pts) {
          out.push(
            horizontal
              ? `<path d="M${n(v - tick)} ${n(at + tick)}L${n(v + tick)} ${n(at - tick)}M${n(v)} ${n(at - tick * 1.4)}V${n(at + tick * 1.4)}" ${ink}/>`
              : `<path d="M${n(at - tick)} ${n(v + tick)}L${n(at + tick)} ${n(v - tick)}M${n(at - tick * 1.4)} ${n(v)}H${n(at + tick * 1.4)}" ${ink}/>`,
          );
        }
        for (let i = 1; i < pts.length; i++) {
          const mid = (pts[i] + pts[i - 1]) / 2;
          const text = fmt(pts[i] - pts[i - 1]);
          // Sehr kurze Abschnitte (Wandstärken) bekommen kleinere Schrift
          const size = pts[i] - pts[i - 1] < dfs * 2.2 ? dfs * 0.72 : dfs;
          out.push(
            horizontal
              ? `<text x="${n(mid)}" y="${n(at - u * 0.45)}" font-size="${n(size)}" fill="#3a3a3a" text-anchor="middle">${text}</text>`
              : `<text transform="translate(${n(at - u * 0.45)} ${n(mid)}) rotate(-90)" font-size="${n(size)}" fill="#3a3a3a" text-anchor="middle">${text}</text>`,
          );
        }
      };
      // Innere Kette: Wandflächen entlang einer Schnittlinie knapp hinter der Außenwand, damit immer
      // von Wandfläche zu Wandfläche gemessen wird. Äußere Kette: Gesamtmaß.
      const section = (horizontal: boolean): number[] => {
        const from = (horizontal ? gx0 : gy0) - t - 6;
        const to = (horizontal ? gx1 : gy1) + t + 6;
        let best: number[] = [];
        // Mehrere Abstände probieren: Die Linie soll nicht zufällig durch eine Türöffnung laufen
        for (const depth of [25, 45, 70, 100, 12]) {
          const at = (horizontal ? gy0 : gx0) + depth;
          const stops: number[] = [];
          let wall = false;
          for (let v = from; v <= to; v += 0.5) {
            const test = (q: number) => geo.isWall(horizontal ? { x: q, y: at } : { x: at, y: q });
            const now = test(v);
            if (now !== wall) {
              // Übergang genau einkreisen
              let lo = v - 0.5;
              let hi = v;
              for (let i = 0; i < 10; i++) {
                const mid = (lo + hi) / 2;
                if (test(mid) === now) hi = mid;
                else lo = mid;
              }
              stops.push((lo + hi) / 2);
            }
            wall = now;
          }
          if (stops.length > best.length) best = stops;
        }
        return best;
      };
      const topY = Math.min(minY, gy0 - t);
      const across = section(true);
      const down = section(false);
      chain(across, topY - u * 2.4, true);
      chain(across.length ? [across[0], across[across.length - 1]] : [], topY - u * 4.6, true);
      chain(down, gx0 - t - u * 1.6, false);
      chain(down.length ? [down[0], down[down.length - 1]] : [], gx0 - t - u * 3.4, false);
    }
    // Raumflächen unter den Raumnamen
    for (const r of rooms) {
      if (!r.name.trim()) continue;
      let area = 0;
      r.polygon.forEach((a, i) => {
        const b = r.polygon[(i + 1) % r.polygon.length];
        area += a.x * b.y - b.x * a.y;
      });
      const p = inPolygon(r.label, r.polygon) ? r.label : centroid(r.polygon);
      out.push(
        `<text x="${n(p.x)}" y="${n(p.y + fs * 1.05)}" font-size="${n(fs * 0.62)}" fill="#3a3a3a" text-anchor="middle" dominant-baseline="central" paint-order="stroke" stroke="#ffffff" stroke-opacity="0.55" stroke-width="${n(fs * 0.16)}">${(Math.abs(area) / 2e4).toFixed(1).replace(".", ",")} m²</text>`,
      );
    }
  }
  const banner = plan.banner;
  if (banner) {
    const H = banner.size * pageW;
    const X = vx + banner.x * pageW;
    const Y = vy + banner.y * pageH;
    const W = H * (banner.width ?? 1);
    const logo = banner.logo ?? { x: 0.5, y: 0.5, size: 0.68 };
    const s = H * logo.size;
    const fonts = options.fonts ?? {};
    if (options.embedFonts) {
      const used = [...new Set(banner.texts.map((t) => t.font))].filter((id) => fonts[id]);
      if (used.length) {
        out.push(`<style>${used.map((id) => `@font-face{font-family:'fpf-${id}';src:url(${fonts[id]})}`).join("")}</style>`);
      }
    }
    out.push(
      `<g data-banner="block"><rect data-banner="box" x="${n(X)}" y="${n(Y)}" width="${n(W)}" height="${n(H)}" fill="${esc(banner.color)}"/>` +
        `<filter id="fp-white" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 1 0"/></filter>` +
        `<g filter="url(#fp-white)" data-banner="box"><svg x="${n(X + logo.x * H - s / 2)}" y="${n(Y + logo.y * H - s / 2)}" width="${n(s)}" height="${n(s)}" viewBox="${banner.viewBox.map(n).join(" ")}" overflow="visible">${banner.svg}</svg></g>`,
    );
    banner.texts.forEach((t, i) => {
      // Fehlt die Schrift noch, wenigstens fett oder kursiv nach dem Namen
      const fallback = fonts[t.font]
        ? ""
        : `${/bd|bold/i.test(t.font) ? ' font-weight="700"' : ""}${/it/i.test(t.font) ? ' font-style="italic"' : ""}`;
      out.push(
        `<text data-bannertext="${i}" x="${n(X + t.x * H)}" y="${n(Y + t.y * H)}" font-size="${n(t.size * H)}" fill="${esc(t.color)}" font-family="'fpf-${esc(t.font)}', 'Segoe UI', Helvetica, Arial, sans-serif"${fallback} style="cursor:move">${esc(t.text)}</text>`,
      );
    });
    out.push(`</g>`);
    const pick = options.selected;
    const dash = `fill="none" stroke="#2f7fd1" stroke-width="${n(u * 0.16)}" stroke-dasharray="${n(u * 0.6)} ${n(u * 0.4)}"`;
    if (pick?.kind === "banner") out.push(`<rect x="${n(X - u * 0.3)}" y="${n(Y - u * 0.3)}" width="${n(W + u * 0.6)}" height="${n(H + u * 0.6)}" ${dash}/>`);
    const t = pick?.kind === "bannertext" ? banner.texts[pick.index] : undefined;
    if (t) out.push(`<line x1="${n(X + t.x * H)}" y1="${n(Y + t.y * H + t.size * H * 0.22)}" x2="${n(X + t.x * H + t.text.length * t.size * H * 0.5)}" y2="${n(Y + t.y * H + t.size * H * 0.22)}" ${dash}/>`);
  }
  // Hervorhebungen des Editors
  const mark = `fill="none" stroke="#2f7fd1" stroke-width="${n(u * 0.22)}" stroke-dasharray="${n(u * 0.7)} ${n(u * 0.5)}"`;
  const sel = options.selected;
  if (sel?.kind === "edge") {
    // Wand eines Raums: Index = Raum * 1000 + Kante
    const poly = plan.rooms[Math.floor(sel.index / 1000)]?.polygon;
    const a = poly?.[sel.index % 1000];
    const b = poly?.[(sel.index % 1000 + 1) % (poly?.length || 1)];
    if (options.wallMark?.length) {
      out.push(`<polygon points="${options.wallMark.map((q) => `${n(q.x)},${n(q.y)}`).join(" ")}" fill="#2f7fd1" fill-opacity="0.55"/>`);
    } else if (a && b) {
      out.push(
        `<line x1="${n(a.x)}" y1="${n(a.y)}" x2="${n(b.x)}" y2="${n(b.y)}" stroke="#2f7fd1" stroke-opacity="0.75" stroke-width="${n(u * 0.5)}" stroke-linecap="round"/>`,
      );
    }
  }
  const many = (options.selectedGroup ?? []).filter((i) => plan.furniture[i]);
  if (many.length > 1) {
    for (const i of many) {
      const f = plan.furniture[i];
      out.push(
        `<rect x="${n(-f.w / 2)}" y="${n(-f.h / 2)}" width="${n(f.w)}" height="${n(f.h)}" transform="translate(${n(f.x)} ${n(f.y)}) rotate(${n(f.rotation)})" fill="#2f7fd1" fill-opacity="0.1" stroke="#2f7fd1" stroke-width="${n(u * 0.16)}"/>`,
      );
    }
  }
  const framed: Box | undefined =
    many.length > 1 ? options.groupFrame : sel?.kind === "furniture" ? plan.furniture[sel.index] : undefined;
  if (framed) {
    const f = framed;
    const hu = u / (options.zoom ?? 1);
    const hs = furnitureHandles(f, hu);
    const rot = hs[hs.length - 1];
    const top = hs.find((h) => h.kind === "scale" && h.sx === 0 && h.sy === -1)!;
    out.push(
      `<rect x="${n(-f.w / 2)}" y="${n(-f.h / 2)}" width="${n(f.w)}" height="${n(f.h)}" transform="translate(${n(f.x)} ${n(f.y)}) rotate(${n(f.rotation)})" fill="none" stroke="#2f7fd1" stroke-width="${n(hu * 0.16)}"/>`,
      `<line x1="${n(top.x)}" y1="${n(top.y)}" x2="${n(rot.x)}" y2="${n(rot.y)}" stroke="#2f7fd1" stroke-width="${n(hu * 0.16)}"/>`,
    );
    for (const h of hs) {
      out.push(
        h.kind === "rotate"
          ? `<circle cx="${n(h.x)}" cy="${n(h.y)}" r="${n(hu * 0.55)}" fill="#2f7fd1" stroke="#fff" stroke-width="${n(hu * 0.14)}"/>`
          : h.kind === "entry"
            ? `<rect x="${n(-hu * 0.42)}" y="${n(-hu * 0.42)}" width="${n(hu * 0.84)}" height="${n(hu * 0.84)}" transform="translate(${n(h.x)} ${n(h.y)}) rotate(${n(f.rotation + 45)})" fill="#e8912d" stroke="#fff" stroke-width="${n(hu * 0.14)}"/>`
            : `<rect x="${n(-hu * 0.4)}" y="${n(-hu * 0.4)}" width="${n(hu * 0.8)}" height="${n(hu * 0.8)}" transform="translate(${n(h.x)} ${n(h.y)}) rotate(${n(f.rotation)})" fill="#fff" stroke="#2f7fd1" stroke-width="${n(hu * 0.16)}"/>`,
      );
    }
  } else if (many.length > 1) {
    // Rahmen fehlt: nichts weiter
  } else if (sel?.kind === "wall" && plan.walls[sel.index]) {
    const w = plan.walls[sel.index];
    out.push(
      `<line x1="${n(w.a.x)}" y1="${n(w.a.y)}" x2="${n(w.b.x)}" y2="${n(w.b.y)}" stroke="#2f7fd1" stroke-opacity="0.55" stroke-width="${n(w.thickness + 8)}"/>`,
    );
  } else if (sel?.kind === "label" && rooms[sel.index]) {
    const r = rooms[sel.index];
    const p = inPolygon(r.label, r.polygon) ? r.label : centroid(r.polygon);
    const half = (r.name.length * fs * 0.32) + fs * 0.4;
    out.push(
      `<rect x="${n(p.x - half)}" y="${n(p.y - fs * 0.8)}" width="${n(half * 2)}" height="${n(fs * 1.6)}" ${mark}/>`,
    );
  }
  if (sel?.kind === "furniture" && options.cellMark?.length) {
    out.push(
      `<polygon points="${options.cellMark.map((q) => `${n(q.x)},${n(q.y)}`).join(" ")}" fill="#2f7fd1" fill-opacity="0.28" stroke="#2f7fd1" stroke-width="${n((u / (options.zoom ?? 1)) * 0.2)}"/>`,
    );
  }
  if (options.wallHandles?.length) {
    const hu = u / (options.zoom ?? 1);
    for (const h of options.wallHandles ?? []) {
      out.push(
        `<rect x="${n(-hu * 0.4)}" y="${n(-hu * 0.4)}" width="${n(hu * 0.8)}" height="${n(hu * 0.8)}" transform="translate(${n(h.x)} ${n(h.y)}) rotate(${n(h.deg ?? 0)})" fill="#fff" stroke="#2f7fd1" stroke-width="${n(hu * 0.16)}"/>`,
      );
    }
  }
  if (sel?.kind === "door" && plan.doors[sel.index]) {
    const d = plan.doors[sel.index];
    const r = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) * 0.85;
    out.push(
      `<circle cx="${n((d.a.x + d.b.x) / 2)}" cy="${n((d.a.y + d.b.y) / 2)}" r="${n(r)}" fill="#2f7fd1" fill-opacity="0.12" stroke="#2f7fd1" stroke-width="${n(u * 0.25)}" stroke-dasharray="${n(u * 0.7)} ${n(u * 0.5)}"/>`,
    );
  }
  // Öffnungen: Markierung entlang der Wand und je ein Griff an beiden Rändern zum Ändern der Breite
  const opening = sel?.kind === "door" ? plan.doors[sel.index] : sel?.kind === "window" ? plan.windows[sel.index] : undefined;
  if (opening) {
    const hu = u / (options.zoom ?? 1);
    out.push(
      `<line x1="${n(opening.a.x)}" y1="${n(opening.a.y)}" x2="${n(opening.b.x)}" y2="${n(opening.b.y)}" stroke="#2f7fd1" stroke-width="${n(hu * 0.3)}"/>`,
    );
    const deg = (Math.atan2(opening.b.y - opening.a.y, opening.b.x - opening.a.x) * 180) / Math.PI;
    for (const e of [opening.a, opening.b]) {
      out.push(
        `<rect x="${n(-hu * 0.4)}" y="${n(-hu * 0.4)}" width="${n(hu * 0.8)}" height="${n(hu * 0.8)}" transform="translate(${n(e.x)} ${n(e.y)}) rotate(${n(deg)})" fill="#fff" stroke="#2f7fd1" stroke-width="${n(hu * 0.16)}"/>`,
      );
    }
  }
  if (options.guide) {
    const g = options.guide;
    const color = g.split ? "#e08a1e" : g.remove ? "#d5463d" : "#2f7fd1";
    const len = Math.hypot(g.b.x - g.a.x, g.b.y - g.a.y);
    out.push(
      `<line x1="${n(g.a.x)}" y1="${n(g.a.y)}" x2="${n(g.b.x)}" y2="${n(g.b.y)}" stroke="${color}" stroke-opacity="0.7" stroke-width="${n(g.thickness ?? 12)}"${g.split ? ` stroke-dasharray="${n(u * 1.2)} ${n(u * 0.8)}"` : ""}/>`,
    );
    if (len > 5) {
      const text = `${Math.round(len)} cm`;
      const mx = (g.a.x + g.b.x) / 2;
      const my = (g.a.y + g.b.y) / 2 - (g.thickness ?? 12) / 2 - u * 1.3;
      out.push(
        `<rect x="${n(mx - u * 3)}" y="${n(my - u * 1.05)}" width="${n(u * 6)}" height="${n(u * 1.6)}" rx="${n(u * 0.3)}" fill="${color}"/>`,
        `<text x="${n(mx)}" y="${n(my + u * 0.12)}" font-size="${n(u * 1.1)}" font-weight="600" fill="#fff" text-anchor="middle">${text}</text>`,
      );
    }
  }
  out.push(`</svg>`);
  return out.join("\n");
}
