import { z } from "zod";

/**
 * Datenmodell eines Grundrisses. Alle Maße in Zentimetern.
 * Ursprung oben links, x nach rechts, y nach unten.
 */

export const Point = z.object({ x: z.number(), y: z.number() });

export const ROOM_TYPES = [
  "living",
  "bedroom",
  "kids",
  "kitchen",
  "bath",
  "wc",
  "hallway",
  "storage",
  "balcony",
  "other",
] as const;

export const FURNITURE_TYPES = [
  "bed_double",
  "bed_single",
  "bed_water",
  "nightstand",
  "wardrobe",
  "sofa",
  "sofa_corner",
  "armchair",
  "coffee_table",
  "dining_table",
  "chair",
  "desk",
  "shelf",
  "tv_unit",
  "kitchen_counter",
  "stove",
  "sink",
  "fridge",
  "bathtub",
  "shower",
  "toilet",
  "washbasin",
  "washing_machine",
  "plant",
  "balcony_table",
  "balcony_chair",
  "flower_box",
  "shaft",
  "stairs_straight",
  "stairs_winder_left",
  "stairs_winder_right",
  "tv",
  "rug",
  "floor_lamp",
  "tree",
  "bush",
  "hedge",
] as const;

/** Stile, in denen sich Möbel zeichnen lassen */
export const FURNITURE_LOOKS = ["standard", "wood", "dark", "scandi"] as const;
export type FurnitureLook = (typeof FURNITURE_LOOKS)[number];

/** Nur im Editor: Schriftstil eines Textes. Fehlt ein Wert, gilt der Standard (nicht fett, nicht unterstrichen, mit Kontur). */
export const TextStyle = z.object({ bold: z.boolean().optional(), underline: z.boolean().optional(), outline: z.boolean().optional() });
export type TextStyle = z.infer<typeof TextStyle>;

/** Bodenbeläge, die sich je Raum wählen lassen */
export const FLOOR_KINDS = ["plain", "strip", "planks", "herringbone", "cube", "tiles", "tiles_diagonal", "slabs", "carpet"] as const;
export type FloorKind = (typeof FLOOR_KINDS)[number];

export const Room = z.object({
  style: TextStyle.optional(),
  /** Nur im Editor: Bodenbelag und Deckkraft (0 bis 1). Ohne Angabe Belag nach Raumart, voll deckend. */
  floor: z.object({ kind: z.enum(FLOOR_KINDS).optional(), opacity: z.number().optional() }).optional(),
  /** Nur im Editor, für die Wohnflächenaufstellung: Anrechnung in Prozent. Ohne Angabe 100, bei Balkon und Terrasse 25. */
  share: z.number().optional(),
  /** Nur im Editor: Fläche in m² mit lichter Höhe von 1 bis unter 2 m (zählt zur Hälfte) und unter 1 m (zählt nicht) */
  half: z.number().optional(),
  none: z.number().optional(),
  id: z.string().describe("Eindeutige Kennung, z. B. 'r1'"),
  name: z.string().describe("Beschriftung wie im Plan, z. B. 'Wohnen', 'Küche', 'Bad'"),
  type: z.enum(ROOM_TYPES),
  polygon: z
    .array(Point)
    .describe("Lichte Innenkontur des Raums (ohne Wände), Eckpunkte im Uhrzeigersinn"),
  label: Point.describe("Position der Beschriftung, möglichst auf freier Bodenfläche"),
});

export const Door = z.object({
  /** Nur im Editor: false blendet das Türblatt aus, die Öffnung bleibt als Durchgang. */
  leaf: z.boolean().optional(),
  a: Point.describe("Erster Rand der Türöffnung, auf der Wandachse"),
  b: Point.describe("Zweiter Rand der Türöffnung, auf der Wandachse"),
  width: z
    .number()
    .describe("Breite der Öffnung in cm laut Maßangabe im Plan (z. B. 88.5 bei '88⁵/2.01'). 0, wenn kein Maß lesbar ist."),
  symbol: z
    .enum(["arc", "triangle", "leaf", "none"])
    .describe(
      "Wie die Tür im Plan gezeichnet ist: 'arc' Viertelkreis, 'triangle' Dreieck aus Türblatt und Diagonale, 'leaf' nur ein schräges Türblatt, 'none' nicht eingezeichnet",
    ),
  hinge: z.enum(["a", "b"]).describe("An welchem Rand das Türblatt angeschlagen ist (Bandseite)"),
  swingInto: z.string().describe("id des Raums, in den die Tür aufschlägt"),
  entrance: z.boolean().describe("true für die Wohnungs- bzw. Hauseingangstür"),
  reverse: z
    .boolean()
    .describe("Immer false. Wird nur bei der Nachbearbeitung gesetzt, um die Aufschlagrichtung umzukehren."),
});

export const Window = z.object({
  a: Point.describe("Erster Rand der Fensteröffnung, auf der Wandachse"),
  b: Point.describe("Zweiter Rand der Fensteröffnung, auf der Wandachse"),
  width: z
    .number()
    .describe("Breite der Fensteröffnung in cm laut Maßkette im Plan (z. B. 126). 0, wenn kein Maß lesbar ist."),
  /** Bautiefe schlanker Verglasungen in cm (Wintergarten, Glasfassade). Fehlt sie oder ist sie 0, gilt die normale Laibung. */
  depth: z.number().optional(),
  /** Nur im Editor: Brüstungshöhe in cm für die 3D-Ansicht. Ohne Angabe 90, mit 0 reicht das Fenster bis zum Boden. */
  sill: z.number().optional(),
});

export const Passage = z.object({
  a: Point,
  b: Point,
});

export const Wall = z.object({
  a: Point,
  b: Point,
  thickness: z.number().describe("Wandstärke in cm, üblich 11.5"),
});

export const Furniture = z.object({
  type: z.enum(FURNITURE_TYPES),
  x: z.number().describe("Mittelpunkt x"),
  y: z.number().describe("Mittelpunkt y"),
  w: z.number().describe("Breite vor der Drehung"),
  h: z.number().describe("Tiefe vor der Drehung"),
  rotation: z
    .number()
    .describe("Drehung im Uhrzeigersinn in Grad: 0, 90, 180 oder 270"),
  entry: z
    .number()
    .describe(
      "Nur für gewendelte Treppen: Länge des Antrittsbereichs in cm, der seitlich neben dem Pfosten über die Laufbreite hinausragt (gerade Stufen vor der Wendelung). Sonst 0.",
    ),
  down: z
    .boolean()
    .describe("Nur für Treppen: true, wenn die Treppe von diesem Geschoss nach unten führt. Sonst false."),
  /** Nur im Editor: Möbel mit derselben Nummer gehören zu einer Gruppe. */
  group: z.number().optional(),
  /** Nur im Editor: Anzahl der Züge eines Schornsteins (Typ "shaft") */
  flues: z.number().optional(),
  /** Veraltet, ersetzt durch stair */
  open: z.boolean().optional(),
  /** Nur im Editor: Bauart der Treppe in 3D. Ohne Angabe offene Stufen auf Wangen. */
  stair: z.enum(["stringer", "harp", "concrete", "solid"]).optional(),
  /** Nur im Editor: Dicke der Laufplatte einer Betontreppe in cm */
  slab: z.number().optional(),
  /** Nur im Editor: Geländer der Treppe, links und rechts in Laufrichtung aufwärts. Ohne Angabe an der Pfostenseite. */
  rail: z.enum(["inner", "left", "right", "both", "none"]).optional(),
  /** Nur im Editor: Stil dieses Möbels. Ohne Angabe gilt der Stil des Plans. */
  look: z.enum(FURNITURE_LOOKS).optional(),
  /** Nur im Editor: Höhe des Objekts in cm für die 3D-Ansicht. Ohne Angabe die übliche Höhe der Möbelart. */
  height: z.number().optional(),
  /** Nur im Editor: Größe einer Aussparung in cm (Durchmesser oder Kantenlänge) */
  flueSize: z.number().optional(),
  /** Nur im Editor: Baukörper (Typ "shaft") mit rundem statt rechteckigem Grundriss */
  round: z.boolean().optional(),
  /**
   * Nur im Editor: Schächte eines Baukörpers in einer Reihe. `w` ist der Anteil an der Länge (in cm beim Anlegen),
   * `round` eine runde Öffnung, `d` deren Durchmesser in cm, `ow` und `oh` die lichten Maße einer eckigen Öffnung (entlang der Reihe und quer dazu). Arten: Schornstein, Abluft, Zuluft, Installationsschacht, massiv.
   */
  cells: z
    .array(z.object({ kind: z.enum(["flue", "exhaust", "supply", "install", "solid"]), w: z.number().optional(), round: z.boolean().optional(), d: z.number().optional(), ow: z.number().optional(), oh: z.number().optional() }))
    .optional(),
  /** Nur im Editor: Seite des Baukörpers, entlang der die Schächte liegen. Ohne Angabe die längere. */
  row: z.enum(["w", "h"]).optional(),
  /** Nur im Editor: Aussparung im Baukörper. Ohne Angabe wie früher: mit Zügen rund, sonst eckig. */
  hole: z.enum(["none", "round", "rect"]).optional(),
});

/** Banner mit Maklerlogo auf dem Blatt. Lage und Größe sind Anteile der Seite, Texte Anteile der Bannerhöhe. */
export const Banner = z.object({
  name: z.string(),
  color: z.string(),
  viewBox: z.array(z.number()).length(4),
  /** Inhalt des Logo-SVG ohne das umschließende svg-Element */
  svg: z.string(),
  x: z.number(),
  y: z.number(),
  size: z.number(),
  /** Breite des Farbfeldes als Vielfaches der Höhe, ohne Angabe quadratisch */
  width: z.number().optional(),
  /** Mitte und Höhe des Logos in Anteilen der Bannerhöhe, ohne Angabe mittig im Quadrat */
  logo: z.object({ x: z.number(), y: z.number(), size: z.number() }).optional(),
  texts: z.array(
    z.object({ text: z.string(), x: z.number(), y: z.number(), size: z.number(), color: z.string(), font: z.string() }),
  ),
});
export type Banner = z.infer<typeof Banner>;

/** Standardtext des Hinweises, der bei eingeschalteter Bemaßung erscheint */
export const DIM_NOTE = "Alle Maße und Flächen sind Circa-Angaben ohne Gewähr und nicht zur Maßentnahme geeignet.";

export const FloorPlan = z.object({
  /** Nur im Editor: Hinweis unten rechts. Fehlt er, gilt der Standardtext. */
  note: z.string().optional(),
  /** Nur im Editor: Hinweis zur Bemaßung. Text und Lage (cm) nur, wenn sie vom Standard abweichen. */
  dimNote: z.object({ text: z.string().optional(), x: z.number().optional(), y: z.number().optional() }).optional(),
  /** Nur im Editor: verschobene Lage von Überschrift und Hinweis (cm). Ohne Angabe oben links und unten rechts. */
  titlePos: Point.optional(),
  notePos: Point.optional(),
  /** Nur im Editor: frei platzierte Texte, Lage und Größe in cm */
  texts: z
    .array(z.object({ text: z.string(), x: z.number(), y: z.number(), size: z.number(), color: z.string(), style: TextStyle.optional() }))
    .optional(),
  /** Nur im Editor: Möbelstil für den ganzen Plan */
  look: z.enum(FURNITURE_LOOKS).optional(),
  /** Nur im Editor: Adresse des Objekts und Lage des Plans auf der Karte (rotation = Drehung im Uhrzeigersinn in Grad) */
  site: z.object({ address: z.string(), lat: z.number().optional(), lon: z.number().optional(), rotation: z.number().optional() }).optional(),
  /** Nur im Editor: Himmelsrichtung. north = Richtung von Norden im Plan in Grad, 0 = oben, im Uhrzeigersinn */
  compass: z.object({ north: z.number(), show: z.boolean() }).optional(),
  /** Nur im Editor: optionaler Banner */
  banner: Banner.optional(),
  title: z.string().describe("Überschrift, z. B. 'Erdgeschoss'. Leer, wenn unbekannt."),
  imageBox: z
    .object({ x0: z.number(), y0: z.number(), x1: z.number(), y1: z.number() })
    .describe(
      "Lage der Wohnung im zuletzt übergebenen Bild, als Anteil von Bildbreite und Bildhöhe (0 bis 1): x0/y0 ist die Bildposition des Punkts mit dem kleinsten x und kleinsten y aller Raumpolygone, x1/y1 die des Punkts mit dem größten x und größten y.",
    ),
  imageAnchors: z
    .array(z.object({ x: z.number(), y: z.number(), u: z.number(), v: z.number() }))
    .describe(
      "4 bis 6 Passpunkte: weit auseinanderliegende Raumecken mit ihrer Plankoordinate (x, y in cm) und ihrer Position im zuletzt übergebenen Bild (u, v als Anteil von Bildbreite und Bildhöhe, 0 bis 1).",
    ),
  rooms: z.array(Room),
  doors: z.array(Door),
  windows: z.array(Window),
  passages: z
    .array(Passage)
    .describe("Wandöffnungen ohne Tür zwischen zwei Räumen"),
  walls: z
    .array(Wall)
    .describe(
      "Zusätzliche Wandstücke, die sich nicht aus Lücken zwischen Räumen ergeben, z. B. freistehende Wandscheiben. Meist leer.",
    ),
  furniture: z.array(Furniture),
});

export type Point = z.infer<typeof Point>;
export type Room = z.infer<typeof Room>;
export type Door = z.infer<typeof Door>;
export type Window = z.infer<typeof Window>;
export type Wall = z.infer<typeof Wall>;
export type Passage = z.infer<typeof Passage>;
export type Furniture = z.infer<typeof Furniture>;
export type FloorPlan = z.infer<typeof FloorPlan>;
export type RoomType = (typeof ROOM_TYPES)[number];
export type FurnitureType = (typeof FURNITURE_TYPES)[number];

/**
 * Setzt Türen und Fenster auf ihre im Plan vermaßte Breite: Die Mitte bleibt, die Ränder a und b
 * rücken auf den Abstand "width". Unplausible oder fehlende Maße bleiben unberücksichtigt.
 */
export function applyOpeningWidths(plan: FloorPlan): FloorPlan {
  for (const o of [...plan.doors, ...plan.windows]) {
    const len = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
    if (!len) continue;
    if (!(o.width >= 40 && o.width <= 600)) {
      o.width = Math.round(len * 2) / 2;
      continue;
    }
    const k = o.width / len / 2;
    const m = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
    const d = { x: o.b.x - o.a.x, y: o.b.y - o.a.y };
    o.a = { x: m.x - d.x * k, y: m.y - d.y * k };
    o.b = { x: m.x + d.x * k, y: m.y + d.y * k };
  }
  return plan;
}

/**
 * Ergänzt bei älteren gespeicherten Plänen die Felder, die später hinzugekommen sind,
 * und prüft das Ergebnis.
 */
/**
 * Richtet fast rechtwinklige Wände exakt aus: Kanten von Räumen, Mauern, Türen und Fenster, die
 * höchstens "tolerance" Grad von der Waagerechten oder Senkrechten abweichen, werden genau waagerecht
 * oder senkrecht. Deutlich schräge Wände bleiben, wie sie sind.
 */
export function squareUp(plan: FloorPlan, tolerance = 8): FloorPlan {
  const limit = Math.tan((tolerance * Math.PI) / 180);
  const align = (a: Point, b: Point) => {
    const dx = Math.abs(b.x - a.x);
    const dy = Math.abs(b.y - a.y);
    if (dy && dy <= dx * limit) a.y = b.y = Math.round(((a.y + b.y) / 2) * 2) / 2;
    else if (dx && dx <= dy * limit) a.x = b.x = Math.round(((a.x + b.x) / 2) * 2) / 2;
  };
  for (const room of plan.rooms) {
    // Zwei Durchgänge, damit sich benachbarte Kanten einpendeln
    for (let pass = 0; pass < 2; pass++) {
      room.polygon.forEach((p, i) => align(p, room.polygon[(i + 1) % room.polygon.length]));
    }
  }
  for (const line of [...plan.walls, ...plan.doors, ...plan.windows, ...plan.passages]) align(line.a, line.b);
  return plan;
}

export function upgradePlan(raw: unknown): FloorPlan {
  const p = (raw && typeof raw === "object" ? { ...(raw as Record<string, unknown>) } : {}) as Record<string, any>;
  p.imageBox ??= { x0: 0, y0: 0, x1: 1, y1: 1 };
  p.imageAnchors ??= [];
  p.walls ??= [];
  p.passages ??= [];
  p.doors = (p.doors ?? []).map((d: any) => ({ symbol: "none", reverse: false, entrance: false, width: 0, ...d }));
  p.windows = (p.windows ?? []).map((w: any) => ({ width: 0, ...w }));
  p.furniture = (p.furniture ?? []).map((f: any) => ({ entry: 0, down: false, ...f }));
  return applyOpeningWidths(FloorPlan.parse(p));
}

/** Das Schema für die Erkennung: ohne Felder, die nur der Editor setzt. */
export const RecognizedPlan = FloorPlan.omit({ banner: true, note: true, titlePos: true, notePos: true, dimNote: true, site: true, look: true, texts: true, compass: true }).extend({
  rooms: z.array(Room.omit({ style: true, floor: true, share: true, half: true, none: true })), doors: z.array(Door.omit({ leaf: true })), windows: z.array(
    Window.omit({ sill: true }).extend({
      depth: z
        .number()
        .describe(
          "Bautiefe der Verglasung in cm, wenn das Fenster deutlich schlanker ist als eine gemauerte Fensterlaibung, zum Beispiel Wintergarten, Glasfassade oder Glasschiebewand (üblich 6 bis 12). Bei normalen Fenstern in gemauerten Wänden 0.",
        ),
    }),
  ),
  furniture: z.array(Furniture.omit({ group: true, flues: true, flueSize: true, open: true, look: true, stair: true, slab: true, rail: true, height: true, round: true, hole: true, cells: true, row: true })) });
