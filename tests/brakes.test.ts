import { describe, expect, it } from 'vitest';
import { BrakeSystem, padFriction } from '../src/sim/brakes';
import { clamp } from '../src/sim/math';
import { tireForces } from '../src/sim/tire';
import { sportCoupe as car } from '../src/vehicles/sportCoupe';

const mk = (): BrakeSystem => new BrakeSystem(car.brakeSystem, car.front.brake, car.rear.brake);
const wheels = (w = 0, r = 0.36) => [0, 1, 2, 3].map(() => ({ omega: w, radius: r }));
const idle = { engineRunning: true, manifoldLoad: 0.1 };

function settle(b: BrakeSystem, brake: number, seconds = 1, extra: Partial<{ handbrake: number; engineRunning: boolean; manifoldLoad: number }> = {}): void {
  const dt = 1 / 240;
  for (let i = 0; i < seconds / dt; i++) b.hydraulics(dt, { brake, handbrake: 0, ...idle, ...extra }, wheels());
}

describe('freinage : chaîne hydraulique', () => {
  it('effort de pédale → pression maître-cylindre = force / surface, avec assistance par le vide', () => {
    const b = mk();
    settle(b, 1);
    const area = Math.PI * (car.brakeSystem.masterBore / 2) ** 2;
    const expected = (car.brakeSystem.maxPedalForce * car.brakeSystem.pedalRatio * (1 + car.brakeSystem.boosterGain * b.vacuum)) / area;
    expect(b.mcPressure).toBeCloseTo(expected, -3);
    expect(b.mcPressure / 1e5).toBeGreaterThan(60); // ≈ 70 bar pédale à fond, vide disponible
    expect(b.mcPressure / 1e5).toBeLessThan(90);
  });

  it('sans vide (moteur coupé, réserve épuisée), la même pédale donne moitié moins de pression : pédale dure', () => {
    const withVac = mk();
    settle(withVac, 1);
    const noVac = mk();
    noVac.vacuum = 0;
    settle(noVac, 1, 1, { engineRunning: false });
    expect(noVac.mcPressure / withVac.mcPressure).toBeCloseTo(1 / (1 + car.brakeSystem.boosterGain), 1);
  });

  it('moteur coupé, le servofrein se vide en quelques appuis ; moteur au ralenti, il se recharge', () => {
    const b = mk();
    const dt = 1 / 240;
    for (let k = 0; k < 6; k++) {
      for (let i = 0; i < 60; i++) b.hydraulics(dt, { brake: i < 30 ? i / 30 : 1 - (i - 30) / 30, handbrake: 0, engineRunning: false, manifoldLoad: 0 }, wheels());
    }
    expect(b.vacuum).toBeLessThan(0.15);
    for (let i = 0; i < 240 * 4; i++) b.hydraulics(dt, { brake: 0, handbrake: 0, ...idle }, wheels());
    expect(b.vacuum).toBeGreaterThan(0.85);
  });

  it('pleine charge (papillon grand ouvert) : pas de vide collecteur, pas de recharge', () => {
    const b = mk();
    b.vacuum = 0.2;
    settle(b, 0, 2, { manifoldLoad: 1 });
    expect(b.vacuum).toBeCloseTo(0.2, 2);
  });

  it('circuits séparés : le palonnier déplace la pression de l\'arrière vers l\'avant sans changer la somme', () => {
    const a = mk();
    const b = mk();
    b.adjustBias(0.08);
    settle(a, 1);
    settle(b, 1);
    expect(b.lineF).toBeGreaterThan(a.lineF);
    expect(b.lineR).toBeLessThan(a.lineR);
    expect(b.lineF + b.lineR).toBeCloseTo(a.lineF + a.lineR, -3);
    expect(a.lineF / a.lineR).toBeCloseTo(a.biasFront / (1 - a.biasFront), 2);
  });

  it('retard hydraulique : la pression monte en quelques dizaines de ms, pas instantanément', () => {
    const b = mk();
    b.hydraulics(1 / 240, { brake: 1, handbrake: 0, ...idle }, wheels());
    expect(b.lineF).toBeLessThan(b.mcPressure * 2 * b.biasFront * 0.2);
    settle(b, 1, 0.2);
    expect(b.lineF).toBeGreaterThan(b.mcPressure * 2 * b.biasFront * 0.95);
  });
});

describe('freinage : étriers, friction, couple', () => {
  it('force de serrage = (pression - rappel) × surface des pistons ; couple = 2 × μ × force × rayon effectif', () => {
    const b = mk();
    const p = 8e6;
    const f = (p - 0.2e5) * car.front.brake.pistonArea;
    expect(b.clampForce(0, p)).toBeCloseTo(f, 3);
    const T = b.frictionTorque(0, p, 300);
    expect(T).toBeCloseTo(2 * padFriction(300) * f * car.front.brake.padEffRadius, 3);
  });

  it('à pédale pleine, le freinage à l\'avant est ~ 70 % du total (adhérence maximale au transfert de charge)', () => {
    const b = mk();
    settle(b, 1);
    const front = b.hydraulicTorque[0] + b.hydraulicTorque[1];
    const share = front / (front + b.hydraulicTorque[2] + b.hydraulicTorque[3]);
    expect(share).toBeGreaterThan(0.66);
    expect(share).toBeLessThan(0.76);
  });

  it('couple maximal d\'une roue avant à froid : de l\'ordre de 2 kN·m, capable de bloquer la roue', () => {
    const b = mk();
    settle(b, 1);
    expect(b.hydraulicTorque[0]).toBeGreaterThan(1800);
    expect(b.hydraulicTorque[0]).toBeLessThan(3200);
    // blocage d'une roue AV chargée à ~4,3 kN : μ·Fz·R ≈ 1,6 kN·m
    expect(b.hydraulicTorque[0]).toBeGreaterThan(1.08 * 4300 * car.front.tire.radius);
  });

  it('frein à main : couple sur les roues arrière seulement, proportionnel à la tension du câble', () => {
    const b = mk();
    settle(b, 0, 0.1, { handbrake: 0.5 });
    expect(b.torque[0]).toBe(0);
    expect(b.torque[1]).toBe(0);
    expect(b.torque[2]).toBeCloseTo(0.5 * car.brakeSystem.handbrake.maxTorque, 6);
    expect(b.torque[3]).toBeCloseTo(0.5 * car.brakeSystem.handbrake.maxTorque, 6);
  });

  it('les garnitures se plaquent sur le disque quand la pression monte et s\'écartent au relâchement', () => {
    const b = mk();
    const open = b.padGap(0);
    expect(open).toBeGreaterThan(0.002);
    settle(b, 0.6);
    expect(b.padGap(0)).toBe(0);
    settle(b, 0, 1);
    expect(b.padGap(0)).toBeCloseTo(open, 4);
  });
});

describe('freinage : thermique, fading, usure', () => {
  it('bilan d\'énergie : P = C·dT/dt hors refroidissement (88 % dans le disque)', () => {
    const b = mk();
    const w = wheels(50, 0.36);
    const T = 1500;
    const power = T * 50;
    const dt = 1 / 240;
    for (let i = 0; i < 240; i++) b.thermal(dt, w, [T, 0, 0, 0], 0);
    const expected = (0.88 * power * 1) / car.front.brake.discThermalMass; // 1 s
    const rise = b.discT[0] - 20;
    expect(rise).toBeLessThan(expected * 1.02);
    expect(rise).toBeGreaterThan(expected * 0.8); // pertes et conduction vers la garniture
  });

  it('refroidissement : plus rapide à haute vitesse (convection forcée), tend vers l\'ambiant', () => {
    const run = (speed: number): number => {
      const b = mk();
      b.discT[0] = 600;
      const dt = 1 / 120;
      for (let i = 0; i < 120 * 30; i++) b.thermal(dt, wheels(0), [0, 0, 0, 0], speed);
      return b.discT[0];
    };
    const still = run(0);
    const fast = run(30);
    expect(fast).toBeLessThan(still);
    expect(fast).toBeGreaterThan(20);
    expect(fast).toBeLessThan(350);
  });

  it('fading : à pression égale, le couple s\'effondre quand la garniture dépasse ~600 °C', () => {
    expect(padFriction(300)).toBeGreaterThan(0.4);
    expect(padFriction(800)).toBeLessThan(0.5 * padFriction(300));
    const b = mk();
    const hot = b.frictionTorque(0, 8e6, 750);
    const warm = b.frictionTorque(0, 8e6, 300);
    expect(hot).toBeLessThan(0.65 * warm);
  });

  it('un freinage violent de 200 → 0 km/h échauffe fortement les freins avant (> 300 °C) mais pas à la fusion', () => {
    const b = mk();
    // énergie cinétique 1340 kg à 55,5 m/s ≈ 2,06 MJ, 70 % à l'avant, dissipée en 5,5 s sur deux disques
    const dt = 1 / 240;
    let omega = 55.5 / car.front.tire.radius;
    for (let i = 0; i < 240 * 5.5; i++) {
      omega = Math.max(0, omega - (11 / car.front.tire.radius) * dt);
      const w = wheels(omega, car.front.tire.radius);
      const decel = 0.7 * 1340 * 11 * car.front.tire.radius * 0.5; // couple avant par roue
      b.thermal(dt, w, [decel, decel, 0, 0], omega * car.front.tire.radius);
    }
    expect(b.discT[0]).toBeGreaterThan(250);
    expect(b.discT[0]).toBeLessThan(900);
  });

  it('usure : l\'épaisseur de garniture décroît avec l\'énergie dissipée, plus vite à chaud', () => {
    const b = mk();
    const t0 = b.padThickness[0];
    for (let i = 0; i < 240 * 20; i++) b.thermal(1 / 240, wheels(40, 0.36), [1800, 0, 0, 0], 0);
    expect(b.padThickness[0]).toBeLessThan(t0);
    expect(b.padThickness[0]).toBeGreaterThan(0);
  });
});

/** Quart de véhicule (une roue avant : masse, inertie, pneu réel du jeu, étrier du système de freinage) : vérifie la logique ABS seule. */
function quarterCar(abs: boolean, seconds: number): { v: number; omega: number; meanSlip: number; minOmega: number; active: boolean } {
  const bs = mk();
  bs.absEnabled = abs;
  const t = car.front.tire;
  const R = t.radius;
  const m = 410;
  const Fz = 4300;
  let v = 27.8;
  let w = v / R;
  let slipSum = 0;
  let n = 0;
  let minOmega = w;
  let active = false;
  let decel = 0;
  const dt = 1 / 2000;
  for (let i = 0; i < seconds / dt; i++) {
    bs.hydraulics(dt, { brake: 1, handbrake: 0, ...idle, longDecel: decel }, wheels(w, R));
    const Tb = bs.torque[0];
    const kappa = (w * R - v) / Math.max(Math.abs(v), Math.abs(w * R), 0.5);
    const f = tireForces(t, Fz, kappa, 0);
    w = Math.max(0, w + (dt * (-R * f.fx - Tb * clamp(w / 0.5, -1, 1))) / t.wheelInertia);
    v = Math.max(0, v + (dt * f.fx) / m);
    decel += (-f.fx / m - decel) * 0.05; // accéléromètre filtré
    if (i * dt > 0.4) {
      slipSum += kappa;
      n++;
    }
    minOmega = Math.min(minOmega, w);
    active ||= bs.absActive[0];
  }
  return { v, omega: w, meanSlip: slipSum / n, minOmega, active };
}

describe('ABS (quart de véhicule, logique seule, aucune partie)', () => {
  const locked = quarterCar(false, 1.8);
  const abs = quarterCar(true, 1.8);
  it('sans ABS, pédale à fond : la roue se bloque (glissement ≈ -1)', () => {
    expect(locked.omega).toBeLessThan(2);
    expect(locked.meanSlip).toBeLessThan(-0.85);
  });
  it('avec ABS : la roue ne se bloque jamais et reste au voisinage du glissement optimal', () => {
    expect(abs.active).toBe(true);
    expect(abs.minOmega).toBeGreaterThan(10); // rad/s : jamais bloquée
    expect(abs.meanSlip).toBeLessThan(-0.08);
    expect(abs.meanSlip).toBeGreaterThan(-0.2); // pic d'adhérence du pneu à -0,14
  });
  it('avec ABS la voiture ralentit plus fort qu\'avec la roue bloquée (adhérence de glissement ≈ 81 % du pic)', () => {
    expect(abs.v).toBeLessThan(locked.v - 1.2); // ≈ 14 % de distance d'arrêt en moins
  });
});
