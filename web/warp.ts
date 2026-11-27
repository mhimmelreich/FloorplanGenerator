import type { Point } from "../shared/schema.ts";

/** 3×3-Matrix, zeilenweise */
export type Mat = number[];

export const apply = (m: Mat, p: Point): Point => {
  const w = m[6] * p.x + m[7] * p.y + m[8];
  return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w };
};

export const mul = (a: Mat, b: Mat): Mat => {
  const out: Mat = [];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) out.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]);
  }
  return out;
};

export const invert = (m: Mat): Mat | undefined => {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return undefined;
  return [e * i - f * h, c * h - b * i, b * f - c * e, f * g - d * i, a * i - c * g, c * d - a * f, d * h - e * g, b * g - a * h, a * e - b * d].map(
    (v) => v / det,
  );
};

/** Löst A·x = b nach der Methode der kleinsten Quadrate (Normalgleichungen, Gauß mit Pivotisierung). */
function solve(rows: number[][], rhs: number[]): number[] | undefined {
  const n = rows[0].length;
  const m: number[][] = Array.from({ length: n }, () => new Array(n + 1).fill(0));
  rows.forEach((row, k) => {
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) m[i][j] += row[i] * row[j];
      m[i][n] += row[i] * rhs[k];
    }
  });
  for (let c = 0; c < n; c++) {
    let pivot = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r;
    if (Math.abs(m[pivot][c]) < 1e-10) return undefined;
    [m[c], m[pivot]] = [m[pivot], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = m[r][c] / m[c][c];
      for (let j = c; j <= n; j++) m[r][j] -= k * m[c][j];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/**
 * Bestimmt die Abbildung, die die Quellpunkte auf die Zielpunkte legt. Je nach Anzahl der Paare:
 * 1 verschiebt, 2 dreht und skaliert zusätzlich, 3 ergibt eine affine Abbildung, ab 4 eine
 * perspektivische (bei `affineOnly` bleibt es affin, über alle Punkte ausgeglichen).
 */
export function fit(pairs: [Point, Point][], affineOnly = false): Mat | undefined {
  const scale = Math.max(1, ...pairs.flatMap(([s, d]) => [Math.abs(s.x), Math.abs(s.y), Math.abs(d.x), Math.abs(d.y)]));
  // Für die Rechnung normieren, damit das Gleichungssystem gut konditioniert bleibt
  const q = pairs.map(([s, d]) => [
    { x: s.x / scale, y: s.y / scale },
    { x: d.x / scale, y: d.y / scale },
  ]);
  let m: Mat | undefined;
  if (q.length === 1) {
    m = [1, 0, q[0][1].x - q[0][0].x, 0, 1, q[0][1].y - q[0][0].y, 0, 0, 1];
  } else if (q.length === 2) {
    const sx = q[1][0].x - q[0][0].x;
    const sy = q[1][0].y - q[0][0].y;
    const dx = q[1][1].x - q[0][1].x;
    const dy = q[1][1].y - q[0][1].y;
    const len2 = sx * sx + sy * sy;
    if (len2 < 1e-12) return undefined;
    const a = (dx * sx + dy * sy) / len2;
    const b = (dy * sx - dx * sy) / len2;
    m = [a, -b, q[0][1].x - (a * q[0][0].x - b * q[0][0].y), b, a, q[0][1].y - (b * q[0][0].x + a * q[0][0].y), 0, 0, 1];
  } else if (q.length === 3 || affineOnly) {
    const rows: number[][] = [];
    const rhs: number[] = [];
    for (const [s, d] of q) {
      rows.push([s.x, s.y, 1, 0, 0, 0], [0, 0, 0, s.x, s.y, 1]);
      rhs.push(d.x, d.y);
    }
    const r = solve(rows, rhs);
    m = r && [...r, 0, 0, 1];
  } else if (q.length >= 4) {
    const rows: number[][] = [];
    const rhs: number[] = [];
    for (const [s, d] of q) {
      rows.push([s.x, s.y, 1, 0, 0, 0, -s.x * d.x, -s.y * d.x], [0, 0, 0, s.x, s.y, 1, -s.x * d.y, -s.y * d.y]);
      rhs.push(d.x, d.y);
    }
    const r = solve(rows, rhs);
    m = r && [...r, 1];
  }
  if (!m || m.some((v) => !Number.isFinite(v))) return undefined;
  // Normierung zurücknehmen: S · m · S⁻¹
  return mul(mul([scale, 0, 0, 0, scale, 0, 0, 0, 1], m), [1 / scale, 0, 0, 0, 1 / scale, 0, 0, 0, 1]);
}
