import type { Furniture, FurnitureLook } from "./schema.ts";

/**
 * Eigene, prozedural gezeichnete Möbelsymbole (Draufsicht).
 * Jedes Symbol wird in einer lokalen Box gezeichnet, deren Mittelpunkt im
 * Ursprung liegt: x von -w/2 bis w/2, y von -h/2 bis h/2.
 * Bei Drehung 0 zeigt die "Wandseite" (Kopfteil, Rückenlehne, Spülkasten)
 * nach oben.
 */

export const WALL_COLOR = "#a39b9c";

const n = (v: number) => Math.round(v * 100) / 100;

function rect(
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  extra = "",
  rx = 0,
): string {
  return `<rect x="${n(x)}" y="${n(y)}" width="${n(Math.max(w, 0))}" height="${n(Math.max(h, 0))}"${
    rx ? ` rx="${n(rx)}"` : ""
  } fill="${fill}" ${extra}/>`;
}

const LINE = `stroke="#b9b6b0" stroke-width="0.8"`;
const SOFT = `stroke="#cfccc6" stroke-width="0.8"`;

type Draw = (w: number, h: number, f?: Furniture) => string;

/** Lage der Schächte eines Baukörpers entlang ihrer Reihe: Anfang und Ende je Schacht, von der Mitte aus gemessen. */
export function shaftSpans(f: Pick<Furniture, "w" | "h" | "cells" | "row">): { along: boolean; spans: [number, number][] } {
  const cells = f.cells ?? [];
  const along = (f.row ?? (f.w >= f.h ? "w" : "h")) === "w";
  const length = along ? f.w : f.h;
  const share = cells.map((c) => (c.w && c.w > 0 ? c.w : 0));
  const known = share.filter((v) => v > 0);
  const fallback = known.length ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  const parts = share.map((v) => v || fallback);
  const sum = parts.reduce((a, b) => a + b, 0) || 1;
  let at = -length / 2;
  const spans = parts.map((v) => {
    const from = at;
    at += (v / sum) * length;
    return [from, at] as [number, number];
  });
  return { along, spans };
}

/** Lichte Öffnung eines Schachts im Baukörper, um den Mittelpunkt des Baukörpers, in cm */
export type ShaftOpening = { kind: NonNullable<Furniture["cells"]>[number]["kind"]; cx: number; cy: number } & ({ r: number } | { x0: number; y0: number; x1: number; y1: number });

/** Die Öffnungen aller Schächte eines Baukörpers. Massive Teile und zu schmale Schächte haben keine. */
export function shaftOpenings(w: number, h: number, f: Pick<Furniture, "cells" | "row" | "round">): ShaftOpening[] {
  const cells = f.cells ?? [];
  const { along, spans } = shaftSpans({ ...f, w, h });
  const depth = along ? h : w;
  const single = cells.length === 1;
  const out: ShaftOpening[] = [];
  cells.forEach((cell, i) => {
    if (cell.kind === "solid") return;
    const [from, to] = spans[i];
    const t = Math.min(5, Math.max(2.5, Math.min(to - from, depth) * 0.16));
    // Wand zum Nachbarschacht nur halb, damit sie zusammen so dick ist wie außen
    const a0 = from + (i === 0 ? t : t / 2);
    const a1 = to - (i === cells.length - 1 ? t : t / 2);
    let x0 = along ? a0 : -depth / 2 + t;
    let x1 = along ? a1 : depth / 2 - t;
    let y0 = along ? -depth / 2 + t : a0;
    let y1 = along ? depth / 2 - t : a1;
    if (x1 - x0 < 1 || y1 - y0 < 1) return;
    const cx = (x0 + x1) / 2;
    const cy = (y0 + y1) / 2;
    if (cell.round || (f.round && single)) {
      // Durchmesser nach Angabe, höchstens so groß, dass ringsum noch 1 cm Wand bleibt
      const most = Math.min(to - from, depth) / 2 - 1;
      const r = cell.d && cell.d > 0 ? Math.max(1, Math.min(cell.d / 2, most)) : Math.min(x1 - x0, y1 - y0) / 2;
      out.push({ kind: cell.kind, cx, cy, r });
    } else {
      // Lichte Maße nach Angabe, höchstens so groß, dass ringsum noch 1 cm Wand bleibt
      const la = cell.ow && cell.ow > 0 ? Math.max(1, Math.min(cell.ow, to - from - 2)) : undefined;
      const lc = cell.oh && cell.oh > 0 ? Math.max(1, Math.min(cell.oh, depth - 2)) : undefined;
      const [lx, ly] = along ? [la, lc] : [lc, la];
      if (lx) [x0, x1] = [cx - lx / 2, cx + lx / 2];
      if (ly) [y0, y1] = [cy - ly / 2, cy + ly / 2];
      out.push({ kind: cell.kind, cx, cy, x0, y0, x1, y1 });
    }
  });
  return out;
}

/**
 * Baukörper mit Schächten in der Draufsicht. Zeichen wie in Bauplänen üblich: Schornstein mit halb
 * geschwärzter Öffnung, Abluft mit einer Diagonale, Zuluft mit Kreuz, Installationsschacht als freie Öffnung.
 */
function shaftCells(w: number, h: number, f: Furniture): string {
  const ink = "#3a3a3a";
  const line = `stroke="${ink}" stroke-width="1"`;
  let s = f.round && f.cells!.length === 1 ? `<ellipse cx="0" cy="0" rx="${n(w / 2)}" ry="${n(h / 2)}" fill="${WALL_COLOR}"/>` : rect(-w / 2, -h / 2, w, h, WALL_COLOR);
  for (const o of shaftOpenings(w, h, f)) {
    const { cx, cy, kind } = o;
    if ("r" in o) {
      const r = o.r;
      const k = r * Math.SQRT1_2;
      s += `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="#ffffff" ${line}/>`;
      if (kind === "flue") s += `<path d="M${n(cx - k)} ${n(cy - k)}A${n(r)} ${n(r)} 0 0 0 ${n(cx + k)} ${n(cy + k)}Z" fill="${ink}"/>`;
      if (kind === "exhaust" || kind === "supply") s += `<path d="M${n(cx - k)} ${n(cy + k)}L${n(cx + k)} ${n(cy - k)}" ${line} fill="none"/>`;
      if (kind === "supply") s += `<path d="M${n(cx - k)} ${n(cy - k)}L${n(cx + k)} ${n(cy + k)}" ${line} fill="none"/>`;
    } else {
      const { x0, y0, x1, y1 } = o;
      s += rect(x0, y0, x1 - x0, y1 - y0, "#ffffff", ` ${line}`);
      if (kind === "flue") s += `<path d="M${n(x0)} ${n(y0)}L${n(x0)} ${n(y1)}L${n(x1)} ${n(y1)}Z" fill="${ink}"/>`;
      if (kind === "exhaust" || kind === "supply") s += `<path d="M${n(x0)} ${n(y1)}L${n(x1)} ${n(y0)}" ${line} fill="none"/>`;
      if (kind === "supply") s += `<path d="M${n(x0)} ${n(y0)}L${n(x1)} ${n(y1)}" ${line} fill="none"/>`;
    }
  }
  return s;
}

const STEP = `stroke="#8d8a86" stroke-width="1.6" fill="none"`;
const STEP_CUT = `stroke="#8d8a86" stroke-width="1.6" fill="none" stroke-dasharray="9 6"`;
const RAIL = `stroke="#6b6462" stroke-width="3.2" fill="none" stroke-linecap="square"`;

/**
 * Treppe in Draufsicht. Bei Drehung 0 steigt sie nach oben (kleineres y), das untere Ende liegt unten.
 * Führt sie aufwärts, ist der Teil oberhalb der Schnittlinie gestrichelt. Führt sie abwärts, sieht
 * man sie ganz, und der Pfeil zeigt vom oberen Ende hinunter.
 * `winder`: Das untere Ende liegt seitlich rechts, die ersten Stufen sind um den Pfosten gewendelt.
 * `entry` verlängert diesen Antritt um gerade Stufen, die rechts über die Laufbreite hinausragen.
 */
const START = `fill="#f4f2ee" stroke="#8d8a86" stroke-width="1.6"`;
const stairs =
  (winder: boolean, mirror = false): Draw =>
  (w, h, f) => {
    const l = -w / 2;
    const r = w / 2;
    const t = -h / 2;
    const b = h / 2;
    const down = !!f?.down;
    const entry = winder ? Math.max(0, f?.entry ?? 0) : 0;
    // Unterkante des geraden Laufs: bei der gewendelten Treppe beginnt er über dem Wendelquadrat
    const base = winder ? Math.max(t + 40, b - w) : b;
    const run = base - t;
    const count = Math.max(3, Math.round(run / 27));
    const tread = run / count;
    const cut = down ? count : Math.max(1, Math.round(count * 0.45));
    const cutY = base - cut * tread;
    const UP = down ? STEP : STEP_CUT;
    let s = `<path d="M${n(l)} ${n(t)}H${n(r)}V${n(winder ? base : b)}${winder ? `H${n(r + entry)}V${n(b)}` : ""}H${n(l)}Z" fill="#ebe7df" fill-opacity="0.55"/>`;
    // Durchgezogener unterer Teil
    s += `<path d="M${n(l)} ${n(cutY)}V${n(b)}H${n(r + entry)}V${n(winder ? base : cutY)}" ${STEP}/>`;
    for (let i = winder ? 0 : 1; i <= Math.min(cut, count - 1); i++) {
      const y = base - i * tread;
      s += `<line x1="${n(l)}" y1="${n(y)}" x2="${n(r)}" y2="${n(y)}" ${STEP}/>`;
    }
    // Teil oberhalb der Schnittlinie
    s += `<path d="M${n(l)} ${n(cutY)}V${n(t)}H${n(r)}V${n(cutY)}" ${UP}/>`;
    for (let i = cut + 1; i < count; i++) {
      const y = base - i * tread;
      s += `<line x1="${n(l)}" y1="${n(y)}" x2="${n(r)}" y2="${n(y)}" ${UP}/>`;
    }
    // Lauflinie: Punkte von unten (Antritt) nach oben
    const topY = t + tread * 0.9;
    let cx = 0;
    let lower: string;
    let start: [number, number];
    if (winder) {
      // Wendelstufen fächern vom Pfosten (rechts, Unterkante des geraden Laufs) zur Außenkante auf
      const side = b - base;
      const fans = 5;
      for (let i = entry ? 0 : 1; i < fans; i++) {
        const a = ((i * 90) / fans) * (Math.PI / 180); // 0 = senkrecht nach unten, 90 = nach links
        const dx = -Math.sin(a);
        const dy = Math.cos(a);
        const k = Math.min(dx ? w / -dx : Infinity, dy ? side / dy : Infinity);
        s += `<line x1="${n(r)}" y1="${n(base)}" x2="${n(r + dx * k)}" y2="${n(base + dy * k)}" ${STEP}/>`;
      }
      // Gerade Stufen des Antrittsbereichs
      const steps = Math.round(entry / 27);
      for (let i = 1; i < steps; i++) {
        const x = r + (i * entry) / steps;
        s += `<line x1="${n(x)}" y1="${n(base)}" x2="${n(x)}" y2="${n(b)}" ${STEP}/>`;
      }
      const rad = Math.min(w, side) / 2;
      cx = r - rad;
      // Die Lauflinie beginnt auf der Vorderkante der Antrittsstufe
      start = [r + entry, base + rad];
      lower = `M${n(start[0])} ${n(start[1])}H${n(r)}A${n(rad)} ${n(rad)} 0 0 1 ${n(cx)} ${n(base)}`;
      s += `<path d="M${n(r)} ${n(cutY)}V${n(base)}${entry ? `H${n(r + entry)}` : ""}" ${RAIL}/>`;
      s += `<circle cx="${n(r + entry)}" cy="${n(base)}" r="4.5" fill="#f4f2ee" stroke="#6b6462" stroke-width="2"/>`;
    } else {
      start = [0, b];
      lower = `M0 ${n(start[1])}`;
    }
    s += `<path d="${lower}L${n(cx)} ${n(cutY)}" ${STEP}/>`;
    if (!down) s += `<path d="M${n(cx)} ${n(cutY)}V${n(topY)}" ${STEP_CUT}/>`;
    if (down) {
      // Abwärts: Start oben, Pfeilspitze am unteren Ende
      s += `<circle cx="${n(cx)}" cy="${n(topY)}" r="5" ${START}/>`;
      s += winder
        ? `<path d="M${n(start[0] - 9)} ${n(start[1] - 7)}L${n(start[0])} ${n(start[1])}L${n(start[0] - 9)} ${n(start[1] + 7)}" ${STEP}/>`
        : `<path d="M-7 ${n(start[1] - 9)}L0 ${n(start[1])}L7 ${n(start[1] - 9)}" ${STEP}/>`;
    } else {
      // Normgerecht: offener Kreis auf der Vorderkante der untersten Stufe
      s += `<circle cx="${n(start[0])}" cy="${n(start[1])}" r="5" ${START}/>`;
      s += `<path d="M${n(cx - 7)} ${n(topY + 9)}L${n(cx)} ${n(topY)}L${n(cx + 7)} ${n(topY + 9)}" ${STEP}/>`;
    }
    return mirror ? `<g transform="scale(-1 1)">${s}</g>` : s;
  };

const bed =
  (pillows: number, water = false): Draw =>
  (w, h) => {
    const x = -w / 2;
    const y = -h / 2;
    const f = water ? 11 : 6;
    const pw = (w - 2 * f - 6 * (pillows + 1)) / pillows;
    const ph = Math.min(h * 0.17, 45);
    // Wasserbett: breiter, gepolsterter dunkler Rahmen um die Matratze
    let s = rect(x, y, w, h, water ? "url(#fp-softside)" : "url(#fp-wood)", "", water ? 7 : 3);
    s += rect(x + f, y + f, w - 2 * f, h - 2 * f, water ? "#eef4f8" : "#fbfbfa", SOFT, water ? 6 : 3);
    for (let i = 0; i < pillows; i++) {
      s += rect(x + f + 6 + i * (pw + 6), y + f + 5, pw, ph, "url(#fp-pillow)", SOFT, 5);
    }
    const by = y + f + ph + 12;
    s += rect(x + f, by, w - 2 * f, h / 2 - f - by, "url(#fp-sheet)", SOFT, 3);
    s += rect(x + f - 3, by, w - 2 * f + 6, Math.min(24, h * 0.11), "url(#fp-fold)", SOFT, 3);
    return s;
  };

const seat =
  (minCushion: number): Draw =>
  (w, h) => {
    const x = -w / 2;
    const y = -h / 2;
    const arm = Math.min(14, w * 0.14);
    const back = Math.min(22, h * 0.28);
    const count = Math.max(1, Math.round((w - 2 * arm) / minCushion));
    const cw = (w - 2 * arm) / count;
    let s = rect(x, y, w, h, "#c3c6c9", "", 7);
    s += rect(x + 1.5, y + 1.5, w - 3, back, "url(#fp-back)", "", 6);
    for (let i = 0; i < count; i++) {
      s += rect(
        x + arm + i * cw + 1,
        y + back + 1,
        cw - 2,
        h - back - 4,
        "url(#fp-cushion)",
        `stroke="#b4b7ba" stroke-width="0.7"`,
        6,
      );
    }
    s += rect(x + 1.5, y + back * 0.5, arm - 1.5, h - back * 0.5 - 2, "url(#fp-cushion)", `stroke="#b4b7ba" stroke-width="0.7"`, 5);
    s += rect(x + w - arm, y + back * 0.5, arm - 1.5, h - back * 0.5 - 2, "url(#fp-cushion)", `stroke="#b4b7ba" stroke-width="0.7"`, 5);
    return s;
  };

/** Ecksofa: langer Schenkel oben, kurzer Schenkel rechts nach unten; Lehnen oben und rechts. */
const cornerSofa: Draw = (w, h) => {
  const x = -w / 2;
  const y = -h / 2;
  const d = Math.min(95, Math.min(w, h) * 0.5);
  const back = Math.min(22, d * 0.26);
  const arm = Math.min(14, d * 0.16);
  const edge = `stroke="#b4b7ba" stroke-width="0.7"`;
  let s = rect(x, y, w, d, "#c3c6c9", "", 7) + rect(x + w - d, y, d, h, "#c3c6c9", "", 7);
  s += rect(x + 1.5, y + 1.5, w - 3, back, "url(#fp-back)", "", 6);
  s += rect(x + w - back - 1.5, y + 1.5, back, h - 3, "url(#fp-back)", "", 6);
  const topLen = w - d - arm;
  const nTop = Math.max(1, Math.round(topLen / 75));
  for (let i = 0; i < nTop; i++) {
    s += rect(x + arm + (i * topLen) / nTop + 1, y + back + 1, topLen / nTop - 2, d - back - 4, "url(#fp-cushion)", edge, 6);
  }
  // Eckpolster
  s += rect(x + w - d + 1, y + back + 1, d - back - 3, d - back - 4, "url(#fp-cushion)", edge, 6);
  const sideLen = h - d - arm;
  const nSide = Math.max(1, Math.round(sideLen / 75));
  for (let i = 0; i < nSide; i++) {
    s += rect(x + w - d + 3, y + d + (i * sideLen) / nSide + 1, d - back - 5, sideLen / nSide - 2, "url(#fp-cushion)", edge, 6);
  }
  s += rect(x + 1.5, y + back * 0.5, arm - 1.5, d - back * 0.5 - 2, "url(#fp-cushion)", edge, 5);
  s += rect(x + w - d + 2, y + h - arm, d - back * 0.5 - 3, arm - 1.5, "url(#fp-cushion)", edge, 5);
  return s;
};

const table: Draw = (w, h) =>
  rect(-w / 2, -h / 2, w, h, "#fdfdfc", `stroke="#d2a273" stroke-width="2"`, 2);

/** Weißer Korpus mit Teilungslinien entlang der langen Seite. */
const cabinet =
  (module: number): Draw =>
  (w, h) => {
    let s = rect(-w / 2, -h / 2, w, h, "#fcfcfb", LINE);
    const along = w >= h;
    const len = along ? w : h;
    const count = Math.max(1, Math.round(len / module));
    for (let i = 1; i < count; i++) {
      const p = -len / 2 + (i * len) / count;
      s += along
        ? `<line x1="${n(p)}" y1="${n(-h / 2)}" x2="${n(p)}" y2="${n(h / 2)}" ${SOFT}/>`
        : `<line x1="${n(-w / 2)}" y1="${n(p)}" x2="${n(w / 2)}" y2="${n(p)}" ${SOFT}/>`;
    }
    return s;
  };

const DRAW: Record<Furniture["type"], Draw> = {
  bed_double: bed(2),
  bed_single: bed(1),
  bed_water: bed(2, true),
  nightstand: (w, h) => rect(-w / 2, -h / 2, w, h, "#fcfcfb", LINE, 1.5),
  wardrobe: cabinet(95),
  shelf: cabinet(90),
  kitchen_counter: cabinet(60),
  sofa: seat(70),
  sofa_corner: cornerSofa,
  armchair: seat(200),
  coffee_table: table,
  dining_table: table,
  desk: (w, h) => rect(-w / 2, -h / 2, w, h, "url(#fp-wood)", "", 2),
  chair: (w, h) => {
    const x = -w / 2;
    const y = -h / 2;
    return (
      rect(x, y + h * 0.12, w, h * 0.88, "#d5463d", "", 6) +
      rect(x - 1, y, w + 2, h * 0.24, "#8f9498", "", 4)
    );
  },
  tv_unit: (w, h) =>
    rect(-w / 2, -h / 2, w, h, "#fcfcfb", LINE, 2) +
    rect(-w * 0.36, h / 2 - Math.min(h * 0.35, 9), w * 0.72, Math.min(h * 0.22, 5), "#2f3133", "", 1),
  stove: (w, h) => {
    const r = Math.min(w, h) * 0.17;
    let s = rect(-w / 2 + 2, -h / 2 + 2, w - 4, h - 4, "#2c2d2f", "", 3);
    for (const [cx, cy] of [
      [-0.22, -0.22],
      [0.22, -0.22],
      [-0.22, 0.22],
      [0.22, 0.22],
    ]) {
      s += `<circle cx="${n(cx * w)}" cy="${n(cy * h)}" r="${n(r)}" fill="none" stroke="#77797c" stroke-width="1"/>`;
    }
    return s;
  },
  sink: (w, h) => {
    const along = h >= w;
    const bw = along ? w - 14 : w * 0.5;
    const bh = along ? h * 0.5 : h - 14;
    const bx = along ? -bw / 2 : -w / 2 + 6;
    const by = along ? -h / 2 + 6 : -bh / 2;
    return (
      rect(-w / 2 + 2, -h / 2 + 2, w - 4, h - 4, "url(#fp-steel)", `stroke="#9a9c9f" stroke-width="0.8"`, 3) +
      rect(bx, by, bw, bh, "#c9ccce", `stroke="#8d9093" stroke-width="0.8"`, 5) +
      `<circle cx="${n(bx + bw / 2)}" cy="${n(by + bh / 2)}" r="2.2" fill="#6f7275"/>`
    );
  },
  fridge: (w, h) =>
    rect(-w / 2, -h / 2, w, h, "#fcfcfb", LINE, 2) +
    rect(-w / 2 + 4, -h / 2 + 4, w - 8, h - 8, "#f1f2f3", SOFT, 2),
  bathtub: (w, h) => {
    const along = w >= h;
    const tx = along ? -w / 2 + 11 : 0;
    const ty = along ? 0 : -h / 2 + 11;
    return (
      rect(-w / 2, -h / 2, w, h, "#fdfdfd", LINE, 4) +
      rect(-w / 2 + 6, -h / 2 + 6, w - 12, h - 12, "url(#fp-basin)", `stroke="#d4d6d8" stroke-width="0.8"`, 16) +
      `<circle cx="${n(tx)}" cy="${n(ty)}" r="3" fill="#a9acaf"/>`
    );
  },
  shower: (w, h) =>
    rect(-w / 2, -h / 2, w, h, "#fdfdfd", LINE, 2) +
    `<path d="M${n(-w / 2)} ${n(-h / 2)}L${n(w / 2)} ${n(h / 2)}M${n(w / 2)} ${n(-h / 2)}L${n(-w / 2)} ${n(h / 2)}" ${SOFT} fill="none"/>` +
    `<circle r="4" fill="#c4c7ca"/>`,
  toilet: (w, h) => {
    const tank = h * 0.3;
    return (
      `<ellipse cx="0" cy="${n(-h / 2 + tank + (h - tank) / 2 - 2)}" rx="${n(w * 0.46)}" ry="${n((h - tank) / 2 + 2)}" fill="url(#fp-basin)" stroke="#c9cbce" stroke-width="0.8"/>` +
      `<ellipse cx="0" cy="${n(-h / 2 + tank + (h - tank) / 2)}" rx="${n(w * 0.3)}" ry="${n((h - tank) / 2 - 5)}" fill="#fdfdfd" stroke="#d9dbdd" stroke-width="0.6"/>` +
      rect(-w / 2, -h / 2, w, tank, "#fdfdfd", LINE, 3)
    );
  },
  washbasin: (w, h) =>
    rect(-w / 2, -h / 2, w, h, "#fdfdfd", LINE, Math.min(w, h) * 0.3) +
    `<ellipse cx="0" cy="${n(h * 0.06)}" rx="${n(w * 0.36)}" ry="${n(h * 0.3)}" fill="url(#fp-basin)" stroke="#d4d6d8" stroke-width="0.7"/>` +
    rect(-1.5, -h / 2 + 3, 3, h * 0.26, "#a9acaf", "", 1.5),
  washing_machine: (w, h) =>
    rect(-w / 2, -h / 2, w, h, "#fcfcfb", LINE, 2) +
    `<circle r="${n(Math.min(w, h) * 0.3)}" fill="#e3e6e8" stroke="#b9bcbf" stroke-width="1"/>`,
  tv: (w, h) =>
    rect(-w / 2, -h / 2, w, h, "#2f3133", "", Math.min(2, h / 2)) + rect(-w / 2 + 3, h / 2 - Math.min(2, h * 0.3), w - 6, Math.min(1.2, h * 0.2), "#7d8a94", "", 0.5),
  rug: (w, h) =>
    rect(-w / 2, -h / 2, w, h, "#cdbfae", "#b3a593", 3) +
    `<rect x="${n(-w / 2 + 8)}" y="${n(-h / 2 + 8)}" width="${n(Math.max(1, w - 16))}" height="${n(Math.max(1, h - 16))}" fill="none" stroke="#e6dccd" stroke-width="2.5" rx="2"/>`,
  floor_lamp: (w, h) => {
    const r = Math.min(w, h) / 2;
    return `<circle r="${n(r)}" fill="#f4ead0" stroke="#cdbf9c" stroke-width="1"/><circle r="${n(r * 0.3)}" fill="#fff8e4" stroke="#cdbf9c" stroke-width="0.8"/>`;
  },
  tree: (w, h) => {
    const r = Math.min(w, h) / 2;
    let s = `<circle r="${n(r)}" fill="#5fa24a" fill-opacity="0.55"/>`;
    for (let i = 0; i < 7; i++) {
      const a = (i * 2 * Math.PI) / 7;
      s += `<circle cx="${n(Math.cos(a) * r * 0.52)}" cy="${n(Math.sin(a) * r * 0.52)}" r="${n(r * 0.44)}" fill="${i % 2 ? "#4e9a3d" : "#6db356"}" fill-opacity="0.6"/>`;
    }
    return s + `<circle r="${n(r * 0.42)}" fill="#7dc45f" fill-opacity="0.7"/><circle r="${n(Math.max(4, r * 0.09))}" fill="#7a5632"/>`;
  },
  bush: (w, h) => {
    const r = Math.min(w, h) / 2;
    let s = "";
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      s += `<circle cx="${n(Math.cos(a) * r * 0.45)}" cy="${n(Math.sin(a) * r * 0.45)}" r="${n(r * 0.55)}" fill="${i % 2 ? "#4e9a3d" : "#3f8a33"}"/>`;
    }
    return s + `<circle r="${n(r * 0.5)}" fill="#6db356"/>`;
  },
  hedge: (w, h) => {
    let s = rect(-w / 2, -h / 2, w, h, "#4e9a3d", "#3a7d2e", Math.min(w, h) / 2.5);
    const count = Math.max(2, Math.round(w / Math.max(20, h * 0.8)));
    for (let i = 0; i < count; i++) s += `<circle cx="${n(-w / 2 + ((i + 0.5) * w) / count)}" cy="0" r="${n(Math.min(h, w / count) * 0.3)}" fill="#6db356"/>`;
    return s;
  },
  plant: (w, h) => {
    const r = Math.min(w, h) / 2;
    let s = "";
    for (let i = 0; i < 9; i++) {
      const a = (i * 360) / 9;
      s += `<ellipse cx="0" cy="${n(-r * 0.52)}" rx="${n(r * 0.24)}" ry="${n(r * 0.5)}" fill="${
        i % 2 ? "#4e9a3d" : "#3a7d2e"
      }" transform="rotate(${a})"/>`;
    }
    for (let i = 0; i < 6; i++) {
      s += `<ellipse cx="0" cy="${n(-r * 0.28)}" rx="${n(r * 0.16)}" ry="${n(r * 0.3)}" fill="#7dc45f" transform="rotate(${i * 60 + 20})"/>`;
    }
    return s;
  },
  balcony_table: (w, h) =>
    `<ellipse rx="${n(w / 2)}" ry="${n(h / 2)}" fill="#8f9193" stroke="#7b7d7f" stroke-width="0.8"/>`,
  balcony_chair: (w, h) => {
    let s = rect(-w / 2, -h / 2, w, h, "#7f8284", "", 6);
    s += rect(-w / 2 + 4, -h / 2 + h * 0.2, w - 8, h * 0.72, "#9a9d9f", "", 4);
    for (let i = 1; i < 4; i++) {
      const lx = -w / 2 + 4 + (i * (w - 8)) / 4;
      s += `<line x1="${n(lx)}" y1="${n(-h / 2 + h * 0.24)}" x2="${n(lx)}" y2="${n(h / 2 - h * 0.12)}" stroke="#6f7274" stroke-width="1"/>`;
    }
    return s;
  },
  flower_box: (w, h) => {
    const along = w >= h;
    const len = along ? w : h;
    const r = Math.min(w, h) * 0.55;
    const count = Math.max(2, Math.round(len / (r * 1.3)));
    let s = rect(-w / 2, -h / 2, w, h, "#6b4a35", "", 2);
    for (let i = 0; i < count; i++) {
      const p = -len / 2 + ((i + 0.5) * len) / count;
      const cx = along ? p : 0;
      const cy = along ? 0 : p;
      s += `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${i % 2 ? "#2f7a34" : "#c2264b"}"/>`;
      s += `<circle cx="${n(cx + r * 0.3)}" cy="${n(cy - r * 0.2)}" r="${n(r * 0.45)}" fill="${i % 2 ? "#c2264b" : "#e2557a"}"/>`;
    }
    return s;
  },
  stairs_straight: stairs(false),
  stairs_winder_right: stairs(true),
  stairs_winder_left: stairs(true, true),
  shaft: (w, h, f) => {
    if (f?.cells?.length) return shaftCells(w, h, f);
    // Baukörper: Rechteck oder Kreis in Wandfarbe, wahlweise mit runden oder eckigen Aussparungen in einer Reihe
    const count = Math.max(1, Math.round(f?.flues ?? 0));
    const hole = f?.hole ?? ((f?.flues ?? 0) >= 1 ? "round" : "rect");
    const body = f?.round
      ? `<ellipse cx="0" cy="0" rx="${n(w / 2)}" ry="${n(h / 2)}" fill="${WALL_COLOR}"/>`
      : rect(-w / 2, -h / 2, w, h, WALL_COLOR);
    if (hole === "none") return body;
    const along = w >= h;
    const cell = (along ? w : h) / count;
    const fit = Math.min(cell, along ? h : w);
    // Ohne Angabe wie bisher: runde Züge zwei Drittel, die eckige Aussparung gut 40 % der Breite
    const size = f?.flueSize ? Math.min(f.flueSize, fit - 2) : fit * (hole === "round" ? 0.66 : f?.round ? 0.5 : 0.42);
    let s = body;
    for (let i = 0; i < count; i++) {
      const c = -(along ? w : h) / 2 + cell * (i + 0.5);
      const cx = along ? c : 0;
      const cy = along ? 0 : c;
      s +=
        hole === "round"
          ? `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(size / 2)}" fill="#ffffff" stroke="#6b6462" stroke-width="1.2"/>`
          : rect(cx - size / 2, cy - size / 2, size, size, "#ffffff");
    }
    return s;
  },
};

/** Symbole, die flach am Boden liegen bzw. zur Wand gehören und keinen Schatten werfen. */
const FLAT = new Set<Furniture["type"]>(["rug", "shaft", "stairs_straight", "stairs_winder_left", "stairs_winder_right"]);

/** Möbel, deren Aussehen sich mit dem Stil ändert */
export const STYLED = new Set<Furniture["type"]>([
  "bed_double", "bed_single", "bed_water", "nightstand", "wardrobe", "shelf", "kitchen_counter", "sofa", "sofa_corner",
  "armchair", "coffee_table", "dining_table", "desk", "chair", "tv_unit",
]);

/** Je Stil: Farbe im Standard → Farbe im Stil */
const LOOKS: Record<Exclude<FurnitureLook, "standard">, Record<string, string>> = {
  wood: {
    "#fcfcfb": "#e2c79c", "#fdfdfc": "#d9b98a", "#d2a273": "#a9814f", "#b9b6b0": "#b08d5e", "#cfccc6": "#c4a273",
    "#c3c6c9": "#b7a48c", "#b3b6b9": "#a8947a", "#c9cccf": "#bfad94", "#e3e5e7": "#e6dccb", "#cdd0d2": "#d3c5ae",
    "#b4b7ba": "#a8977f", "#d5463d": "#8a5a3a", "#8f9498": "#6e4a30",
  },
  dark: {
    "#fcfcfb": "#4b4f55", "#fdfdfc": "#3f4247", "#d2a273": "#2b2d30", "#b9b6b0": "#2f3236", "#cfccc6": "#62666c",
    "#c3c6c9": "#55595f", "#b3b6b9": "#474b50", "#c9cccf": "#5a5e64", "#e3e5e7": "#7b8087", "#cdd0d2": "#696e75",
    "#b4b7ba": "#4a4e53", "#d5463d": "#2f3133", "#8f9498": "#1f2022", "#cf9458": "#6b4a30", "#b9793f": "#523622",
  },
  scandi: {
    "#fdfdfc": "#ecd9b8", "#d2a273": "#c9a878", "#c3c6c9": "#9fb3c1", "#b3b6b9": "#8fa5b5", "#c9cccf": "#a9bccb",
    "#e3e5e7": "#cfdde7", "#cdd0d2": "#b9cbd8", "#b4b7ba": "#8fa3b1", "#d5463d": "#e9c46a", "#8f9498": "#c9a54e",
    "#cf9458": "#e3c79b", "#b9793f": "#d1b07e",
  },
};
const recolor = (svg: string, look: keyof typeof LOOKS) => svg.replace(/#[0-9a-f]{6}/gi, (c) => LOOKS[look][c.toLowerCase()] ?? c);

/** Zeichnet ein Möbel. planLook = Stil des Plans, den ein eigener Stil des Möbels übersteuert. */
export function drawFurniture(f: Furniture, planLook?: FurnitureLook): string {
  let body = DRAW[f.type](f.w, f.h, f);
  const look = f.look ?? planLook ?? "standard";
  if (look !== "standard" && STYLED.has(f.type)) body = recolor(body, look).replace(/url\(#fp-(wood|back|cushion)\)/g, `url(#fp-$1-${look})`);
  const filter = FLAT.has(f.type) ? "" : ` filter="url(#fp-shadow-sm)"`;
  return `<g transform="translate(${n(f.x)} ${n(f.y)}) rotate(${n(f.rotation)})"${filter}>${body}</g>`;
}

/** Verläufe, die die Möbelsymbole verwenden. */
const BASE_DEFS = `
<linearGradient id="fp-wood" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#cf9458"/><stop offset="1" stop-color="#b9793f"/>
</linearGradient>
<linearGradient id="fp-softside" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#6a5f58"/><stop offset="1" stop-color="#4f4640"/>
</linearGradient>
<linearGradient id="fp-pillow" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e3e3e1"/>
</linearGradient>
<linearGradient id="fp-sheet" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#f6f6f4"/><stop offset="1" stop-color="#e2e2df"/>
</linearGradient>
<linearGradient id="fp-fold" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#dcdcd9"/><stop offset="1" stop-color="#f4f4f2"/>
</linearGradient>
<linearGradient id="fp-back" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#b3b6b9"/><stop offset="1" stop-color="#c9cccf"/>
</linearGradient>
<linearGradient id="fp-cushion" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#e3e5e7"/><stop offset="1" stop-color="#cdd0d2"/>
</linearGradient>
<linearGradient id="fp-steel" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#eceeef"/><stop offset="1" stop-color="#c7cacc"/>
</linearGradient>
<radialGradient id="fp-basin" cx="0.5" cy="0.5" r="0.75">
  <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dfe1e3"/>
</radialGradient>`;

/** Die Standardverläufe und je Stil eingefärbte Fassungen von Holz, Lehne und Polster */
export const FURNITURE_DEFS =
  BASE_DEFS +
  (Object.keys(LOOKS) as (keyof typeof LOOKS)[])
    .map((look) =>
      (BASE_DEFS.match(/<linearGradient id="fp-(wood|back|cushion)"[\s\S]*?<\/linearGradient>/g) ?? [])
        .map((g) => recolor(g, look).replace(/id="(fp-\w+)"/, `id="$1-${look}"`))
        .join(""),
    )
    .join("");
