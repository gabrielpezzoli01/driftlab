import * as THREE from 'three';
import type { SuspensionGeometry } from '../../sim/suspensionGeometry';
import { along, at, box, cyl, flutedShaft, helixSpring, merge, roundedBox, setUV, sphere, tubeBetween, v3 } from '../geo';

/**
 * Repère "coin" (cg) : X avant, Y haut, Z vers l'extérieur de la voiture. Le côté gauche est obtenu par miroir (scale.z = -1).
 * Un point 2D de la géométrie [s, y] devient (0, y, s).
 */
export const p3 = (s: number, y: number, x = 0): THREE.Vector3 => v3(x, y, s);

export interface ArmParts {
  arm: THREE.BufferGeometry;
  rubber: THREE.BufferGeometry;
  steel: THREE.BufferGeometry;
}

/** Triangle de suspension en A, origine = axe de pivot (passant par les deux silentblocs, le long de X), rotule en (0, dy, ds). */
export function buildWishbone(inner: [number, number], ball: [number, number], spread: [number, number], tube = 0.0135): ArmParts {
  const dy = ball[1] - inner[1];
  const ds = ball[0] - inner[0];
  const front = v3(spread[0], 0, 0);
  const rear = v3(-spread[1], 0, 0);
  const b = v3(0, dy, ds);
  const arm = merge([
    tubeBetween(front, b, tube, 10),
    tubeBetween(rear, b, tube, 10),
    tubeBetween(v3(spread[0] * 0.35, 0, 0.0).add(v3(0, dy * 0.18, ds * 0.18)), v3(-spread[1] * 0.35, 0, 0).add(v3(0, dy * 0.18, ds * 0.18)), tube * 0.8, 8),
    sphere(tube * 1.7, 0, dy, ds, 14),
    // renfort de rotule
    tubeBetween(b, v3(0, dy * 0.8, ds * 0.8), tube * 1.9, 10, tube * 1.2),
  ]);
  const rubber = merge([along(new THREE.CylinderGeometry(0.0235, 0.0235, 0.05, 14), 'x').translate(spread[0], 0, 0), along(new THREE.CylinderGeometry(0.0235, 0.0235, 0.05, 14), 'x').translate(-spread[1], 0, 0)]);
  const steel = merge([along(new THREE.CylinderGeometry(0.0115, 0.0115, 0.066, 10), 'x').translate(spread[0], 0, 0), along(new THREE.CylinderGeometry(0.0115, 0.0115, 0.066, 10), 'x').translate(-spread[1], 0, 0)]);
  return { arm: setUV(arm, 4), rubber: setUV(rubber, 6), steel: setUV(steel, 6) };
}

export interface KnuckleParts {
  body: THREE.BufferGeometry;
  joints: THREE.BufferGeometry;
  /** Point d'attache de la biellette de direction dans le repère de fusée (origine = rotule basse). */
  tieRodPoint: THREE.Vector3;
}

/** Fusée, origine = rotule inférieure, axe de pivot vers la rotule supérieure ; moyeu au point (s,y) = hubRel. */
export function buildKnuckle(upperRel: [number, number], hubRel: [number, number]): KnuckleParts {
  const [us, uy] = upperRel;
  const [hs, hy] = hubRel;
  const shape = new THREE.Shape([
    new THREE.Vector2(-0.024, -0.02),
    new THREE.Vector2(hs + 0.028, hy - 0.085),
    new THREE.Vector2(hs + 0.028, hy + 0.06),
    new THREE.Vector2(us - 0.024, uy + 0.015),
    new THREE.Vector2(us + 0.02, uy - 0.01),
    new THREE.Vector2(hs - 0.03, hy + 0.01),
    new THREE.Vector2(0.018, 0.012),
  ]);
  const plate = new THREE.ExtrudeGeometry(shape, { depth: 0.024, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2, curveSegments: 4 });
  plate.translate(0, 0, -0.012);
  plate.rotateY(-Math.PI / 2); // (s, y, profondeur) -> (z, y, -x)
  const boss = cyl(0.05, 0.062, 'z', 28).translate(0, hy, hs - 0.0);
  const bossRing = cyl(0.058, 0.01, 'z', 28).translate(0, hy, hs - 0.03);
  const tie = v3(-0.118, hy - 0.035, hs - 0.005);
  const arm = tubeBetween(v3(-0.02, hy, hs - 0.01), tie, 0.011, 10);
  const lowerStud = tubeBetween(v3(0, 0, 0), v3(0, 0.03, 0.002), 0.008, 8, 0.012);
  const body = merge([plate, boss, bossRing, arm, lowerStud]);
  const joints = merge([sphere(0.021, 0, 0, 0, 14), sphere(0.019, 0, uy, us, 14), sphere(0.011, tie.x, tie.y, tie.z, 10)]);
  return { body: setUV(body, 4), joints: setUV(joints, 6), tieRodPoint: tie };
}

/** Ressort hélicoïdal : longueur unitaire en Y, centré sur l'axe (à mettre à l'échelle en Y). */
export const buildSpring = (): THREE.BufferGeometry => setUV(helixSpring(0.043, 0.0058, 7.5), 6);

/** Corps d'amortisseur (base en y=0, hauteur 0,34) + embase et butée ; la tige (unité) est séparée. */
export function buildDamperBody(): THREE.BufferGeometry {
  return setUV(
    merge([cyl(0.0265, 0.34, 'y', 20).translate(0, 0.17, 0), cyl(0.031, 0.012, 'y', 20).translate(0, 0.006, 0), cyl(0.0225, 0.08, 'y', 16).translate(0, 0.38, 0), sphere(0.014, 0, -0.01, 0, 10)]),
    5,
  );
}
export const buildDamperRod = (): THREE.BufferGeometry => setUV(cyl(0.0115, 1, 'y', 14).translate(0, 0.5, 0), 5);
export const buildDamperTop = (): THREE.BufferGeometry => setUV(merge([cyl(0.032, 0.02, 'y', 18), sphere(0.016, 0, 0.02, 0, 12)]), 5);

/** Biellette de direction / barre : tige unité le long de Y avec rotules aux deux extrémités. */
export const buildRod = (r = 0.0085): THREE.BufferGeometry => setUV(cyl(r, 1, 'y', 10).translate(0, 0.5, 0), 6);
export const buildBallEnd = (r = 0.013): THREE.BufferGeometry => sphere(r, 0, 0, 0, 10);

export interface ShaftParts {
  shaft: THREE.BufferGeometry; // unité le long de Y, cannelé
  jointOuter: THREE.BufferGeometry;
  jointInner: THREE.BufferGeometry;
  boot: THREE.BufferGeometry; // soufflet, origine à la base, longueur 0,09 le long de Y
}

/** Demi-arbre de transmission avec cardans homocinétiques et soufflets. */
export function buildHalfshaft(): ShaftParts {
  const shaft = flutedShaft(0.0135, 1, 8, 'y').translate(0, 0.5, 0);
  const jointOuter = merge([
    new THREE.LatheGeometry([new THREE.Vector2(0.0, 0), new THREE.Vector2(0.036, 0), new THREE.Vector2(0.042, 0.03), new THREE.Vector2(0.034, 0.062), new THREE.Vector2(0.02, 0.07), new THREE.Vector2(0, 0.07)], 24),
    sphere(0.02, 0, 0.07, 0, 12),
  ]);
  const jointInner = merge([cyl(0.045, 0.045, 'y', 24).translate(0, 0.0, 0), cyl(0.03, 0.03, 'y', 20).translate(0, 0.04, 0)]);
  const pts: THREE.Vector2[] = [];
  const folds = 7;
  for (let i = 0; i <= folds * 2; i++) {
    const t = i / (folds * 2);
    const r = 0.021 + 0.017 * (1 - t) + (i % 2 === 0 ? 0.0 : 0.007);
    pts.push(new THREE.Vector2(r, t * 0.09));
  }
  pts.push(new THREE.Vector2(0.0, 0.09));
  pts.unshift(new THREE.Vector2(0.0, 0));
  const boot = new THREE.LatheGeometry(pts, 20);
  return { shaft: setUV(shaft, 8), jointOuter: setUV(jointOuter, 5), jointInner: setUV(jointInner, 5), boot: setUV(boot, 5) };
}

/** Traverse / berceau : tubes entre les pivots de triangles gauche/droit + platines de fixation. */
export function buildCrossmember(geom: SuspensionGeometry, x: number, spread: number): THREE.BufferGeometry {
  const y = geom.lowerInner[1];
  const s = geom.lowerInner[0];
  const parts = [
    tubeBetween(v3(x + spread, y, -s), v3(x + spread, y, s), 0.022, 12),
    tubeBetween(v3(x - spread, y, -s), v3(x - spread, y, s), 0.022, 12),
    tubeBetween(v3(x, y + 0.03, -s), v3(x, y + 0.03, s), 0.018, 12),
  ];
  for (const sg of [-1, 1]) {
    parts.push(roundedBox(0.34, 0.012, 0.06, 0.004).translate(x, y + 0.03, sg * (s + 0.01)).rotateY(0));
    parts.push(at(box(0.02, 0.07, 0.02), x + spread, y + 0.04, sg * s));
    parts.push(at(box(0.02, 0.07, 0.02), x - spread, y + 0.04, sg * s));
  }
  return setUV(merge(parts), 4);
}
