import type { SusHardpoints } from '../vehicles/types';

/** Point 2D dans le plan de l'essieu : [s = distance latérale vers l'extérieur, y = hauteur] (repère châssis). */
export type P2 = [number, number];

export interface SusPose {
  z: number; // débattement de roue (m, + = compression)
  lowerAngle: number; // angle absolu du triangle inférieur dans le plan (s,y)
  uprightAngle: number; // angle absolu de la fusée dans le plan (s,y)
  lowerBall: P2;
  upperBall: P2;
  wheel: P2; // centre de roue
  camber: number; // rad, + = haut de la roue vers l'extérieur
  springLen: number; // longueur du ressort/amortisseur (m)
  motionRatio: number; // -dL/dz
}

export const makePose = (): SusPose => ({
  z: 0,
  lowerAngle: 0,
  uprightAngle: 0,
  lowerBall: [0, 0],
  upperBall: [0, 0],
  wheel: [0, 0],
  camber: 0,
  springLen: 0,
  motionRatio: 0,
});

const dist = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

function circleIntersect(a: P2, ra: number, b: P2, rb: number, near: P2): P2 | null {
  const d = dist(a, b);
  if (d > ra + rb || d < Math.abs(ra - rb) || d < 1e-9) return null;
  const x = (ra * ra - rb * rb + d * d) / (2 * d);
  const h2 = ra * ra - x * x;
  if (h2 < 0) return null;
  const h = Math.sqrt(h2);
  const ux = (b[0] - a[0]) / d;
  const uy = (b[1] - a[1]) / d;
  const px = a[0] + ux * x;
  const py = a[1] + uy * x;
  const p1: P2 = [px - uy * h, py + ux * h];
  const p2: P2 = [px + uy * h, py - ux * h];
  return dist(p1, near) < dist(p2, near) ? p1 : p2;
}

interface Sample {
  z: number;
  th: number;
  psi: number;
  lbj: P2;
  ubj: P2;
  wheel: P2;
  camber: number;
  len: number;
}

/**
 * Quadrilatère articulé : triangle inférieur (pivot, longueur Ll), triangle supérieur (pivot, longueur Lu), fusée rigide.
 * La course de roue est paramétrée par l'angle du triangle inférieur ; la table (z → pose) est précalculée une fois.
 */
export class SuspensionGeometry {
  readonly lowerInner: P2;
  readonly upperInner: P2;
  readonly lowerBall0: P2;
  readonly upperBall0: P2;
  readonly wheel0: P2;
  readonly springTop: P2;
  readonly springArmT: number;
  readonly lowerLen: number;
  readonly upperLen: number;
  readonly uprightLen: number;
  readonly lowerAngle0: number;
  readonly uprightAngle0: number;
  readonly zMin: number;
  readonly zMax: number;
  private readonly samples: Sample[] = [];

  /** @param wheelCenter centre de roue statique [s, y] dans le repère châssis. */
  constructor(hp: SusHardpoints, wheelCenter: P2) {
    const rel = (p: [number, number]): P2 => [wheelCenter[0] + p[0], wheelCenter[1] + p[1]];
    this.wheel0 = wheelCenter;
    this.lowerBall0 = rel(hp.lowerBall);
    this.upperBall0 = rel(hp.upperBall);
    this.lowerInner = rel(hp.lowerInner);
    this.upperInner = rel(hp.upperInner);
    this.springTop = rel(hp.springTop);
    this.springArmT = hp.springArmT;
    this.lowerLen = dist(this.lowerInner, this.lowerBall0);
    this.upperLen = dist(this.upperInner, this.upperBall0);
    this.uprightLen = dist(this.lowerBall0, this.upperBall0);
    this.lowerAngle0 = Math.atan2(this.lowerBall0[1] - this.lowerInner[1], this.lowerBall0[0] - this.lowerInner[0]);
    this.uprightAngle0 = Math.atan2(this.upperBall0[1] - this.lowerBall0[1], this.upperBall0[0] - this.lowerBall0[0]);

    const hubRel: P2 = [wheelCenter[0] - this.lowerBall0[0], wheelCenter[1] - this.lowerBall0[1]];
    const y0 = wheelCenter[1];
    const stepN = 220;
    const dth = 0.0025;

    const solve = (th: number, prevUpper: P2): Sample | null => {
      const lbj: P2 = [
        this.lowerInner[0] + this.lowerLen * Math.cos(th),
        this.lowerInner[1] + this.lowerLen * Math.sin(th),
      ];
      const ubj = circleIntersect(lbj, this.uprightLen, this.upperInner, this.upperLen, prevUpper);
      if (!ubj) return null;
      const psi = Math.atan2(ubj[1] - lbj[1], ubj[0] - lbj[0]);
      const d = psi - this.uprightAngle0;
      const c = Math.cos(d);
      const s = Math.sin(d);
      const wheel: P2 = [lbj[0] + hubRel[0] * c - hubRel[1] * s, lbj[1] + hubRel[0] * s + hubRel[1] * c];
      const arm: P2 = [
        this.lowerInner[0] + this.springArmT * (lbj[0] - this.lowerInner[0]),
        this.lowerInner[1] + this.springArmT * (lbj[1] - this.lowerInner[1]),
      ];
      return {
        z: wheel[1] - y0,
        th,
        psi,
        lbj,
        ubj,
        wheel,
        camber: -d,
        len: dist(this.springTop, arm),
      };
    };

    const start = solve(this.lowerAngle0, this.upperBall0);
    if (!start) throw new Error('Géométrie de suspension invalide au repos');
    const up: Sample[] = [];
    const down: Sample[] = [];
    let prev = start;
    for (let k = 1; k <= stepN; k++) {
      const s = solve(this.lowerAngle0 + k * dth, prev.ubj);
      if (!s) break;
      up.push(s);
      prev = s;
    }
    prev = start;
    for (let k = 1; k <= stepN; k++) {
      const s = solve(this.lowerAngle0 - k * dth, prev.ubj);
      if (!s) break;
      down.push(s);
      prev = s;
    }
    this.samples = [...down.reverse(), start, ...up].sort((a, b) => a.z - b.z);
    this.zMin = this.samples[0].z;
    this.zMax = this.samples[this.samples.length - 1].z;
  }

  /** Pose pour un débattement z (interpolée, bornée à la table). Écrit dans `out` pour éviter les allocations. */
  poseAt(z: number, out: SusPose): SusPose {
    const S = this.samples;
    const zc = z < this.zMin ? this.zMin : z > this.zMax ? this.zMax : z;
    let lo = 0;
    let hi = S.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (S[mid].z <= zc) lo = mid;
      else hi = mid;
    }
    const a = S[lo];
    const b = S[hi];
    const dz = b.z - a.z;
    const t = dz > 1e-12 ? (zc - a.z) / dz : 0;
    const mix = (x: number, y: number): number => x + (y - x) * t;
    out.z = zc;
    out.lowerAngle = mix(a.th, b.th);
    out.uprightAngle = mix(a.psi, b.psi);
    out.lowerBall[0] = mix(a.lbj[0], b.lbj[0]);
    out.lowerBall[1] = mix(a.lbj[1], b.lbj[1]);
    out.upperBall[0] = mix(a.ubj[0], b.ubj[0]);
    out.upperBall[1] = mix(a.ubj[1], b.ubj[1]);
    out.wheel[0] = mix(a.wheel[0], b.wheel[0]);
    out.wheel[1] = mix(a.wheel[1], b.wheel[1]);
    out.camber = mix(a.camber, b.camber);
    out.springLen = mix(a.len, b.len);
    out.motionRatio = dz > 1e-12 ? (a.len - b.len) / dz : 0;
    return out;
  }

  /** Rapport de motion (-dL/dz) au débattement z. */
  motionRatio(z: number): number {
    return this.poseAt(z, makePose()).motionRatio;
  }

  get sampleCount(): number {
    return this.samples.length;
  }
}
