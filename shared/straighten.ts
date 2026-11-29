import type { FloorPlan } from "./schema.ts";

type P = { x: number; y: number };

/**
 * Zieht einen erkannten Plan gerade: Kanten, die fast waagerecht oder senkrecht liegen,
 * werden es exakt, und Kanten, die fast in einer Flucht liegen, kommen auf dieselbe Linie.
 * Echte Schrägen (mehr als `maxAngle` Grad daneben) bleiben, wie sie sind.
 * Verändert den Plan an Ort und Stelle und liefert die Zahl der verschobenen Koordinaten.
 */
export function straighten(plan: FloorPlan, options: { maxAngle?: number; flush?: number } = {}): number {
  const slope = Math.tan(((options.maxAngle ?? 8) * Math.PI) / 180);
  // Unterhalb der dünnsten üblichen Wand (11,5 cm), damit zwei Seiten einer Wand nie zusammenfallen
  const flush = options.flush ?? 4;

  // Jede Koordinate, die mit anderen auf einer Linie liegen soll, ist ein Eintrag. Verbundene Einträge bekommen denselben Wert.
  type Slot = { get: () => number; set: (v: number) => void; parent: number; weight: number };
  const slots: Record<"x" | "y", Slot[]> = { x: [], y: [] };
  const find = (list: Slot[], i: number): number => (list[i].parent === i ? i : (list[i].parent = find(list, list[i].parent)));
  const union = (list: Slot[], a: number, b: number) => {
    const ra = find(list, a);
    const rb = find(list, b);
    if (ra !== rb) list[ra].parent = rb;
  };
  const slot = (axis: "x" | "y", point: P, weight: number): number => {
    const list = slots[axis];
    list.push({ get: () => point[axis], set: (v) => (point[axis] = v), parent: list.length, weight });
    return list.length - 1;
  };
  /** Verbindet die Enden einer Kante, wenn sie fast achsparallel liegt. Liefert die Einträge für die Fluchten. */
  const edge = (a: P, b: P, weight: number) => {
    const dx = Math.abs(a.x - b.x);
    const dy = Math.abs(a.y - b.y);
    if (dx < 0.01 && dy < 0.01) return;
    const axis = dx <= dy * slope ? "x" : dy <= dx * slope ? "y" : undefined;
    if (!axis) return;
    union(slots[axis], slot(axis, a, weight), slot(axis, b, weight));
  };

  // Räume: Eckpunkte gehören zu zwei Kanten, deshalb je Achse ein gemeinsamer Eintrag pro Ecke
  for (const room of plan.rooms) {
    const n = room.polygon.length;
    const ids = { x: new Map<number, number>(), y: new Map<number, number>() };
    const of = (axis: "x" | "y", i: number) => {
      if (!ids[axis].has(i)) ids[axis].set(i, slot(axis, room.polygon[i], 1));
      return ids[axis].get(i)!;
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const a = room.polygon[i];
      const b = room.polygon[j];
      const dx = Math.abs(a.x - b.x);
      const dy = Math.abs(a.y - b.y);
      if (dx < 0.01 && dy < 0.01) continue;
      // Lange Kanten bestimmen die Lage stärker als kurze
      const weight = Math.max(1, Math.hypot(dx, dy));
      const axis = dx <= dy * slope ? "x" : dy <= dx * slope ? "y" : undefined;
      if (!axis) continue;
      const sa = of(axis, i);
      const sb = of(axis, j);
      slots[axis][sa].weight += weight;
      slots[axis][sb].weight += weight;
      union(slots[axis], sa, sb);
    }
  }
  const roomSlots = { x: slots.x.length, y: slots.y.length };
  for (const wall of plan.walls) edge(wall.a, wall.b, Math.hypot(wall.a.x - wall.b.x, wall.a.y - wall.b.y));
  // Öffnungen liegen auf der Wandachse: nur in sich gerade ziehen, sie bestimmen keine Flucht
  const openings = [...plan.doors, ...plan.windows, ...plan.passages];
  const wallSlots = { x: slots.x.length, y: slots.y.length };
  for (const o of openings) edge(o.a, o.b, 1);

  let moved = 0;
  for (const axis of ["x", "y"] as const) {
    const list = slots[axis];
    // Fluchten: Gruppen von Raumkanten und Wänden, deren Lage fast gleich ist, fallen zusammen
    const groups = new Map<number, { sum: number; weight: number }>();
    const collect = () => {
      groups.clear();
      list.forEach((s, i) => {
        const root = find(list, i);
        const g = groups.get(root) ?? { sum: 0, weight: 0 };
        g.sum += s.get() * s.weight;
        g.weight += s.weight;
        groups.set(root, g);
      });
    };
    collect();
    const lines = [...groups.entries()]
      .filter(([root]) => root < wallSlots[axis] && [...list.keys()].some((i) => i < wallSlots[axis] && find(list, i) === root))
      .map(([root, g]) => ({ root, at: g.sum / g.weight }))
      .sort((a, b) => a.at - b.at);
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].at - lines[i - 1].at <= flush) {
        union(list, lines[i].root, lines[i - 1].root);
        // Kette nicht wandern lassen: Die nächste Linie misst sich an der ersten der Gruppe
        lines[i].at = lines[i - 1].at;
      }
    }
    collect();
    list.forEach((s, i) => {
      const g = groups.get(find(list, i))!;
      const value = Math.round((g.sum / g.weight) * 10) / 10;
      if (Math.abs(s.get() - value) > 0.001) {
        s.set(value);
        if (i < roomSlots[axis]) moved++;
      }
    });
  }
  return moved;
}
