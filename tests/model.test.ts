import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { describe, expect, it } from 'vitest';
import { DEFAULT_WHEEL_TOKENS, detectWheels, nameMatches, orientationMatrix, prepareModel, wordsOf, type CarModelManifest, type FitTarget } from '../src/render/carModel';
import { inspectGlb } from '../src/tools/glb';
import { sportCoupe as car } from '../src/vehicles/sportCoupe';
import { buildToyCarGlb } from './helpers/toyCar';

const a = car.wheelbase * (1 - car.frontWeight);
const b = car.wheelbase * car.frontWeight;
const target: FitTarget = {
  wheelbase: car.wheelbase,
  frontX: a,
  rearX: -b,
  wheelCenterY: -car.cgHeight + (car.front.tire.radius + car.rear.tire.radius) / 2,
  trackHalf: (car.front.trackHalf + car.rear.trackHalf) / 2,
  wheelRadius: (car.front.tire.radius + car.rear.tire.radius) / 2,
  length: car.length,
};

const parse = (glb: Uint8Array): Promise<THREE.Group> =>
  new Promise((res, rej) => new GLTFLoader().parse(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer, '', (g) => res(g.scene), rej));

describe('reconnaissance des noms', () => {
  it('« trim » n\'est pas « rim », « steeringwheel » et « wheelarch » ne sont pas des roues, « Brake_Light » non plus', () => {
    expect(nameMatches('Trim', DEFAULT_WHEEL_TOKENS)).toBe(false);
    expect(nameMatches('SteeringWheel', DEFAULT_WHEEL_TOKENS)).toBe(false);
    expect(nameMatches('WheelArch_FL', DEFAULT_WHEEL_TOKENS)).toBe(false);
    expect(nameMatches('Brake_Light', DEFAULT_WHEEL_TOKENS)).toBe(false);
    expect(nameMatches('Wheel_FL', DEFAULT_WHEEL_TOKENS)).toBe(true);
    expect(nameMatches('FrontLeftTire.001', DEFAULT_WHEEL_TOKENS)).toBe(true);
    expect(nameMatches('rim_rear', DEFAULT_WHEEL_TOKENS)).toBe(true);
    expect(wordsOf('FrontLeft_Wheel.001')).toEqual(['front', 'left', 'wheel', '001']);
  });
});

describe('orientation', () => {
  const apply = (f: '+x' | '-x' | '+z' | '-z', up: '+y' | '+z' | '-y', v: number[]): number[] => {
    const m = orientationMatrix(f as never, up as never);
    const p = new THREE.Vector3(...v).applyMatrix4(m);
    return [p.x, p.y, p.z].map((x) => Math.round(x * 1e6) / 1e6);
  };
  it('avant glTF (+z) → X châssis ; haut (+y) → Y ; droite de la voiture → +Z châssis', () => {
    expect(apply('+z', '+y', [0, 0, 1])).toEqual([1, 0, 0]); // avant
    expect(apply('+z', '+y', [0, 1, 0])).toEqual([0, 1, 0]); // haut
    expect(apply('+z', '+y', [-1, 0, 0])).toEqual([0, 0, 1]); // en glTF la droite de la voiture est -x
  });
  it('autres conventions : Blender (avant -y... ) et avant +x', () => {
    expect(apply('+x', '+y', [1, 0, 0])).toEqual([1, 0, 0]);
    expect(apply('-z', '+y', [0, 0, -1])).toEqual([1, 0, 0]);
    expect(apply('+x', '+z', [0, 0, 1])).toEqual([0, 1, 0]);
  });
  it('rejette des axes non orthogonaux', () => {
    expect(() => orientationMatrix('+z', '+z')).toThrow();
  });
});

describe('inspecteur GLB', () => {
  it('lit le GLB jouet : triangles, dimensions, roues, empattement', () => {
    const r = inspectGlb(buildToyCarGlb());
    expect(r.triangles).toBeGreaterThan(100);
    expect(r.guess.forwardAxis).toBe('z');
    expect(r.guess.lengthM).toBeCloseTo(4.675, 2); // caisse 4,5 m + calandre en saillie
    expect(r.wheels.found).toBe(true);
    expect(r.wheels.wheelbaseM).toBeCloseTo(2.7, 2);
    expect(r.wheels.trackM).toBeCloseTo(1.55, 2);
    expect(r.wheels.radiusM).toBeCloseTo(0.33, 2);
    expect(r.errors).toEqual([]);
    expect(r.warnings.some((w) => w.includes('licence'))).toBe(true);
  });
  it('licence présente → plus d\'avertissement ; unités en centimètres devinées', () => {
    const r = inspectGlb(buildToyCarGlb({ license: 'CC-BY-4.0', scale: 100 }));
    expect(r.warnings.some((w) => w.includes('licence'))).toBe(false);
    expect(r.guess.units).toBe(0.01);
    expect(r.wheels.wheelbaseM).toBeCloseTo(2.7, 2);
  });
  it('signale des roues non identifiables et un empattement hors plage', () => {
    expect(inspectGlb(buildToyCarGlb({ noWheelNames: true })).wheels.found).toBe(false);
    expect(inspectGlb(buildToyCarGlb({ wheelbase: 3.4 })).warnings.some((w) => w.includes('empattement'))).toBe(true);
  });
  it('refuse un fichier qui n\'est pas un GLB', () => {
    expect(() => inspectGlb(new Uint8Array(64))).toThrow();
  });
});

describe('recalage du modèle sur la physique (statique)', () => {
  const manifest: CarModelManifest = { file: 'car.glb' };

  it('les roues du modèle tombent sur les moyeux physiques (avant, arrière, hauteur, voie centrée)', async () => {
    const scene = await parse(buildToyCarGlb({ wheelbase: 2.7, track: 1.55, radius: 0.33 }));
    const res = prepareModel(scene, manifest, target, null);
    res.root.updateMatrixWorld(true);
    const w = detectWheels(res.root, DEFAULT_WHEEL_TOKENS.concat([]))!;
    // les roues sont masquées mais leur boîte englobante reste mesurable
    expect(w).not.toBeNull();
    const fx = (w.centers.FL.x + w.centers.FR.x) / 2;
    const rx = (w.centers.RL.x + w.centers.RR.x) / 2;
    expect(fx).toBeCloseTo(a, 3);
    expect(rx).toBeCloseTo(-b, 3);
    expect(w.centers.FL.y).toBeCloseTo(target.wheelCenterY, 3);
    expect(w.centers.FL.z).toBeLessThan(0); // gauche = -Z
    expect(w.centers.FR.z).toBeGreaterThan(0);
    expect(w.centers.FL.z + w.centers.FR.z).toBeCloseTo(0, 3);
    expect(res.fit.scale).toBeCloseTo(car.wheelbase / 2.7, 4);
  });

  it('avertit quand le rayon, la voie ou l\'échelle s\'écartent de la physique', async () => {
    const big = prepareModel(await parse(buildToyCarGlb({ wheelbase: 2.7, track: 2.2, radius: 0.47 })), manifest, target, null);
    expect(big.warnings.length).toBeGreaterThanOrEqual(2); // voie et rayon
    const long = prepareModel(await parse(buildToyCarGlb({ wheelbase: 3.4 })), manifest, target, null);
    expect(long.warnings.some((w) => w.includes('échelle'))).toBe(true);
    const ok = prepareModel(await parse(buildToyCarGlb({ wheelbase: 2.62, track: 2 * target.trackHalf, radius: target.wheelRadius })), manifest, target, null);
    expect(ok.warnings).toEqual([]);
  });

  it('masque les roues du modèle mais pas le volant, les feux stop, les garnitures ni les passages de roue', async () => {
    const scene = await parse(buildToyCarGlb());
    prepareModel(scene, manifest, target, null);
    const vis = (n: string): boolean => {
      const o = scene.getObjectByName(n)!;
      return o.visible;
    };
    expect(vis('Wheel_FL')).toBe(false);
    expect(vis('Wheel_RR')).toBe(false);
    for (const keep of ['SteeringWheel', 'Trim', 'Brake_Light', 'WheelArch_FL', 'Body', 'Windows']) expect(vis(keep)).toBe(true);
  });

  it('classe l\'habitacle et l\'extérieur, repeint la caisse, garde le volant du modèle visible', async () => {
    const scene = await parse(buildToyCarGlb());
    const res = prepareModel(scene, manifest, target, null);
    expect(res.hasInterior).toBe(true);
    const ext = res.exterior.map((o) => o.name);
    expect(ext).toContain('Body');
    expect(ext).not.toContain('Seats');
  });

  it('sans noms de roue : ajustement de repli sur la longueur avec avertissement', async () => {
    const res = prepareModel(await parse(buildToyCarGlb({ noWheelNames: true })), manifest, target, null);
    expect(res.warnings.some((w) => w.includes('introuvables'))).toBe(true);
    const box = new THREE.Box3().setFromObject(res.root);
    expect(box.max.x - box.min.x).toBeCloseTo(car.length, 1);
    expect(box.max.x).toBeCloseTo(a + 0.78, 2);
  });

  it('les décalages manuels du manifeste sont appliqués', async () => {
    const base = prepareModel(await parse(buildToyCarGlb()), manifest, target, null);
    const moved = prepareModel(await parse(buildToyCarGlb()), { ...manifest, offset: [0.05, 0.02, 0] }, target, null);
    const pb = new THREE.Box3().setFromObject(base.root);
    const pm = new THREE.Box3().setFromObject(moved.root);
    expect(pm.min.x - pb.min.x).toBeCloseTo(0.05, 4);
    expect(pm.min.y - pb.min.y).toBeCloseTo(0.02, 4);
  });
});

import { exportAdjustments, findSteeringWheel, smallestEigenvector } from '../src/render/carModel';

describe('recalage avancé', () => {
  it('trackFit "squash" amène les roues sur la voie physique sans changer l\'empattement', async () => {
    const res = prepareModel(await parse(buildToyCarGlb({ wheelbase: 2.7, track: 2.2 })), { file: 'x', trackFit: 'squash' }, target, null);
    res.root.updateMatrixWorld(true);
    const w = detectWheels(res.root, DEFAULT_WHEEL_TOKENS)!;
    expect(w.centers.FR.z - w.centers.FL.z).toBeCloseTo(2 * target.trackHalf, 3);
    expect((w.centers.FL.x + w.centers.FR.x) / 2).toBeCloseTo(a, 3);
    expect(res.fit.lateralScale).toBeLessThan(0.85);
    expect(res.warnings.some((x) => x.includes('écrasement'))).toBe(true);
  });

  it('exportAdjustments restitue le décalage et le facteur d\'échelle appliqués à la main', async () => {
    const res = prepareModel(await parse(buildToyCarGlb()), { file: 'x' }, target, null);
    res.pivot.position.x += 0.03;
    res.pivot.position.y -= 0.01;
    res.pivot.scale.multiplyScalar(1.02);
    const adj = exportAdjustments(res);
    expect(adj.offset[0]).toBeCloseTo(0.03, 3);
    expect(adj.offset[1]).toBeCloseTo(-0.01, 3);
    expect(adj.scaleMul).toBeCloseTo(1.02, 3);
  });

  it('plus petit vecteur propre : normale d\'un disque', () => {
    const n = smallestEigenvector([[5, 0, 0], [0, 5, 0], [0, 0, 0.1]]);
    expect(Math.abs(n.z)).toBeCloseTo(1, 6);
    const tilted = smallestEigenvector([[2, 0.5, 0], [0.5, 2, 0], [0, 0, 0.05]]);
    expect(Math.abs(tilted.z)).toBeGreaterThan(0.999);
  });

  it('retrouve le volant du modèle et son axe, sans toucher aux roues', async () => {
    const scene = await parse(buildToyCarGlb());
    const res = prepareModel(scene, { file: 'x' }, target, null);
    expect(res.steering).not.toBeNull();
    expect(res.steering!.node.name).toBe('SteeringWheel');
    // le volant jouet est un disque d'axe latéral : sa normale est (au signe près) l'axe Z du châssis
    expect(Math.abs(res.steering!.axis.z)).toBeGreaterThan(0.99);
    expect(res.steering!.axis.x).toBeLessThanOrEqual(1e-6);
    expect(findSteeringWheel(new THREE.Group())).toBeNull();
  });
});

describe('matériaux à masquer (pièces mécaniques en doublon)', () => {
  it('un maillage dont le matériau est dans hideMaterials est masqué et exclu de l\'extérieur ; les autres restent', async () => {
    const scene = await parse(buildToyCarGlb());
    const res = prepareModel(scene, { file: 'x', hideMaterials: ['lamp'] }, target, null);
    const lamp = scene.getObjectByName('Brake_Light')!;
    expect(lamp.visible).toBe(false);
    expect(res.exterior.map((o) => o.name)).not.toContain('Brake_Light');
    expect(scene.getObjectByName('Body')!.visible).toBe(true);
    expect(res.exterior.map((o) => o.name)).toContain('Body');
  });
});
