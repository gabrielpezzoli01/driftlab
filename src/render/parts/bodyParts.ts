import * as THREE from 'three';
import { interp, smoothstep, type Table } from '../../sim/math';
import { box, cyl, merge, roundedBox, setUV, sphere, tubeBetween, v3 } from '../geo';

/** Repère châssis : X avant, Y haut, Z droite, origine au centre de gravité (sol à y = -0,5). */

export const BODY = { tail: -2.45, nose: 2.0, ground: -0.5 };

const TOP: Table = [
  [-2.45, 0.3],
  [-2.38, 0.38],
  [-2.15, 0.41],
  [-1.95, 0.42],
  [-1.5, 0.58],
  [-1.1, 0.72],
  [-0.75, 0.79],
  [-0.45, 0.805],
  [-0.15, 0.79],
  [0.2, 0.52],
  [0.62, 0.27],
  [1.0, 0.235],
  [1.5, 0.16],
  [1.9, 0.07],
  [2.0, -0.03],
];
const WIDTH: Table = [
  [-2.45, 0.78],
  [-2.2, 0.87],
  [-1.9, 0.905],
  [-1.36, 0.915],
  [0, 0.89],
  [1.26, 0.905],
  [1.7, 0.88],
  [1.95, 0.8],
  [2.0, 0.74],
];
const UNDER: Table = [
  [-2.45, -0.29],
  [-2.2, -0.34],
  [-1.9, -0.36],
  [1.7, -0.36],
  [1.95, -0.33],
  [2.0, -0.3],
];

/** Lissage par moyenne glissante d'un profil linéaire par morceaux (supprime les angles vifs). */
const smooth = (t: Table, x: number, k = 0.16): number => {
  let s = 0;
  const n = 7;
  for (let i = -3; i <= 3; i++) s += interp(t, x + (i / 3) * k);
  return s / n;
};

export interface Station {
  yb: number;
  belt: number;
  top: number;
  w: number;
  wTop: number;
}

export function stationAt(x: number): Station {
  const top = smooth(TOP, x);
  const w = smooth(WIDTH, x);
  const yb = smooth(UNDER, x);
  const belt = Math.min(0.285, top - 0.04);
  const wTop = w * (0.88 - 0.2 * smoothstep(0.32, 0.7, top));
  return { yb, belt, top, w, wTop };
}

function chaikin(pts: [number, number][], iter: number): [number, number][] {
  let p = pts;
  for (let it = 0; it < iter; it++) {
    const q: [number, number][] = [p[0]];
    for (let i = 0; i < p.length - 1; i++) {
      const [a, b] = [p[i], p[i + 1]];
      q.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]], [0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
    }
    q.push(p[p.length - 1]);
    p = q;
  }
  return p;
}

function resample(pts: [number, number][], m: number): [number, number][] {
  const len = [0];
  for (let i = 1; i < pts.length; i++) len.push(len[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = len[len.length - 1];
  const out: [number, number][] = [];
  let j = 0;
  for (let k = 0; k < m; k++) {
    const d = (k / (m - 1)) * total;
    while (j < pts.length - 2 && len[j + 1] < d) j++;
    const t = len[j + 1] > len[j] ? (d - len[j]) / (len[j + 1] - len[j]) : 0;
    out.push([pts[j][0] + (pts[j + 1][0] - pts[j][0]) * t, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * t]);
  }
  return out;
}

const HALF_POINTS = 24;

/** Demi-section (z ≥ 0) à l'abscisse x : [z, y] du centre de plancher au centre de toit. */
export function halfSection(x: number): [number, number][] {
  const s = stationAt(x);
  const poly: [number, number][] = [
    [0, s.yb],
    [s.w * 0.8, s.yb],
    [s.w * 0.985, s.yb + 0.1],
    [s.w, s.belt - 0.02],
    [s.w * 0.99, s.belt + 0.01],
    [s.wTop * 1.02, s.top - 0.015],
    [s.wTop * 0.55, s.top],
    [0, s.top],
  ];
  return resample(chaikin(poly, 3), HALF_POINTS);
}

/** Cote z de la surface latérale (côté +Z) à l'abscisse x et à la hauteur y (balayage de la demi-section). */
export function zAtY(x: number, y: number): number {
  const h = halfSection(x);
  for (let i = 0; i < h.length - 1; i++) {
    const [z0, y0] = h[i];
    const [z1, y1] = h[i + 1];
    if ((y0 - y) * (y1 - y) <= 0 && y1 !== y0 && z0 > 0.3) return z0 + ((z1 - z0) * (y - y0)) / (y1 - y0);
  }
  return h[Math.floor(h.length / 2)][0];
}

export interface BodyParts {
  shell: THREE.BufferGeometry;
  inner: THREE.BufferGeometry;
  glass: THREE.BufferGeometry;
  wheelWells: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  lensFront: THREE.BufferGeometry;
  lampsFront: THREE.BufferGeometry;
  lampsRear: THREE.BufferGeometry;
  chrome: THREE.BufferGeometry;
  carbon: THREE.BufferGeometry;
  mirrors: THREE.BufferGeometry;
}

export interface WheelArch {
  x: number;
  y: number;
  radius: number;
}

export function buildBody(arches: WheelArch[]): BodyParts {
  const stations = 96;
  const K = 2 * (HALF_POINTS - 1);
  const xs: number[] = [];
  for (let i = 0; i < stations; i++) xs.push(BODY.tail + ((BODY.nose - BODY.tail) * i) / (stations - 1));
  const pos = new Float32Array(stations * K * 3);
  for (let i = 0; i < stations; i++) {
    const x = xs[i];
    const half = halfSection(x);
    const s = stationAt(x);
    for (let k = 0; k < K; k++) {
      let z: number;
      let y: number;
      if (k < HALF_POINTS) [z, y] = half[k];
      else {
        const [zz, yy] = half[2 * (HALF_POINTS - 1) - k];
        z = -zz;
        y = yy;
      }
      // passages de roue : le bas de caisse est remonté jusqu'à l'arche (cercle), hors tunnel central
      if (Math.abs(z) > 0.55 && y < s.belt - 0.015) {
        for (const a of arches) {
          const dx = x - a.x;
          if (Math.abs(dx) < a.radius) {
            const ay = a.y + Math.sqrt(Math.max(0, a.radius * a.radius - dx * dx));
            if (y < ay) y = ay;
          }
        }
      }
      const idx = (i * K + k) * 3;
      pos[idx] = x;
      pos[idx + 1] = y;
      pos[idx + 2] = z;
    }
  }
  const index: number[] = [];
  for (let i = 0; i < stations - 1; i++)
    for (let k = 0; k < K; k++) {
      const a = i * K + k;
      const b = (i + 1) * K + k;
      const c = (i + 1) * K + ((k + 1) % K);
      const d = i * K + ((k + 1) % K);
      index.push(a, b, c, a, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setIndex(index);
  // les deux extrémités sont refermées en éventail
  const capVerts: number[] = [];
  const capIdx: number[] = [];
  const cap = (i: number, flip: boolean): void => {
    let cy = 0;
    for (let k = 0; k < K; k++) cy += pos[(i * K + k) * 3 + 1];
    cy /= K;
    const base = pos.length / 3 + capVerts.length / 3;
    capVerts.push(xs[i], cy, 0);
    for (let k = 0; k < K; k++) capVerts.push(pos[(i * K + k) * 3], pos[(i * K + k) * 3 + 1], pos[(i * K + k) * 3 + 2]);
    for (let k = 0; k < K; k++) {
      const a = base + 1 + k;
      const b = base + 1 + ((k + 1) % K);
      if (flip) capIdx.push(base, b, a);
      else capIdx.push(base, a, b);
    }
  };
  cap(0, false);
  cap(stations - 1, true);
  const all = new Float32Array(pos.length + capVerts.length);
  all.set(pos);
  all.set(capVerts, pos.length);
  g.setAttribute('position', new THREE.BufferAttribute(all, 3));
  g.setIndex([...index, ...capIdx]);
  // UV : u = abscisse, v = position le long de la section
  const uv = new Float32Array((all.length / 3) * 2);
  for (let i = 0; i < stations; i++) for (let k = 0; k < K; k++) ((uv[(i * K + k) * 2] = i / (stations - 1) * 4), (uv[(i * K + k) * 2 + 1] = k / K * 2));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const nrm = g.getAttribute('normal') as THREE.BufferAttribute;

  // --- vitrages : sous-ensemble de quads dont tous les sommets sont dans la zone vitrée, légèrement décollé de la coque
  const glassIdx: number[] = [];
  const inGlass = (i: number, k: number): boolean => {
    const x = xs[i];
    const y = pos[(i * K + k) * 3 + 1];
    const z = Math.abs(pos[(i * K + k) * 3 + 2]);
    const s = stationAt(x);
    const topSurface = y > s.top - 0.05 && z < s.wTop - 0.06;
    if (x > -0.06 && x < 0.58 && topSurface && s.top < 0.78) return true; // pare-brise
    if (x > -1.92 && x < -0.86 && topSurface && s.top < 0.78) return true; // lunette arrière
    const side = s.top > 0.5 && z > s.wTop * 0.78 && y > s.belt + 0.045 && y < s.top - 0.07 && x > -1.5 && x < 0.34 && !(x > -0.66 && x < -0.52);
    return side;
  };
  for (let i = 0; i < stations - 1; i++)
    for (let k = 0; k < K; k++) {
      const k2 = (k + 1) % K;
      if (inGlass(i, k) && inGlass(i + 1, k) && inGlass(i + 1, k2) && inGlass(i, k2)) {
        const a = i * K + k;
        const b = (i + 1) * K + k;
        const c = (i + 1) * K + k2;
        const d = i * K + k2;
        glassIdx.push(a, b, c, a, c, d);
      }
    }
  const shell = g;
  const glass = new THREE.BufferGeometry();
  const gp = new Float32Array(all.length);
  for (let i = 0; i < all.length / 3; i++) {
    gp[i * 3] = all[i * 3] + nrm.getX(i) * 0.004;
    gp[i * 3 + 1] = all[i * 3 + 1] + nrm.getY(i) * 0.004;
    gp[i * 3 + 2] = all[i * 3 + 2] + nrm.getZ(i) * 0.004;
  }
  glass.setAttribute('position', new THREE.BufferAttribute(gp, 3));
  glass.setAttribute('uv', new THREE.BufferAttribute(uv.slice(), 2));
  glass.setIndex(glassIdx);
  glass.computeVertexNormals();
  const glassG = compact(glass);

  // --- doublure intérieure : même forme rentrée de 2 cm, faces retournées (ciel de pavillon, panneaux de porte)
  const inner = new THREE.BufferGeometry();
  const ip = new Float32Array(all.length);
  for (let i = 0; i < all.length / 3; i++) {
    ip[i * 3] = all[i * 3] - nrm.getX(i) * 0.022;
    ip[i * 3 + 1] = all[i * 3 + 1] - nrm.getY(i) * 0.022;
    ip[i * 3 + 2] = all[i * 3 + 2] - nrm.getZ(i) * 0.022;
  }
  inner.setAttribute('position', new THREE.BufferAttribute(ip, 3));
  inner.setAttribute('uv', new THREE.BufferAttribute(uv.slice(), 2));
  const flipped: number[] = [];
  const ind = g.getIndex()!;
  for (let t = 0; t < ind.count; t += 3) flipped.push(ind.getX(t), ind.getX(t + 2), ind.getX(t + 1));
  inner.setIndex(flipped);
  inner.computeVertexNormals();

  // --- passages de roue : demi-cylindres sombres + lèvres
  const wells: THREE.BufferGeometry[] = [];
  const lips: THREE.BufferGeometry[] = [];
  for (const a of arches) {
    for (const side of [-1, 1]) {
      const shellW = new THREE.CylinderGeometry(a.radius - 0.012, a.radius - 0.012, 0.36, 28, 1, true, Math.PI / 2 - Math.PI * 0.62, Math.PI * 1.24);
      shellW.rotateX(Math.PI / 2);
      shellW.translate(a.x, a.y, side * 0.72);
      wells.push(shellW);
      const pts: THREE.Vector3[] = [];
      const zOut = zAtY(a.x, a.y + a.radius * 0.6) * side;
      for (let k = 0; k <= 28; k++) {
        const th = Math.PI * (0.02 + 0.96 * (k / 28));
        const x = a.x + Math.cos(th) * (a.radius + 0.004);
        const y = a.y + Math.sin(th) * (a.radius + 0.004);
        pts.push(v3(x, y, zAtY(x, y - 0.02) * side));
      }
      void zOut;
      lips.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 56, 0.011, 8, false));
    }
  }

  // --- éléments rapportés
  const trimParts: THREE.BufferGeometry[] = [...lips];
  const hz = (x: number, y: number) => zAtY(x, y);
  trimParts.push(roundedBox(0.012, 0.11, 0.62, 0.01).translate(1.997, -0.115, 0)); // calandre
  trimParts.push(roundedBox(0.014, 0.05, 0.3, 0.008).translate(1.995, -0.225, 0)); // prise d'air basse
  trimParts.push(roundedBox(0.012, 0.045, 0.34, 0.008).translate(-2.45, -0.19, 0)); // diffuseur
  trimParts.push(box(0.2, 0.03, 0.34, -2.35, 0.34, 0).rotateX(0)); // plaque
  // montants et joints de vitre : fins tubes noirs sur les sections du vitrage
  trimParts.push(box(1.1, 0.012, 0.012, -0.05, 0.28, hz(-0.05, 0.28)), box(1.1, 0.012, 0.012, -0.05, 0.28, -hz(-0.05, 0.28)));
  const lens: THREE.BufferGeometry[] = [];
  const lampF: THREE.BufferGeometry[] = [];
  const lampR: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const x = 1.8;
    const y = 0.0;
    const z = hz(x, y) * side * 0.86;
    const l = new THREE.SphereGeometry(1, 20, 12).scale(0.1, 0.045, 0.14).rotateY(side * 0.45).translate(x, y, z);
    lens.push(l);
    lampF.push(new THREE.SphereGeometry(1, 16, 10).scale(0.075, 0.03, 0.11).rotateY(side * 0.45).translate(x - 0.012, y - 0.004, z));
    lampF.push(sphere(0.02, x - 0.02, y, z - side * 0.03, 10));
    const xr = -2.4;
    lampR.push(roundedBox(0.022, 0.045, 0.3, 0.01).translate(xr, 0.26, side * 0.56));
    lampR.push(roundedBox(0.022, 0.03, 0.1, 0.008).translate(xr, 0.2, side * 0.78));
  }
  const chrome: THREE.BufferGeometry[] = [cyl(0.01, 0.01, 'x', 8).translate(-2.449, 0.34, 0.2)];
  const carbon = merge([box(0.24, 0.012, 1.74, 1.92, -0.335, 0), box(0.05, 0.1, 0.012, 1.93, -0.3, 0.87), box(0.05, 0.1, 0.012, 1.93, -0.3, -0.87), box(0.22, 0.01, 1.5, -2.2, 0.405, 0)]);
  const mirrors: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) {
    const z = hz(0.36, 0.26) * side;
    mirrors.push(roundedBox(0.085, 0.07, 0.15, 0.025).translate(0.34, 0.31, z + side * 0.1));
    mirrors.push(tubeBetween(v3(0.4, 0.27, z), v3(0.36, 0.3, z + side * 0.06), 0.012, 8));
  }
  return {
    shell,
    inner,
    glass: glassG,
    wheelWells: setUV(merge(wells), 3),
    trim: setUV(merge(trimParts), 5),
    lensFront: merge(lens),
    lampsFront: merge(lampF),
    lampsRear: merge(lampR),
    chrome: setUV(merge(chrome), 5),
    carbon: setUV(carbon, 6),
    mirrors: setUV(merge(mirrors), 4),
  };
}

/** Extrait les sommets utilisés par l'index (le vitrage n'en référence qu'une petite partie). */
function compact(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const idx = g.getIndex()!;
  if (idx.count === 0) {
    const e = new THREE.BufferGeometry();
    e.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    e.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3));
    e.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
    return e;
  }
  const n = g.toNonIndexed();
  return n;
}

export const EYE = v3(-0.18, 0.37, -0.36);

export interface CabinParts {
  dash: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  floor: THREE.BufferGeometry;
  seatCushion: THREE.BufferGeometry;
  seatBack: THREE.BufferGeometry;
  steeringWheel: THREE.BufferGeometry;
  steeringHub: THREE.BufferGeometry;
  column: THREE.BufferGeometry;
  pedalPad: THREE.BufferGeometry;
  pedalArm: THREE.BufferGeometry;
  leverShaft: THREE.BufferGeometry;
  leverKnob: THREE.BufferGeometry;
  mirror: THREE.BufferGeometry;
}

export const STEERING = { hub: v3(0.2, 0.135, -0.36), normal: v3(-Math.cos(0.4), Math.sin(0.4), 0).normalize() };
export const PEDALS = { x: 0.43, y: -0.19, clutchZ: -0.47, brakeZ: -0.38, throttleZ: -0.27 };
export const LEVER = v3(-0.02, -0.14, 0);

export function buildCabin(): CabinParts {
  // planche de bord : profil latéral extrudé sur la largeur, avec casquette d'instrumentation
  const prof = new THREE.Shape([
    new THREE.Vector2(0.58, -0.04),
    new THREE.Vector2(0.58, 0.27),
    new THREE.Vector2(0.44, 0.31),
    new THREE.Vector2(0.3, 0.3),
    new THREE.Vector2(0.18, 0.2),
    new THREE.Vector2(0.15, 0.0),
    new THREE.Vector2(0.28, -0.1),
    new THREE.Vector2(0.5, -0.3),
    new THREE.Vector2(0.6, -0.3),
  ]);
  const dashBody = new THREE.ExtrudeGeometry(prof, { depth: 1.5, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 3, curveSegments: 6 });
  dashBody.translate(0, 0, -0.75);
  const dash = merge([dashBody, roundedBox(0.2, 0.1, 0.46, 0.03).translate(0.26, 0.285, -0.36)]);
  const trim = merge([
    roundedBox(0.04, 0.06, 0.12, 0.012).translate(0.17, 0.17, 0.18),
    roundedBox(0.04, 0.06, 0.12, 0.012).translate(0.17, 0.17, 0.05),
    roundedBox(0.14, 0.03, 0.2, 0.012).translate(0.12, -0.02, 0.1),
    cyl(0.055, 0.02, 'x', 24).translate(0.17, 0.2, -0.0),
  ]);
  const floor = merge([box(2.1, 0.03, 1.6, -0.55, -0.315, 0), roundedBox(1.95, 0.2, 0.3, 0.05).translate(-0.45, -0.22, 0), box(0.02, 0.5, 1.5, -1.58, -0.05, 0)]);
  // sièges : assise et dossier à bourrelets
  const seatCushion = merge([roundedBox(0.52, 0.11, 0.5, 0.04).translate(0, 0, 0), roundedBox(0.4, 0.07, 0.08, 0.025).translate(0.0, 0.07, 0.21), roundedBox(0.4, 0.07, 0.08, 0.025).translate(0.0, 0.07, -0.21), cyl(0.03, 0.4, 'z', 12).translate(0.2, -0.07, 0)]);
  const seatBack = merge([
    roundedBox(0.1, 0.6, 0.48, 0.04).translate(0, 0.3, 0),
    roundedBox(0.08, 0.5, 0.1, 0.03).translate(0.05, 0.3, 0.21),
    roundedBox(0.08, 0.5, 0.1, 0.03).translate(0.05, 0.3, -0.21),
    roundedBox(0.08, 0.14, 0.24, 0.04).translate(0, 0.68, 0),
    cyl(0.012, 0.16, 'y', 8).translate(0, 0.62, 0.07),
    cyl(0.012, 0.16, 'y', 8).translate(0, 0.62, -0.07),
  ]);
  // volant : jante, trois branches, moyeu (axe Z local)
  const rim = new THREE.TorusGeometry(0.18, 0.0155, 14, 56);
  const flat = new THREE.TorusGeometry(0.18, 0.0155, 14, 40, Math.PI).rotateZ(0);
  void flat;
  const spokes = merge([
    tubeBetween(v3(0, 0, 0), v3(0.17, 0, 0), 0.012, 8),
    tubeBetween(v3(0, 0, 0), v3(-0.085, -0.147, 0), 0.012, 8),
    tubeBetween(v3(0, 0, 0), v3(-0.085, 0.147, 0), 0.012, 8),
    tubeBetween(v3(0, 0, 0), v3(-0.17, 0, 0), 0.01, 8),
  ]);
  const steeringWheel = merge([rim, spokes]);
  const steeringHub = merge([cyl(0.04, 0.03, 'z', 20).translate(0, 0, 0.0), sphere(0.03, 0, 0, 0.012, 14)]);
  const column = tubeBetween(STEERING.hub.clone().addScaledVector(STEERING.normal, -0.04), v3(0.5, 0.0, -0.36), 0.03, 12);
  const pedalPad = roundedBox(0.02, 0.1, 0.07, 0.008);
  const pedalArm = tubeBetween(v3(0, 0, 0), v3(0, 0.22, 0), 0.007, 6).translate(0, 0.0, 0);
  const leverShaft = tubeBetween(v3(0, 0, 0), v3(0, 0.15, 0), 0.008, 8);
  const leverKnob = merge([sphere(0.026, 0, 0.165, 0, 14), cyl(0.012, 0.03, 'y', 10).translate(0, 0.14, 0)]);
  const mirror = roundedBox(0.03, 0.05, 0.2, 0.012);
  return {
    dash: setUV(dash, 3),
    trim: setUV(trim, 5),
    floor: setUV(floor, 3),
    seatCushion: setUV(seatCushion, 4),
    seatBack: setUV(seatBack, 4),
    steeringWheel: setUV(steeringWheel, 5),
    steeringHub: setUV(steeringHub, 5),
    column: setUV(column, 5),
    pedalPad: setUV(pedalPad, 5),
    pedalArm: setUV(pedalArm, 5),
    leverShaft: setUV(leverShaft, 5),
    leverKnob: setUV(leverKnob, 5),
    mirror: setUV(mirror, 5),
  };
}

