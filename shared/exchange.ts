import { polygonArea, wallBlocks } from "./render.ts";
import type { FloorPlan } from "./schema.ts";

type P = { x: number; y: number };

/**
 * Austauschformat für andere Programme (zum Beispiel Floorplan). Alle Maße in cm,
 * Ursprung oben links, x nach rechts, y nach unten. Wände sind eigene Objekte mit
 * Achse und Stärke, Öffnungen liegen mit Mitte, Richtung und Breite in ihrer Wand.
 * `plan` enthält zusätzlich das vollständige Planwandler-Modell, damit nichts verloren geht.
 */
export interface Exchange {
  format: "planwandler-exchange";
  version: 1;
  unit: "cm";
  title: string;
  walls: { id: string; a: P; b: P; thickness: number }[];
  openings: { id: string; kind: "door" | "window" | "passage"; a: P; b: P; width: number; hinge?: "a" | "b"; swingInto?: string; entrance?: boolean; sill?: number }[];
  rooms: { id: string; name: string; type: string; polygon: P[]; area: number }[];
  furniture: { type: string; x: number; y: number; w: number; h: number; rotation: number }[];
  plan: FloorPlan;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export function toExchange(plan: FloorPlan, wallThickness = 30): Exchange {
  // Wandfläche in Rechtecke zerlegen, Öffnungen gehören zur Wand. Jedes Rechteck wird ein Wandstück entlang seiner langen Seite.
  const walls = wallBlocks(plan, wallThickness, 1).map((b, i) => {
    const along = b.w >= b.h;
    const a = along ? { x: b.x, y: b.y + b.h / 2 } : { x: b.x + b.w / 2, y: b.y };
    const e = along ? { x: b.x + b.w, y: b.y + b.h / 2 } : { x: b.x + b.w / 2, y: b.y + b.h };
    return { id: `w${i + 1}`, a: { x: r1(a.x), y: r1(a.y) }, b: { x: r1(e.x), y: r1(e.y) }, thickness: r1(along ? b.h : b.w) };
  });
  const width = (o: { a: P; b: P; width?: number }) => r1(o.width && o.width > 0 ? o.width : Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y));
  const openings: Exchange["openings"] = [
    ...plan.doors.map((d, i) => ({ id: `d${i + 1}`, kind: "door" as const, a: d.a, b: d.b, width: width(d), hinge: d.hinge, swingInto: d.swingInto, entrance: d.entrance })),
    ...plan.windows.map((w, i) => ({ id: `f${i + 1}`, kind: "window" as const, a: w.a, b: w.b, width: width(w), sill: w.sill ?? 90 })),
    ...plan.passages.map((p, i) => ({ id: `p${i + 1}`, kind: "passage" as const, a: p.a, b: p.b, width: width(p) })),
  ];
  return {
    format: "planwandler-exchange",
    version: 1,
    unit: "cm",
    title: plan.title,
    walls,
    openings,
    rooms: plan.rooms.map((r) => ({ id: r.id, name: r.name, type: r.type, polygon: r.polygon, area: Math.round(polygonArea(r.polygon) / 100) / 100 })),
    furniture: plan.furniture.map((f) => ({ type: f.type, x: f.x, y: f.y, w: f.w, h: f.h, rotation: f.rotation })),
    plan,
  };
}
