import * as THREE from 'three';
import type { FuelSpec } from '../../sim/fuel';
import { cyl, merge, roundedBox, setUV, sphere, tubeBetween, v3 } from '../geo';

export interface FuelParts {
  shell: THREE.BufferGeometry;
  fittings: THREE.BufferGeometry;
  line: THREE.BufferGeometry;
  /** Volume de carburant : base à y = 0, sommet à y = 1 (le dessus est déplacé à chaque image selon la surface libre). */
  liquid: THREE.BufferGeometry;
  gridX: number;
  gridZ: number;
}

/** Réservoir en selle derrière l'essieu arrière, goulot de remplissage vers le flanc droit, pompe, ligne vers le moteur. Repère châssis. */
export function buildFuelParts(spec: FuelSpec): FuelParts {
  const t = spec.tank;
  const shell = roundedBox(t.lx, t.ly, t.lz, 0.02, 3);
  // nervures de renfort sur le dessus
  const ribs: THREE.BufferGeometry[] = [];
  for (let i = -2; i <= 2; i++) ribs.push(roundedBox(0.012, 0.012, t.lz * 0.9, 0.004).translate((i * t.lx) / 6, t.ly / 2 + 0.003, 0));
  const neck = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3([v3(t.cx - 0.2, t.cy + t.ly / 2 - 0.02, t.cz + t.lz / 2 - 0.05), v3(t.cx - 0.28, t.cy + 0.1, t.cz + 0.58), v3(t.cx - 0.2, t.cy + 0.26, 0.86), v3(t.cx - 0.12, t.cy + 0.34, 0.89)]),
    24,
    0.026,
    12,
    false,
  );
  const cap = merge([cyl(0.045, 0.018, 'z', 20).translate(t.cx - 0.12, t.cy + 0.34, 0.9), cyl(0.032, 0.012, 'z', 16).translate(t.cx - 0.12, t.cy + 0.34, 0.915)]);
  const pump = merge([cyl(0.055, 0.03, 'y', 20).translate(t.cx + spec.pickup.x, t.cy + t.ly / 2 + 0.012, t.cz + spec.pickup.z), sphere(0.02, t.cx + spec.pickup.x, t.cy + t.ly / 2 + 0.035, t.cz + spec.pickup.z, 10)]);
  const fittings = merge([neck, cap, pump, ...ribs]);
  const line = new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3([v3(t.cx + spec.pickup.x, t.cy + t.ly / 2 + 0.03, t.cz + spec.pickup.z), v3(t.cx + 0.3, -0.31, 0.2), v3(-0.9, -0.335, 0.2), v3(0.5, -0.33, 0.19), v3(1.0, -0.2, 0.18)]),
    120,
    0.007,
    8,
    false,
  );
  const gridX = 14;
  const gridZ = 10;
  const liquid = new THREE.BoxGeometry(t.lx * 0.985, 1, t.lz * 0.985, gridX, 1, gridZ);
  liquid.translate(0, 0.5, 0);
  void tubeBetween;
  return { shell: setUV(shell, 4), fittings: setUV(fittings, 5), line: setUV(line, 6), liquid, gridX, gridZ };
}
