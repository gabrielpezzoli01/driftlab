import * as THREE from 'three';
import type { TireSpec } from '../../vehicles/types';
import { along, box, cyl, merge, setUV, tubeBetween, v3 } from '../geo';
import { smoothstep } from '../../sim/math';

/** Repère de roue : centre à l'origine, axe de rotation Z, face extérieure vers +Z, X avant, Y haut. */

const TAU = Math.PI * 2;
const fract = (x: number): number => x - Math.floor(x);

/** Profondeur de sculpture (m) à l'angle θ et à la position latérale w : rainures longitudinales + lamelles en V. */
export function treadCut(theta: number, w: number, halfWidth: number): number {
  const aw = Math.abs(w) / halfWidth;
  if (aw > 0.87) return 0;
  const inside = 1 - smoothstep(0.78, 0.87, aw);
  let cut = 0;
  for (const g of [0.31, 0.63]) {
    const d = Math.abs(aw - g) * halfWidth;
    if (d < 0.0058) cut = Math.max(cut, 0.0078 * (1 - smoothstep(0.0026, 0.0058, d)));
  }
  if (aw > 0.09) {
    const ph = fract((theta / TAU) * 48 + aw * 1.5);
    if (ph < 0.2) cut = Math.max(cut, 0.0068 * Math.pow(Math.sin((Math.PI * ph) / 0.2), 0.6));
  }
  return cut * inside;
}

/**
 * Pneu : profil de section (bourrelet, flanc bombé, épaule, couronne) balayé autour de l'axe Z, avec une vraie
 * géométrie de sculpture (rainures et lamelles taillées dans la bande de roulement).
 * UV : u = fraction de circonférence, v = position le long de la section (0 = bourrelet intérieur, 1 = bourrelet extérieur).
 */
export function buildTireGeometry(t: TireSpec, seg = 576, prof = 76): THREE.BufferGeometry {
  const Wh = t.width / 2;
  const rr = (t.rimDiameter * 0.0254) / 2;
  const R = t.radius;
  const H = R - rr;
  const kz = t.rimWidth / 0.2; // la section d'origine est dessinée pour une jante de 0,2 m
  const left: [number, number][] = [
    [-0.097 * kz, rr + 0.003],
    [-0.106 * kz, rr + 0.014],
    [-Wh * 0.985, rr + H * 0.3],
    [-Wh * 1.0, rr + H * 0.56],
    [-Wh * 0.965, rr + H * 0.84],
    [-Wh * 0.88, R - 0.0065],
    [-Wh * 0.7, R - 0.0013],
    [-Wh * 0.35, R - 0.0001],
    [0, R],
  ];
  const right = left.slice(0, -1).reverse().map(([w, r]) => [-w, r] as [number, number]);
  const ctrl = [...left, ...right].map(([w, r]) => new THREE.Vector2(w, r));
  const curve = new THREE.SplineCurve(ctrl);
  const sect = curve.getSpacedPoints(prof);

  const cols = seg + 1;
  const rows = prof + 1;
  const pos = new Float32Array(cols * rows * 3);
  const uv = new Float32Array(cols * rows * 2);
  for (let i = 0; i < cols; i++) {
    const th = (i / seg) * TAU;
    const c = Math.cos(th);
    const s = Math.sin(th);
    for (let j = 0; j < rows; j++) {
      const w = sect[j].x;
      let r = sect[j].y;
      // sculpture sur la bande de roulement (uniquement près de la couronne)
      if (r > R - 0.02) r -= treadCut(th, w, Wh);
      // nervure de protection de jante sur les flancs
      let ww = w;
      const aw = Math.abs(w);
      if (r < rr + H * 0.45 && r > rr + H * 0.22) ww += Math.sign(w) * 0.0016 * Math.exp(-Math.pow((r - (rr + H * 0.31)) / 0.004, 2));
      const k = i * rows + j;
      pos[k * 3] = r * c;
      pos[k * 3 + 1] = r * s;
      pos[k * 3 + 2] = ww;
      uv[k * 2] = i / seg;
      uv[k * 2 + 1] = j / prof;
      void aw;
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < seg; i++) {
    for (let j = 0; j < prof; j++) {
      const a = i * rows + j;
      const b = (i + 1) * rows + j;
      const c = (i + 1) * rows + j + 1;
      const d = i * rows + j + 1;
      idx.push(a, b, c, a, c, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // couture : moyenne des normales de la première et de la dernière colonne
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let j = 0; j < rows; j++) {
    const a = j;
    const b = seg * rows + j;
    const x = n.getX(a) + n.getX(b);
    const y = n.getY(a) + n.getY(b);
    const z = n.getZ(a) + n.getZ(b);
    const l = Math.hypot(x, y, z) || 1;
    n.setXYZ(a, x / l, y / l, z / l);
    n.setXYZ(b, x / l, y / l, z / l);
  }
  return g;
}

export interface RimParts {
  barrel: THREE.BufferGeometry;
  spokes: THREE.BufferGeometry;
  hardware: THREE.BufferGeometry;
}

export function buildRim(rimDiameterInch: number, rimWidth = 0.2): RimParts {
  const rr = (rimDiameterInch * 0.0254) / 2;
  const hw = rimWidth / 2;
  const kz = hw / 0.1;
  // fût : lèvres, portées de talon, drop-center (coupe fermée d'épaisseur 4 mm, révolution autour de Z)
  const outer: [number, number][] = [
    [rr + 0.005, -0.1],
    [rr + 0.0126, -0.098],
    [rr + 0.0126, -0.09],
    [rr, -0.085],
    [rr, -0.07],
    [rr - 0.0159, -0.06],
    [rr - 0.0254, -0.05],
    [rr - 0.0254, 0.03],
    [rr - 0.0159, 0.045],
    [rr, 0.058],
    [rr, 0.085],
    [rr + 0.0126, 0.09],
    [rr + 0.0126, 0.098],
    [rr + 0.005, 0.1],
  ];
  const scaled = outer.map(([r, z]) => [r, z * kz] as [number, number]);
  const loop = [...scaled, ...scaled.slice().reverse().map(([r, z]) => [r - 0.004, z] as [number, number])];
  const barrel = new THREE.LatheGeometry(loop.map(([r, z]) => new THREE.Vector2(r, z)), 96);
  barrel.rotateX(Math.PI / 2); // axe Y -> axe Z

  // rayons en Y (5), creusés vers l'intérieur au centre : la face de montage est 60 mm en retrait de la lèvre
  const P = (r: number, a: number): THREE.Vector2 => new THREE.Vector2(r * Math.cos(a), r * Math.sin(a));
  const rOut = rr - 0.0035;
  const sh = new THREE.Shape([
    new THREE.Vector2(0.045, -0.02),
    new THREE.Vector2(0.115, -0.026),
    P(rOut, -0.46),
    P(rOut, -0.26),
    new THREE.Vector2(0.14, 0),
    P(rOut, 0.26),
    P(rOut, 0.46),
    new THREE.Vector2(0.115, 0.026),
    new THREE.Vector2(0.045, 0.02),
  ]);
  const one = new THREE.ExtrudeGeometry(sh, { depth: 0.014, bevelEnabled: true, bevelSize: 0.0028, bevelThickness: 0.0028, bevelSegments: 2, curveSegments: 4 });
  const spokesList: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 5; k++) {
    const g = one.clone();
    g.rotateZ((k * TAU) / 5);
    spokesList.push(g);
  }
  const spokes = merge(spokesList);
  const p = spokes.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getY(i));
    const t = Math.min(Math.max((r - 0.04) / 0.17, 0), 1);
    p.setZ(i, p.getZ(i) + 0.033 + (hw - 0.015 - 0.033) * t * t);
  }
  spokes.computeVertexNormals();
  setUV(spokes, 2);

  // visserie : écrous hexagonaux sur un PCD de 114,3 mm, cache-moyeu, valve
  const hwList: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 5; k++) {
    const a = (k * TAU) / 5 + Math.PI / 2;
    hwList.push(along(new THREE.CylinderGeometry(0.0105, 0.0105, 0.017, 6), 'z').translate(Math.cos(a) * 0.05715, Math.sin(a) * 0.05715, 0.059));
    hwList.push(along(new THREE.CylinderGeometry(0.0045, 0.0045, 0.019, 10), 'z').translate(Math.cos(a) * 0.05715, Math.sin(a) * 0.05715, 0.0585));
  }
  hwList.push(along(new THREE.CylinderGeometry(0.03, 0.034, 0.012, 32), 'z').translate(0, 0, 0.049));
  hwList.push(along(new THREE.CylinderGeometry(0.0035, 0.0035, 0.03, 8), 'z').translate(0, rr - 0.012, hw * 0.75));
  const hardware = merge(hwList);
  return { barrel: setUV(barrel, 2), spokes, hardware: setUV(hardware, 6) };
}

export interface BrakeParts {
  /** Tourne avec la roue. */
  disc: THREE.BufferGeometry;
  hub: THREE.BufferGeometry;
  /** Fixes (portés par le pivot de fusée). */
  caliperBody: THREE.BufferGeometry;
  /** Garniture intérieure (côté châssis) et extérieure, dessinées contre leur face de contact (z = 0 ; épaisseur 4 mm). */
  padIn: THREE.BufferGeometry;
  padOut: THREE.BufferGeometry;
  caliperHardware: THREE.BufferGeometry;
}

/** Cotes z (repère de roue) des faces extérieures des deux plateaux du disque : là où les garnitures viennent se plaquer. */
export const DISC_FACE_IN = -0.026;
export const DISC_FACE_OUT = 0.002;

function sector(r0: number, r1: number, half: number, z0: number, z1: number, bevel = 0.003): THREE.BufferGeometry {
  const n = 10;
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= n; i++) pts.push(new THREE.Vector2(r1 * Math.cos(-half + (2 * half * i) / n), r1 * Math.sin(-half + (2 * half * i) / n)));
  for (let i = n; i >= 0; i--) pts.push(new THREE.Vector2(r0 * Math.cos(-half + (2 * half * i) / n), r0 * Math.sin(-half + (2 * half * i) / n)));
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: z1 - z0 - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 4 });
  g.translate(0, 0, z0 + bevel);
  return g;
}

export function buildBrake(discRadiusWanted: number): BrakeParts {
  const discRadius = 0.165; // dessiné à 330 mm puis mis à l'échelle dans le plan du disque
  const k = discRadiusWanted / discRadius;
  const zc = -0.012;
  const ri = 0.098;
  const plate = (z0: number, z1: number): THREE.BufferGeometry => {
    const s = new THREE.Shape();
    s.absarc(0, 0, discRadius, 0, TAU, false);
    const h = new THREE.Path();
    h.absarc(0, 0, ri, 0, TAU, true);
    s.holes.push(h);
    // perçages croisés sur deux couronnes
    for (let k = 0; k < 36; k++) {
      for (const [rad, off] of [
        [0.122, 0],
        [0.146, 0.5],
      ] as const) {
        const a = ((k + off) / 36) * TAU;
        const hole = new THREE.Path();
        hole.absarc(Math.cos(a) * rad, Math.sin(a) * rad, 0.0042, 0, TAU, true);
        s.holes.push(hole);
      }
    }
    const g = new THREE.ExtrudeGeometry(s, { depth: z1 - z0, bevelEnabled: false, curveSegments: 10 });
    return g.translate(0, 0, z0);
  };
  const parts: THREE.BufferGeometry[] = [plate(zc - 0.014, zc - 0.0075), plate(zc + 0.0075, zc + 0.014)];
  // ailettes de ventilation incurvées
  for (let k = 0; k < 36; k++) {
    const a = (k / 36) * TAU;
    const g = box(discRadius - ri, 0.0035, 0.015, (discRadius + ri) / 2, 0, zc);
    g.rotateZ(a);
    // inclinaison de l'ailette : rotation autour de son centre
    parts.push(g);
  }
  // cloche (hat)
  const hat = new THREE.LatheGeometry(
    [
      [0.0, 0.034],
      [0.092, 0.034],
      [0.098, 0.01],
      [0.098, zc - 0.014],
      [ri - 0.004, zc - 0.014],
      [ri - 0.004, 0.006],
      [0.088, 0.03],
      [0.0, 0.03],
    ].map(([r, y]) => new THREE.Vector2(r, y)),
    40,
  );
  hat.rotateX(Math.PI / 2);
  const hatMesh = hat;
  const disc = merge([...parts, hatMesh]);

  const hub = merge([cyl(0.075, 0.014, 'z', 32).translate(0, 0, 0.028), cyl(0.042, 0.08, 'z', 24).translate(0, 0, -0.01)]);

  // étrier fixe à 4 pistons : corps intérieur, corps extérieur, pont, mâchoires
  const centerAng = Math.PI - 0.38; // à l'arrière de la roue, légèrement relevé
  const body = merge([
    sector(0.122, 0.182, 0.5, -0.062, -0.03),
    sector(0.122, 0.182, 0.5, 0.006, 0.036),
    sector(0.172, 0.19, 0.5, -0.062, 0.036),
  ]);
  body.rotateZ(centerAng);
  const padIn = sector(0.118, 0.166, 0.44, -0.004, 0, 0.0005);
  padIn.rotateZ(centerAng);
  const padOut = sector(0.118, 0.166, 0.44, 0, 0.004, 0.0005);
  padOut.rotateZ(centerAng);
  const hw: THREE.BufferGeometry[] = [];
  for (const da of [-0.3, 0.3]) {
    for (const rad of [0.142, 0.163]) {
      const a = centerAng + da;
      hw.push(along(new THREE.CylinderGeometry(0.0125, 0.0125, 0.004, 16), 'z').translate(Math.cos(a) * rad, Math.sin(a) * rad, 0.0375));
    }
  }
  const bleed = tubeBetween(v3(0, 0, 0), v3(0, 0.026, 0), 0.0045, 8);
  bleed.translate(Math.cos(centerAng + 0.35) * 0.19, Math.sin(centerAng + 0.35) * 0.19, 0.0);
  hw.push(bleed);
  // vis de fixation de l'étrier
  for (const da of [-0.42, 0.42]) {
    const a = centerAng + da;
    hw.push(along(new THREE.CylinderGeometry(0.008, 0.008, 0.02, 6), 'z').translate(Math.cos(a) * 0.15, Math.sin(a) * 0.15, -0.068));
  }
  const hwGeo = merge(hw);
  for (const g of [disc, body, padIn, padOut, hwGeo]) g.scale(k, k, 1);
  return { disc: setUV(disc, 3), hub: setUV(hub, 4), caliperBody: setUV(body, 3), padIn: setUV(padIn, 3), padOut: setUV(padOut, 3), caliperHardware: setUV(hwGeo, 6) };
}
