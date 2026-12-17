import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseGlb } from '../src/tools/glb';
import { sportCoupe as car } from '../src/vehicles/sportCoupe';

/**
 * La voie, l'empattement et les pneus de la physique sont calés sur le modèle publié (Widebody Drift Coupe) mis à l'échelle de
 * l'empattement physique : les roues simulées doivent donc remplir ses passages de roue. Ces mesures sont lues dans le GLB lui-même.
 */
const file = 'public/models/car/car.glb';
describe.skipIf(!existsSync(file))('physique calée sur le modèle publié', () => {
  const { json } = parseGlb(new Uint8Array(readFileSync(file)));
  const nodes = json.nodes ?? [];
  const wheel = (n: string): number[] => nodes.find((x) => x.name === n)!.translation!;
  /** Boîte englobante (repère du nœud) des primitives d'un nœud de roue dont le matériau porte ce nom. */
  const part = (node: string, material: string): { min: number[]; max: number[] } => {
    const m = json.meshes!.find((x) => x.name === node)!;
    for (const pr of m.primitives) {
      if (json.materials![pr.material!].name !== material) continue;
      const a = json.accessors![pr.attributes.POSITION];
      return { min: a.min!, max: a.max! };
    }
    throw new Error(`matériau ${material} introuvable dans ${node}`);
  };
  const fl = wheel('Wheel_FL');
  const rl = wheel('Wheel_RL');
  const s = car.wheelbase / (fl[2] - rl[2]); // échelle d'ajustement du modèle

  it('empattement du modèle 2,46 m → facteur d\'échelle ≈ 1,065', () => {
    expect(fl[2] - rl[2]).toBeCloseTo(2.46, 2);
    expect(s).toBeCloseTo(1.065, 3);
  });
  it('voie avant et arrière de la physique = voie du modèle × échelle (à 5 mm près)', () => {
    expect(car.front.trackHalf).toBeCloseTo(fl[0] * s, 2);
    expect(car.rear.trackHalf).toBeCloseTo(wheel('Wheel_RL')[0] * s, 2);
    expect(Math.abs(car.front.trackHalf - fl[0] * s)).toBeLessThan(0.005);
    expect(Math.abs(car.rear.trackHalf - rl[0] * s)).toBeLessThan(0.005);
  });
  it('rayon (bande de roulement), largeur de flanc et jante des pneus simulés = ceux du modèle × échelle (à 5 mm près)', () => {
    for (const [name, axle] of [['Wheel_FL', car.front], ['Wheel_RL', car.rear]] as const) {
      const tread = part(name, 'Tread_Sport');
      const side = part(name, 'Sidewall');
      const rim = part(name, 'Alloy');
      expect(Math.abs(axle.tire.radius - ((tread.max[1] - tread.min[1]) / 2) * s)).toBeLessThan(0.005);
      expect(Math.abs(axle.tire.width - (side.max[0] - side.min[0]) * s)).toBeLessThan(0.005);
      const rimOuter = ((rim.max[1] - rim.min[1]) / 2) * s; // rayon extérieur de la lèvre de jante
      expect(Math.abs((axle.tire.rimDiameter * 0.0254) / 2 + 0.0126 - rimOuter)).toBeLessThan(0.006);
    }
  });
  it('rapport final / rayon de roue motrice inchangé par rapport à la première voiture (même accélération et même vitesse maximale)', () => {
    const old = 43 / 11 / 0.317;
    const now = car.gearbox.finalDrive[1] / car.gearbox.finalDrive[0] / car.rear.tire.radius;
    expect(Math.abs(now / old - 1)).toBeLessThan(0.02);
  });
  it('masse suspendue conservée (≈ 1 180 kg) : fréquences de caisse inchangées', () => {
    const sprung = car.mass - 2 * (car.front.tire.unsprungMass + car.rear.tire.unsprungMass);
    expect(Math.abs(sprung - 1172)).toBeLessThan(15);
  });
  it('la raideur de roulis totale (ressorts + barres) est conservée malgré la voie plus large (K ∝ t²)', () => {
    const k = (a: typeof car.front): number => (a.wheelRate + 2 * a.antiRoll) * (2 * a.trackHalf) ** 2;
    const before = { f: (28000 + 2 * 14000) * 1.5 ** 2, r: (26000 + 2 * 9000) * 1.52 ** 2 };
    expect(Math.abs(k(car.front) / before.f - 1)).toBeLessThan(0.03);
    expect(Math.abs(k(car.rear) / before.r - 1)).toBeLessThan(0.03);
  });
  it('matériaux mécaniques du modèle masqués : tous existent bien dans le fichier', () => {
    const names = new Set((json.materials ?? []).map((m) => (m.name ?? '').toLowerCase()));
    const manifest = JSON.parse(readFileSync('public/models/car/manifest.json', 'utf8')) as { hideMaterials: string[]; materialOverrides: Record<string, string> };
    for (const n of manifest.hideMaterials) expect(names.has(n.toLowerCase())).toBe(true);
    for (const n of Object.keys(manifest.materialOverrides)) expect(names.has(n.toLowerCase())).toBe(true);
  });
});
