import * as THREE from 'three';
import type { EngineSpec, GearboxSpec } from '../../vehicles/types';
import { along, box, cyl, flutedShaft, gearGeometry, merge, roundedBox, setUV, sphere, tubeBetween, v3 } from '../geo';

const TAU = Math.PI * 2;

/** Place un engrenage (axe Z dans sa définition) sur l'axe X, avec un déphasage des dents dans l'espace de la forme. */
function gearAlongX(teeth: number, module: number, width: number, bore: number, phase = 0, hub = 0): THREE.BufferGeometry {
  const g = gearGeometry(teeth, module, width, bore, hub);
  g.rotateZ(phase);
  g.rotateY(Math.PI / 2); // (x,y,z) -> (z,y,-x) : l'angle de forme φ devient (Y,Z) = (r·sinφ, -r·cosφ)
  return g;
}

/**
 * Déphasage de dents pour que deux pignons parallèles (axe X, B situé sous A, ligne de centres = -Y) engrènent
 * (dent contre creux). Recherche numérique du déphasage de B minimisant l'interpénétration le long de la zone de contact.
 */
export function meshPhase(nA: number, nB: number): number {
  const pA = TAU / nA;
  const pB = TAU / nB;
  const phiAB = -Math.PI / 2;
  const phiBA = Math.PI / 2;
  const bump = (t: number): number => {
    const f = t - Math.round(t);
    return Math.max(0, 1 - Math.abs(f) / 0.3);
  };
  let best = 0;
  let bestScore = Infinity;
  const steps = 720;
  for (let s = 0; s < steps; s++) {
    const rot = (s / steps) * pB;
    let sum = 0;
    for (let d = -0.2; d <= 0.2; d += 0.01) {
      const a = bump((phiAB + d) / pA);
      // points en regard : un déplacement δ sur A correspond à ε = -δ·rA/rB sur B (même déplacement tangent)
      const b = bump((phiBA - (d * nA) / nB - rot) / pB);
      sum += a * b;
    }
    if (sum < bestScore) {
      bestScore = sum;
      best = rot;
    }
  }
  return best;
}

export interface CrankParts {
  crank: THREE.BufferGeometry;
  flywheel: THREE.BufferGeometry;
  clutch: THREE.BufferGeometry;
  pulley: THREE.BufferGeometry;
}

export const CYL_PITCH = 0.092;
/** Position longitudinale locale (m) du cylindre i (0 = avant). */
export const cylX = (i: number, n: number): number => ((n - 1) / 2 - i) * CYL_PITCH;

/** Vilebrequin plat à 5 paliers pour un 4 cylindres ; l'axe est X, les manetons ont les phases de l'ordre d'allumage. */
export function buildCrankshaft(spec: EngineSpec, phases: number[]): CrankParts {
  const n = spec.cylinders;
  const r = spec.stroke / 2;
  const parts: THREE.BufferGeometry[] = [];
  const web = (x: number, alpha: number): THREE.BufferGeometry => {
    // coordonnées de forme (a,b) = (r·sinα, r·cosα) ; extrusion le long de X après rotation
    const ux = Math.sin(alpha);
    const uy = Math.cos(alpha);
    const vx = Math.cos(alpha);
    const vy = -Math.sin(alpha);
    const mk = (s: THREE.Shape): THREE.BufferGeometry => {
      const g = new THREE.ExtrudeGeometry(s, { depth: 0.014, bevelEnabled: false, curveSegments: 10 });
      g.translate(0, 0, -0.007);
      g.rotateY(Math.PI / 2);
      return g.translate(x, 0, 0);
    };
    const disc = new THREE.Shape();
    disc.absarc(0, 0, 0.036, 0, TAU, false);
    const pin = new THREE.Shape();
    pin.absarc(ux * r, uy * r, 0.03, 0, TAU, false);
    const bar = new THREE.Shape([
      new THREE.Vector2(vx * 0.028, vy * 0.028),
      new THREE.Vector2(ux * r + vx * 0.028, uy * r + vy * 0.028),
      new THREE.Vector2(ux * r - vx * 0.028, uy * r - vy * 0.028),
      new THREE.Vector2(-vx * 0.028, -vy * 0.028),
    ]);
    const cw: THREE.Vector2[] = [new THREE.Vector2(0, 0)];
    for (let k = -8; k <= 8; k++) {
      const t = (k / 8) * 1.2;
      cw.push(new THREE.Vector2(-ux * Math.cos(t) * 0.066 + vx * Math.sin(t) * 0.066, -uy * Math.cos(t) * 0.066 + vy * Math.sin(t) * 0.066));
    }
    return merge([mk(disc), mk(pin), mk(bar), mk(new THREE.Shape(cw))]);
  };
  const mains = n + 1;
  for (let m = 0; m < mains; m++) {
    const x = ((n) / 2 - m) * CYL_PITCH;
    parts.push(cyl(0.027, 0.032, 'x', 24).translate(x, 0, 0));
  }
  for (let i = 0; i < n; i++) {
    const x = cylX(i, n);
    const a = phases[i];
    parts.push(cyl(0.0245, 0.048, 'x', 22).translate(x, r * Math.cos(a), -r * Math.sin(a)));
    parts.push(web(x - 0.0235, a), web(x + 0.0235, a));
  }
  const xf = (n / 2) * CYL_PITCH;
  parts.push(cyl(0.02, 0.05, 'x', 18).translate(xf + 0.045, 0, 0), cyl(0.04, 0.012, 'x', 24).translate(-xf - 0.02, 0, 0));
  const crank = merge(parts);

  // volant moteur : disque + couronne de démarreur à dents (vraie géométrie)
  const flywheel = merge([cyl(0.128, 0.026, 'x', 48).translate(0, 0, 0), gearAlongX(120, 0.00236, 0.014, 0.1245, 0).translate(0.002, 0, 0), cyl(0.05, 0.034, 'x', 24).translate(0, 0, 0)]);
  flywheel.translate(-xf - 0.045, 0, 0);
  const clutch = merge([cyl(0.118, 0.012, 'x', 48).translate(-0.04, 0, 0), cyl(0.098, 0.02, 'x', 48, 0.12).translate(-0.056, 0, 0), cyl(0.034, 0.03, 'x', 24).translate(-0.068, 0, 0)]);
  clutch.translate(-xf - 0.045, 0, 0);
  const pulley = merge([cyl(0.062, 0.022, 'x', 40).translate(xf + 0.06, 0, 0), cyl(0.07, 0.006, 'x', 40).translate(xf + 0.075, 0, 0)]);
  return { crank: setUV(crank, 6), flywheel: setUV(flywheel, 6), clutch: setUV(clutch, 6), pulley: setUV(pulley, 6) };
}

/** Piston : origine = axe de l'axe de piston, haut du piston vers +Y ; trois gorges de segments, jupe, axe de piston (le long de X). */
export function buildPiston(spec: EngineSpec): THREE.BufferGeometry {
  const R = spec.bore / 2 - 0.0005;
  const g = R - 0.0022;
  const pts: [number, number][] = [
    [0, 0.0145],
    [R * 0.8, 0.0145],
    [R, 0.0125],
    [R, 0.007],
    [g, 0.007],
    [g, 0.0045],
    [R, 0.0045],
    [R, 0.002],
    [g, 0.002],
    [g, -0.0005],
    [R, -0.0005],
    [R, -0.0035],
    [g, -0.0035],
    [g, -0.0065],
    [R, -0.0065],
    [R, -0.036],
    [R - 0.0035, -0.036],
    [R - 0.0035, -0.012],
    [0, -0.012],
  ];
  const body = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 36);
  const pin = cyl(0.011, 0.07, 'x', 14);
  const bosses = merge([cyl(0.017, 0.016, 'x', 12).translate(0.025, 0, 0), cyl(0.017, 0.016, 'x', 12).translate(-0.025, 0, 0)]);
  return setUV(merge([body, pin, bosses]), 8);
}

/** Bielle : origine = grosse tête, petite tête en (0, l, 0) ; mouvement dans le plan YZ. */
export function buildConrod(spec: EngineSpec): THREE.BufferGeometry {
  const l = spec.rodLength;
  const eye = (r0: number, r1: number, w: number): THREE.BufferGeometry => {
    const s = new THREE.Shape();
    s.absarc(0, 0, r1, 0, TAU, false);
    const h = new THREE.Path();
    h.absarc(0, 0, r0, 0, TAU, true);
    s.holes.push(h);
    const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false, curveSegments: 18 });
    g.translate(0, 0, -w / 2);
    g.rotateY(Math.PI / 2);
    return g;
  };
  const beam = new THREE.Shape([new THREE.Vector2(-0.0125, 0.02), new THREE.Vector2(0.0125, 0.02), new THREE.Vector2(0.008, l - 0.016), new THREE.Vector2(-0.008, l - 0.016)]);
  const beamG = new THREE.ExtrudeGeometry(beam, { depth: 0.011, bevelEnabled: false });
  beamG.translate(0, 0, -0.0055);
  beamG.rotateY(Math.PI / 2); // la forme (a,b) devient (Z,Y), profondeur sur X
  const parts = [eye(0.0248, 0.034, 0.025), eye(0.0112, 0.0185, 0.024).translate(0, l, 0), beamG];
  parts.push(box(0.029, 0.01, 0.006, 0, 0, 0.032).rotateX(0), cyl(0.004, 0.034, 'x', 8).translate(0, -0.03, 0.017));
  return setUV(merge(parts), 8);
}

export interface BlockParts {
  block: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  cover: THREE.BufferGeometry;
  pan: THREE.BufferGeometry;
  bell: THREE.BufferGeometry;
  intake: THREE.BufferGeometry;
  manifold: THREE.BufferGeometry;
}

/** Carter-cylindres (transparent dans le rendu), culasse, cache-culbuteurs, carter d'huile, cloche d'embrayage, admission, échappement. */
export function buildBlock(spec: EngineSpec): BlockParts {
  const n = spec.cylinders;
  const len = n * CYL_PITCH + 0.06;
  const deck = 0.2;
  const block = merge([roundedBox(len, deck + 0.06, 0.22, 0.012).translate(0, (deck - 0.06) / 2, 0), cyl(0.07, 0.012, 'x', 24).translate(len / 2 + 0.006, 0, 0)]);
  const bores: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) bores.push(new THREE.CylinderGeometry(0.0455, 0.0455, deck - 0.03, 28, 1, true).translate(cylX(i, n), (deck - 0.03) / 2 + 0.03, 0));
  const head = merge([roundedBox(len, 0.1, 0.21, 0.01).translate(0, deck + 0.05, 0), ...Array.from({ length: n }, (_, i) => cyl(0.014, 0.05, 'y', 10).translate(cylX(i, n), deck + 0.1, 0.045))]);
  const cover = merge([roundedBox(len - 0.04, 0.045, 0.15, 0.01).translate(0, deck + 0.122, 0), ...Array.from({ length: 5 }, (_, i) => box(0.006, 0.012, 0.15, ((i - 2) * (len - 0.08)) / 4, deck + 0.15, 0))]);
  const pan = merge([roundedBox(len - 0.02, 0.1, 0.24, 0.02).translate(0, -0.12, 0), roundedBox(len * 0.55, 0.06, 0.2, 0.02).translate(-0.05, -0.2, 0)]);
  const bell = merge([new THREE.CylinderGeometry(0.17, 0.2, 0.1, 40, 1, true).rotateZ(Math.PI / 2).translate(-len / 2 - 0.05, 0, 0), cyl(0.045, 0.06, 'x', 20).translate(-len / 2 - 0.11, -0.12, 0.13)]);
  // admission : plenum + 4 conduits vers la culasse (côté -Z)
  const intakeParts: THREE.BufferGeometry[] = [cyl(0.045, len * 0.92, 'x', 24).translate(0, deck + 0.09, -0.185), sphere(0.045, len * 0.46, deck + 0.09, -0.185, 18)];
  for (let i = 0; i < n; i++) {
    const x = cylX(i, n);
    const c = new THREE.CatmullRomCurve3([v3(x, deck + 0.075, -0.185), v3(x, deck + 0.05, -0.15), v3(x, deck + 0.035, -0.115)]);
    intakeParts.push(new THREE.TubeGeometry(c, 10, 0.021, 12, false));
  }
  intakeParts.push(tubeBetween(v3(-len * 0.46, deck + 0.09, -0.185), v3(-len * 0.46 - 0.03, deck + 0.09, -0.26), 0.038, 18));
  // échappement : 4 tubes primaires vers un collecteur (côté +Z)
  const man: THREE.BufferGeometry[] = [];
  const collector = v3(cylX(n - 1, n) - 0.04, deck - 0.02, 0.27);
  for (let i = 0; i < n; i++) {
    const x = cylX(i, n);
    const c = new THREE.CatmullRomCurve3([v3(x, deck + 0.03, 0.105), v3(x, deck + 0.02, 0.15), v3(x * 0.4 + collector.x * 0.6, deck - 0.01, 0.23), collector.clone()]);
    man.push(new THREE.TubeGeometry(c, 14, 0.0155, 10, false));
  }
  man.push(sphere(0.026, collector.x, collector.y, collector.z, 12));
  return {
    block: setUV(merge([block, ...bores]), 5),
    head: setUV(head, 5),
    cover: setUV(cover, 5),
    pan: setUV(pan, 5),
    bell: setUV(bell, 5),
    intake: setUV(merge(intakeParts), 5),
    manifold: setUV(merge(man), 5),
  };
}

export const COLLECTOR_LOCAL = (spec: EngineSpec): THREE.Vector3 => v3(cylX(spec.cylinders - 1, spec.cylinders) - 0.04, 0.18, 0.27);

export interface GearboxParts {
  casing: THREE.BufferGeometry;
  inputShaft: THREE.BufferGeometry;
  counterShaft: THREE.BufferGeometry;
  mainShaft: THREE.BufferGeometry;
  /** Pignons libres de l'arbre secondaire, un par rapport (dents = secondaire). */
  freeGears: THREE.BufferGeometry[];
  /** Pignons fixes du contre-arbre. */
  fixedGears: THREE.BufferGeometry[];
  inputGear: THREE.BufferGeometry;
  counterInputGear: THREE.BufferGeometry;
  centerDistance: number;
  gearX: number[];
}

/**
 * Boîte à 3 arbres. Origine = axe de l'arbre primaire (aligné sur le secondaire), x = 0 côté embrayage, la boîte s'étend vers -X.
 * L'entraxe constant impose somme des dents = constante ; le module de chaque paire en découle.
 */
export function buildGearbox(spec: GearboxSpec): GearboxParts {
  const Cd = 0.088;
  const w = 0.022;
  const x0 = -0.14;
  const dx = 0.058;
  const gearX = spec.forwardPairs.map((_, k) => x0 - k * dx);
  const [nIn, nCs] = spec.inputStage;
  const m0 = (2 * Cd) / (nIn + nCs);
  const inX = -0.045;
  const inputGear = gearAlongX(nIn, m0, w, 0.014, 0, 0.022).translate(inX, 0, 0);
  const ph0 = meshPhase(nIn, nCs);
  const counterInputGear = gearAlongX(nCs, m0, w, 0.014, ph0).translate(inX, -Cd, 0);
  const free: THREE.BufferGeometry[] = [];
  const fixed: THREE.BufferGeometry[] = [];
  spec.forwardPairs.forEach(([nc, no], k) => {
    const m = (2 * Cd) / (nc + no);
    // secondaire en haut (A, phase 0), contre-arbre en bas (B, déphasé pour engrener)
    fixed.push(gearAlongX(nc, m, w, 0.014, meshPhase(no, nc)).translate(gearX[k], -Cd, 0));
    free.push(gearAlongX(no, m, w, 0.0215, 0, 0.027).translate(gearX[k], 0, 0));
  });
  const casingParts = [
    roundedBox(0.54, 0.34, 0.26, 0.03).translate(-0.29, -Cd / 2 - 0.0, 0),
    cyl(0.12, 0.05, 'x', 32).translate(0.02, 0, 0),
    cyl(0.07, 0.18, 'x', 24).translate(-0.62, 0, 0),
  ];
  const casing = merge(casingParts);
  const inputShaft = merge([flutedShaft(0.02, 0.24, 10, 'x').translate(0.1, 0, 0), cyl(0.026, 0.05, 'x', 18).translate(-0.02, 0, 0)]);
  const counterShaft = merge([cyl(0.024, 0.48, 'x', 20).translate(-0.27, -Cd, 0), cyl(0.017, 0.06, 'x', 14).translate(-0.545, -Cd, 0)]);
  const mainParts: THREE.BufferGeometry[] = [flutedShaft(0.021, 0.5, 10, 'x').translate(-0.36, 0, 0), cyl(0.036, 0.026, 'x', 24).translate(-0.62, 0, 0), cyl(0.05, 0.012, 'x', 24).translate(-0.64, 0, 0)];
  // synchroniseurs
  for (let k = 0; k < spec.forwardPairs.length; k += 2) mainParts.push(cyl(0.04, 0.022, 'x', 24).translate(gearX[k] - dx / 2, 0, 0));
  return {
    casing: setUV(casing, 5),
    inputShaft: setUV(inputShaft, 6),
    counterShaft: setUV(counterShaft, 6),
    mainShaft: setUV(merge(mainParts), 6),
    freeGears: free.map((g) => setUV(g, 8)),
    fixedGears: fixed.map((g) => setUV(g, 8)),
    inputGear: setUV(inputGear, 8),
    counterInputGear: setUV(counterInputGear, 8),
    centerDistance: Cd,
    gearX,
  };
}

export interface DiffParts {
  housing: THREE.BufferGeometry;
  ringCarrier: THREE.BufferGeometry; // couronne + boîtier de satellites (tourne avec le porte-satellites)
  spider: THREE.BufferGeometry; // un satellite (axe Y)
  sideGear: THREE.BufferGeometry; // un planétaire (axe Z)
  pinion: THREE.BufferGeometry; // pignon d'attaque (axe X)
  flange: THREE.BufferGeometry;
}

/** Pont arrière : origine = centre de couronne, axe latéral Z, pignon d'attaque vers +X. */
export function buildDifferential(finalDrive: [number, number]): DiffParts {
  const [np, nr] = finalDrive;
  const module = 0.0044;
  const rr = (nr * module) / 2;
  const ring = gearGeometry(nr, module, 0.022, rr - 0.03);
  const carrier = merge([cyl(0.075, 0.1, 'z', 32), cyl(0.082, 0.01, 'z', 32).translate(0, 0, 0.044), cyl(0.082, 0.01, 'z', 32).translate(0, 0, -0.044), cyl(0.0115, 0.16, 'y', 12)]);
  const spider = gearGeometry(12, 0.0034, 0.014, 0.0115);
  spider.rotateX(Math.PI / 2); // axe Z -> axe Y
  const side = gearGeometry(12, 0.0034, 0.014, 0.014, 0);
  const pin = along(gearGeometry(np, module, 0.03, 0.012, 0.016), 'z');
  pin.rotateY(Math.PI / 2);
  const pinion = merge([pin, flutedShaft(0.016, 0.12, 8, 'x').translate(0.075, 0, 0)]);
  const housing = merge([
    new THREE.SphereGeometry(0.125, 28, 18).scale(1.05, 1, 1.15),
    cyl(0.032, 0.22, 'z', 20).translate(0, 0, 0.17),
    cyl(0.032, 0.22, 'z', 20).translate(0, 0, -0.17),
    cyl(0.055, 0.12, 'x', 24).translate(0.15, 0, 0),
  ]);
  const flange = merge([cyl(0.048, 0.012, 'x', 28).translate(0.215, 0, 0), cyl(0.02, 0.03, 'x', 14).translate(0.205, 0, 0)]);
  return { housing: setUV(housing, 5), ringCarrier: setUV(merge([ring, carrier]), 8), spider: setUV(spider, 10), sideGear: setUV(side, 10), pinion: setUV(pinion, 8), flange: setUV(flange, 6) };
}

/** Arbre de transmission : longueur unité le long de X (à mettre à l'échelle), cannelé + croisillons de cardans aux extrémités. */
export function buildPropshaft(): { tube: THREE.BufferGeometry; joint: THREE.BufferGeometry } {
  const tube = flutedShaft(0.0295, 1, 6, 'x').translate(0.5, 0, 0);
  const joint = merge([
    cyl(0.0095, 0.07, 'y', 10),
    cyl(0.0095, 0.07, 'z', 10),
    cyl(0.027, 0.016, 'x', 18).translate(0.026, 0, 0),
    cyl(0.027, 0.016, 'x', 18).translate(-0.026, 0, 0),
    box(0.02, 0.016, 0.07),
  ]);
  return { tube: setUV(tube, 6), joint: setUV(joint, 6) };
}

/** Ligne d'échappement dans le repère châssis (X avant, Y haut, Z droite) : tuyau, silencieux, embouts. */
export function buildExhaust(collector: THREE.Vector3): THREE.BufferGeometry {
  const pts = [collector, v3(collector.x - 0.1, collector.y - 0.1, collector.z - 0.03), v3(collector.x - 0.22, -0.28, 0.27), v3(0.7, -0.335, 0.3), v3(0.1, -0.345, 0.3), v3(-0.8, -0.345, 0.3), v3(-1.5, -0.335, 0.3), v3(-1.75, -0.325, 0.3)];
  const pipe = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.3), 120, 0.03, 14, false);
  const muffler = merge([
    cyl(0.1, 0.62, 'x', 32).translate(-2.05, -0.305, 0.3),
    cyl(0.1, 0.004, 'x', 32).translate(-1.74, -0.305, 0.3),
    cyl(0.1, 0.004, 'x', 32).translate(-2.36, -0.305, 0.3),
    cyl(0.045, 0.14, 'x', 20).translate(-2.4, -0.3, 0.255),
    cyl(0.045, 0.14, 'x', 20).translate(-2.4, -0.3, 0.345),
  ]);
  return setUV(merge([pipe, muffler]), 4);
}
