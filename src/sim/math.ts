// Utilitaires mathématiques communs à toute la simulation.
export const TAU = Math.PI * 2;
export const DEG = Math.PI / 180;
export const GRAVITY = 9.81;
export const RPM_TO_RAD = Math.PI / 30;
export const RAD_TO_RPM = 30 / Math.PI;

export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const sign = (x: number): number => (x < 0 ? -1 : 1);
export const wrap = (x: number, period: number): number => ((x % period) + period) % period;

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Inverse de smoothstep sur [0,1] (Newton, 5 itérations). */
export function invSmoothstep(y: number): number {
  let t = clamp(y, 0, 1);
  for (let i = 0; i < 6; i++) {
    const f = t * t * (3 - 2 * t) - y;
    const d = 6 * t * (1 - t);
    if (d < 1e-6) break;
    t = clamp(t - f / d, 0, 1);
  }
  return t;
}

export type Table = ReadonlyArray<readonly [number, number]>;

/** Interpolation linéaire dans une table triée par abscisse croissante (valeurs bornées aux extrémités). */
export function interp(table: Table, x: number): number {
  const n = table.length;
  if (x <= table[0][0]) return table[0][1];
  if (x >= table[n - 1][0]) return table[n - 1][1];
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (table[mid][0] <= x) lo = mid;
    else hi = mid;
  }
  const [x0, y0] = table[lo];
  const [x1, y1] = table[hi];
  return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
}
