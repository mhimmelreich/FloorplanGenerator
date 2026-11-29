import { inPolygon, polygonArea } from "./render.ts";
import type { FloorPlan } from "./schema.ts";

/** Eine Zeile der Wohnflächenaufstellung, alle Flächen in m² */
export interface AreaRow {
  id: string;
  name: string;
  /** Grundfläche des Raums zwischen den Wänden */
  floor: number;
  /** Schächte, Pfeiler und Säulen über 0,1 m² Grundfläche */
  bodies: number;
  /** Fläche mit 1 bis unter 2 m Höhe (zählt halb) und unter 1 m (zählt nicht) */
  half: number;
  none: number;
  /** Anrechnung in Prozent */
  share: number;
  /** Anrechenbare Wohnfläche */
  living: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Übliche Anrechnung nach Raumart: Balkon und Terrasse zu einem Viertel, alles andere voll */
export const defaultShare = (type: FloorPlan["rooms"][number]["type"]) => (type === "balcony" ? 25 : 100);

/**
 * Wohnflächenaufstellung in Anlehnung an die Wohnflächenverordnung:
 * Grundfläche abzüglich Schächten, Pfeilern und Säulen über 0,1 m²,
 * Flächen unter Schrägen nach Höhe, Balkone und Terrassen anteilig.
 */
export function livingAreas(plan: FloorPlan): { rows: AreaRow[]; total: number } {
  const rows = plan.rooms.map((room): AreaRow => {
    const floor = polygonArea(room.polygon) / 1e4;
    let bodies = 0;
    for (const f of plan.furniture) {
      if (f.type !== "shaft" || !inPolygon({ x: f.x, y: f.y }, room.polygon)) continue;
      const size = (f.round ? (Math.PI * f.w * f.h) / 4 : f.w * f.h) / 1e4;
      if (size > 0.1) bodies += size;
    }
    const rest = Math.max(0, floor - bodies);
    const none = Math.min(rest, Math.max(0, room.none ?? 0));
    const half = Math.min(rest - none, Math.max(0, room.half ?? 0));
    const share = Math.min(100, Math.max(0, room.share ?? defaultShare(room.type)));
    const living = ((rest - none - half / 2) * share) / 100;
    return { id: room.id, name: room.name, floor: round2(floor), bodies: round2(bodies), half: round2(half), none: round2(none), share, living: round2(living) };
  });
  return { rows, total: round2(rows.reduce((sum, r) => sum + r.living, 0)) };
}
