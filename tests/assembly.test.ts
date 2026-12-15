import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Vehicle } from '../src/sim/vehicle';
import { PhysicsWorld } from '../src/sim/world';
import { GRAVITY } from '../src/sim/math';
import { sportCoupe as car } from '../src/vehicles/sportCoupe';

/** Vérifications STATIQUES de l'assemblage (aucun pas de simulation, aucune conduite). */
describe('assemblage du véhicule (statique)', async () => {
  const physics = await PhysicsWorld.create();
  const v = new Vehicle(car, physics);

  it('masse suspendue = masse totale - masses non suspendues ; charge statique par coin cohérente', () => {
    const unsprung = 2 * (car.front.tire.unsprungMass + car.rear.tire.unsprungMass);
    expect(v.sprungMass).toBeCloseTo(car.mass - unsprung, 6);
    expect(v.body.mass()).toBeCloseTo(v.sprungMass, 3);
  });

  it('au repos (z = 0) le ressort porte exactement la charge statique du coin', () => {
    const load = (front: boolean): number => (v.sprungMass * GRAVITY * (front ? car.frontWeight : 1 - car.frontWeight)) / 2;
    expect(v.corners[0].staticWheelForce(0)).toBeCloseTo(load(true), 3);
    expect(v.corners[1].staticWheelForce(0)).toBeCloseTo(load(true), 3);
    expect(v.corners[2].staticWheelForce(0)).toBeCloseTo(load(false), 3);
    expect(v.corners[3].staticWheelForce(0)).toBeCloseTo(load(false), 3);
  });

  it('raideur de roue effective = spécification (ressort + rapport de motion)', () => {
    const c = v.corners[0];
    const dz = 0.002;
    const k = (c.staticWheelForce(dz) - c.staticWheelForce(-dz)) / (2 * dz);
    expect(Math.abs(k - car.front.wheelRate) / car.front.wheelRate).toBeLessThan(0.08);
  });

  it('fréquence propre de caisse (≈ 1,2–1,9 Hz) et amortissement relatif plausible (0,2–0,8)', () => {
    for (const [c, axle] of [
      [v.corners[0], car.front],
      [v.corners[2], car.rear],
    ] as const) {
      const m = v.sprungMass * (axle === car.front ? car.frontWeight : 1 - car.frontWeight) / 2;
      const f = Math.sqrt(axle.wheelRate / m) / (2 * Math.PI);
      expect(f).toBeGreaterThan(1.2);
      expect(f).toBeLessThan(1.9);
      const zeta = axle.damperBump / (2 * Math.sqrt(axle.wheelRate * m));
      expect(zeta).toBeGreaterThan(0.2);
      expect(zeta).toBeLessThan(0.8);
      void c;
    }
  });

  it('ordre des paramètres de transfert de charge : empattement et répartition', () => {
    const a = v.corners[0].x;
    const b = -v.corners[2].x;
    expect(a + b).toBeCloseTo(car.wheelbase, 6);
    expect(b / (a + b)).toBeCloseTo(car.frontWeight, 6);
  });

  it('le sol est détecté par le lancer de rayon (requête statique)', () => {
    physics.world.step(); // met à jour la structure de requête (un pas à vide du monde, voiture à l'arrêt en l'air)
    const hit = physics.castRay(new Vector3(30, 2, 30), new Vector3(0, -1, 0), 5);
    expect(hit).not.toBeNull();
    expect(hit!.distance).toBeCloseTo(2, 3);
    expect(hit!.normal.y).toBeCloseTo(1, 6);
  });
});
