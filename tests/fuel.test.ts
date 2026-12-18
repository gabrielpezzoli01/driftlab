import { describe, expect, it } from 'vitest';
import { DamageState } from '../src/sim/damage';
import { Engine } from '../src/sim/engine';
import { FuelSystem, makeRng, type FuelContext } from '../src/sim/fuel';
import { PhysicsWorld } from '../src/sim/world';
import { sportCoupe as car } from '../src/vehicles/sportCoupe';
import RAPIER from '@dimforge/rapier3d-compat';

const dt = 1 / 240;
const eng = new Engine(car.engine);
const g0 = { x: 0, y: -9.81, z: 0 };
const mk = (initialL = 45, seed = 7): FuelSystem => new FuelSystem({ ...car.fuel, initialL }, makeRng(seed));
const off = { running: false, rpm: 0, load: 0, pedal: 0, fuelCut: false, indicatedMean: 0 };
const ctx = (o: Partial<FuelContext> = {}): FuelContext => ({
  dt,
  gApp: g0,
  engine: off,
  pos: { x: 0, y: 0.5, z: 0 },
  quat: { x: 0, y: 0, z: 0, w: 1 },
  vel: { x: 0, y: 0, z: 0 },
  exhaustTemp: 20,
  maxDiscTemp: 20,
  impactDeltaV: 0,
  refuel: false,
  stationary: true,
  ...o,
});
const run = (f: FuelSystem, seconds: number, o: Partial<FuelContext> = {}): void => {
  for (let i = 0; i < seconds / dt; i++) f.update(ctx(o));
};
const wot = (rpm: number, load = 1): FuelContext['engine'] => ({ running: true, rpm, load, pedal: load, fuelCut: false, indicatedMean: eng.indicatedWot(rpm) * load });

describe('consommation (depuis la puissance indiquée du moteur)', () => {
  it('pleine charge à 6 000 tr/min : 40–56 L/h, consommation spécifique 250–330 g/kWh', () => {
    const f = mk();
    const e = wot(6000);
    const flow = f.fuelMassFlow(e);
    const lph = (flow / car.fuel.density) * 3600;
    expect(lph).toBeGreaterThan(40);
    expect(lph).toBeLessThan(56);
    const brakeKW = ((eng.indicatedWot(6000) - eng.frictionTorque(6000)) * 6000 * Math.PI) / 30 / 1000;
    const bsfc = (flow * 3600 * 1000) / brakeKW;
    expect(bsfc).toBeGreaterThan(250);
    expect(bsfc).toBeLessThan(330);
  });
  it('ralenti (850 tr/min) : 0,5–1,3 L/h', () => {
    const f = mk();
    const lph = (f.fuelMassFlow(wot(850, 0.13)) / car.fuel.density) * 3600;
    expect(lph).toBeGreaterThan(0.5);
    expect(lph).toBeLessThan(1.3);
  });
  it('coupure d\'injection en décélération et au limiteur : débit nul', () => {
    const f = mk();
    expect(f.fuelMassFlow({ ...wot(3000, 0.05), pedal: 0 })).toBe(0);
    expect(f.fuelMassFlow({ ...wot(7700), fuelCut: true })).toBe(0);
    expect(f.fuelMassFlow(off)).toBe(0);
  });
  it('le niveau baisse exactement du volume consommé ; la masse suit', () => {
    const f = mk(45);
    const e = wot(6000);
    const flow = (f.fuelMassFlow(e) / car.fuel.density) * 60; // L en 60 s
    run(f, 60, { engine: e });
    expect(45 - f.volumeL).toBeCloseTo(flow, 1);
    expect(f.massKg).toBeCloseTo(f.volumeL * car.fuel.density, 9);
    expect(f.burnedL).toBeCloseTo(45 - f.volumeL, 6);
  });
  it('panne sèche : plus de débit, la pompe est à sec (famine)', () => {
    const f = mk(0.05);
    run(f, 1.5, { engine: wot(3000, 0.4) });
    expect(f.volumeL).toBeLessThan(0.05); // le fond du réservoir (< 0,15 L) n'est plus aspiré par la pompe
    expect(f.starved).toBe(true);
    expect(f.fuelMassFlow(wot(3000, 0.4))).toBe(0);
  });
});

describe('ballottement et crépine de pompe', () => {
  it('pulsation propre = formule du réservoir rectangulaire ω² = (π g / L)·tanh(π h / L), oscillation libre amortie', () => {
    const f = mk(45);
    f.slopeX = 0.2;
    const w = f.sloshOmega(car.fuel.tank.lx, 9.81);
    const zeta = 0.12;
    const wd = w * Math.sqrt(1 - zeta * zeta);
    let prev = f.slopeX;
    const crossings: number[] = [];
    for (let i = 1; i < 240 * 4; i++) {
      f.update(ctx());
      if (prev > 0 && f.slopeX <= 0) crossings.push(i * dt);
      prev = f.slopeX;
    }
    expect(crossings.length).toBeGreaterThanOrEqual(2);
    const period = crossings[1] - crossings[0];
    expect(Math.abs(period / ((2 * Math.PI) / wd) - 1)).toBeLessThan(0.06);
    expect(Math.abs(f.slopeX)).toBeLessThan(0.2); // amorti
  });

  it('accélération latérale : pente d\'équilibre a/g et centre de gravité du liquide qui part du côté opposé', () => {
    const f = mk(45);
    // la voiture accélère vers la droite (+Z) de 5 m/s² : g apparente = g - a
    run(f, 6, { gApp: { x: 0, y: -9.81, z: -5 } });
    expect(f.slopeZ).toBeCloseTo(-5 / 9.81, 1);
    expect(f.cgZ).toBeLessThan(-0.005); // le carburant se déporte à gauche
  });

  it('freinage : le carburant part vers l\'avant du réservoir', () => {
    const f = mk(45);
    run(f, 5, { gApp: { x: 8, y: -9.81, z: 0 } }); // décélération de 8 m/s² : g apparente vers l'avant
    expect(f.cgX).toBeGreaterThan(0.005);
  });

  it('le volume est conservé pour toutes les pentes (intégration fine indépendante)', () => {
    const t = car.fuel.tank;
    for (const [v, sx, sz] of [[45, 0, 0], [45, 0.4, 0], [20, 0.3, -0.5], [8, -0.6, 0.6], [3, 1.2, 0.2], [60, 0.2, 0.3]] as const) {
      const f = mk(v);
      f.slopeX = sx;
      f.slopeZ = sz;
      f.solveLiquid();
      let vol = 0;
      const nx = 80;
      const nz = 60;
      for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) vol += f.depthAt(((i + 0.5) / nx) * t.lx - t.lx / 2, ((j + 0.5) / nz) * t.lz - t.lz / 2);
      vol *= (t.lx / nx) * (t.lz / nz) * 1000;
      expect(Math.abs(vol / v - 1)).toBeLessThan(0.04);
    }
  });

  it('faible niveau + virage serré : la crépine se dénoie, la pompe aspire de l\'air ; avec un réservoir plein, non', () => {
    const low = mk(6);
    run(low, 2, { gApp: { x: 0, y: -9.81, z: -7 } });
    expect(low.starved).toBe(true);
    const full = mk(40);
    run(full, 2, { gApp: { x: 0, y: -9.81, z: -7 } });
    expect(full.starved).toBe(false);
  });

  it('chute libre (apesanteur) : le liquide flotte, la crépine est à sec', () => {
    const f = mk(40);
    run(f, 1.2, { gApp: { x: 0, y: 0, z: 0 } });
    expect(f.weightless).toBe(true);
    expect(f.starved).toBe(true);
    run(f, 1, { gApp: g0 }); // retour au sol : la pompe se réamorce
    expect(f.starved).toBe(false);
  });
});

describe('fuite, flaque', () => {
  it('débit d\'orifice de Torricelli : Q = Cd·A·√(2 g h)', () => {
    const f = mk(40);
    f.puncture(1.5e-4, 0, 0);
    f.drainEvents();
    const v0 = f.volumeL;
    f.update(ctx());
    const h = f.depthAt(0, 0);
    const lps = 0.62 * 1.5e-4 * Math.sqrt(2 * 9.81 * h) * 1000;
    expect(f.leakLps).toBeGreaterThan(0.9 * lps);
    expect(f.leakLps).toBeLessThan(1.1 * lps);
    expect(v0 - f.volumeL).toBeCloseTo(f.leakLps * dt, 8);
  });

  it('conservation : carburant perdu du réservoir = flaques + évaporé', () => {
    const f = mk(40);
    f.puncture(3e-4, 0, 0);
    run(f, 20);
    const inPuddles = f.puddles.reduce((s, p) => s + p.volumeL, 0);
    expect(40 - f.volumeL).toBeCloseTo(inPuddles + f.evaporatedL, 3);
    expect(f.leakedL).toBeCloseTo(40 - f.volumeL, 6);
  });

  it('la flaque s\'étale jusqu\'à une nappe de 2,5 mm d\'épaisseur', () => {
    const f = mk(40);
    f.puncture(3e-4, 0, 0);
    run(f, 25);
    const p = f.puddles[0];
    expect(p).toBeDefined();
    const r = Math.sqrt((p.volumeL * 1e-3) / (0.0025 * Math.PI));
    expect(p.radius).toBeGreaterThan(0.8 * r);
    expect(p.radius).toBeLessThan(1.05 * r);
  });

  it('en roulant, la fuite laisse une traînée de flaques le long de la route', () => {
    const f = mk(40);
    f.puncture(3e-4, 0, 0);
    for (let i = 0; i < 240 * 4; i++) f.update(ctx({ pos: { x: i * dt * 20, y: 0.5, z: 0 }, vel: { x: 20, y: 0, z: 0 }, stationary: false }));
    expect(f.puddles.length).toBeGreaterThan(8);
    expect(Math.max(...f.puddles.map((p) => p.x)) - Math.min(...f.puddles.map((p) => p.x))).toBeGreaterThan(50);
  });
});

describe('incendie et explosion', () => {
  it('une fuite sur un échappement brûlant finit par s\'enflammer ; à froid, jamais', () => {
    const hot = mk(40, 11);
    hot.puncture(3e-4, 0, 0);
    run(hot, 120, { exhaustTemp: 700 });
    expect(hot.ignited).toBe(true);
    const cold = mk(40, 11);
    cold.puncture(3e-4, 0, 0);
    run(cold, 120, { exhaustTemp: 120 });
    expect(cold.ignited).toBe(false);
  });

  it('une nappe en feu brûle à 0,055 kg/m²/s', () => {
    const f = mk(0.1);
    f.puddles.push({ x: 50, z: 50, volumeL: 20, radius: 0, burning: true, age: 0 });
    f.puddles[0].radius = Math.sqrt((20e-3) / (0.0025 * Math.PI)); // nappe déjà étalée
    f.ignited = true;
    const area = Math.PI * f.puddles[0].radius ** 2;
    const v0 = f.puddles[0].volumeL;
    run(f, 2);
    const expected = (0.055 * area * 2) / car.fuel.density;
    expect(Math.abs((v0 - f.puddles[0].volumeL) / expected - 1)).toBeLessThan(0.1);
  });

  const burnUnderTank = (f: FuelSystem): void => {
    const t = car.fuel.tank;
    f.puddles.push({ x: t.cx, z: t.cz, volumeL: 15, radius: 1.5, burning: true, age: 0 });
    f.ignited = true;
  };

  it('réservoir engouffré par le feu : la paroi du ciel gazeux chauffe et le réservoir explose en moins de 2 minutes', () => {
    const f = mk(25);
    burnUnderTank(f);
    let t = 0;
    while (!f.exploded && t < 120) {
      f.update(ctx());
      t += dt;
    }
    expect(f.exploded).toBe(true);
    expect(t).toBeGreaterThan(5);
    const ev = f.drainEvents().find((e) => e.type === 'explosion');
    expect(ev).toBeDefined();
  });

  it('pas d\'explosion sans feu sous le réservoir', () => {
    const f = mk(25);
    f.puddles.push({ x: 40, z: 40, volumeL: 15, radius: 1.5, burning: true, age: 0 });
    f.ignited = true;
    run(f, 120);
    expect(f.exploded).toBe(false);
    expect(f.wallTemp).toBeLessThan(60);
  });

  it('réservoir plein (60 L) : le liquide refroidit la paroi, il se déchire d\'abord en grosse fuite enflammée, sans explosion de vapeurs immédiate', () => {
    const f = mk(60);
    burnUnderTank(f);
    const order: string[] = [];
    for (let i = 0; i < 240 * 150; i++) {
      f.update(ctx());
      for (const ev of f.drainEvents()) if (ev.type === 'rupture' || ev.type === 'explosion') order.push(ev.type);
    }
    expect(f.ruptured).toBe(true);
    expect(order[0]).toBe('rupture'); // la fuite en feu vidange ensuite le réservoir : l'explosion ne peut venir qu'après
  });

  it('puissance du souffle : ΔV de 8 à 22 m/s pour 45 L, plus faible avec moins de carburant, boule de feu de 3 à 6 m de rayon', () => {
    const blast = (v: number): { deltaV: number; r: number } => {
      const f = mk(v);
      f.explode(ctx());
      const ev = f.drainEvents().find((e) => e.type === 'explosion')!;
      if (ev.type !== 'explosion') throw new Error();
      return { deltaV: ev.deltaV, r: ev.fireballRadius };
    };
    const full = blast(45);
    expect(full.deltaV).toBeGreaterThan(8);
    expect(full.deltaV).toBeLessThan(22);
    expect(full.r).toBeGreaterThan(3);
    expect(full.r).toBeLessThan(6);
    expect(blast(10).deltaV).toBeLessThan(full.deltaV);
  });

  it('après l\'explosion : réservoir détruit (0 L), nappe en feu, épave qui brûle 30 s', () => {
    const f = mk(45);
    f.explode(ctx());
    expect(f.volumeL).toBe(0);
    expect(f.exploded).toBe(true);
    expect(f.puddles.some((p) => p.burning)).toBe(true);
    run(f, 1);
    expect(f.carFire).toBeGreaterThan(0.9);
    run(f, 31);
    expect(f.carFire).toBeLessThan(0.7);
  });

  it('un choc violent (ΔV > 6 m/s) perce le réservoir, un choc léger non ; le déclencheur se réarme', () => {
    const soft = mk(40);
    run(soft, 0.1, { impactDeltaV: 3 });
    expect(soft.holes.length).toBe(0);
    const hard = mk(40, 3);
    run(hard, 0.1, { impactDeltaV: 14 });
    expect(hard.holes.length).toBe(1);
    run(hard, 0.1, { impactDeltaV: 14 });
    expect(hard.holes.length).toBe(1); // pas de percement multiple pour un même choc
    run(hard, 0.1, { impactDeltaV: 0 });
    run(hard, 0.1, { impactDeltaV: 14 });
    expect(hard.holes.length).toBe(2);
  });
});

describe('ravitaillement', () => {
  it('0,9 L/s jusqu\'à 60 L ; refusé en roulant, moteur tournant ou en feu', () => {
    const f = mk(10);
    run(f, 10, { refuel: true });
    expect(f.volumeL).toBeCloseTo(19, 0);
    run(f, 200, { refuel: true });
    expect(f.volumeL).toBeCloseTo(60, 3);
    const g = mk(10);
    run(g, 5, { refuel: true, stationary: false });
    expect(g.volumeL).toBe(10);
    run(g, 5, { refuel: true, engine: { ...off, running: true } });
    expect(g.volumeL).toBe(10);
    g.ignited = true;
    run(g, 5, { refuel: true });
    expect(g.volumeL).toBe(10);
  });
});

describe('effet du carburant sur le châssis (masse, répartition, couple)', () => {
  it('au niveau de référence, aucun écart de masse ni de couple', () => {
    const f = mk(30);
    expect(f.massDelta).toBeCloseTo(0, 9);
    const t = f.weightTorque(g0);
    expect(Math.hypot(t.x, t.y, t.z)).toBeLessThan(1e-6);
  });
  it('plus de carburant que la référence : masse en plus, couple de cabrage (réservoir derrière le CG)', () => {
    const f = mk(60);
    expect(f.massDelta).toBeCloseTo(30 * car.fuel.density, 6);
    const t = f.weightTorque(g0);
    expect(t.z).toBeGreaterThan(0); // + autour de Z (droite) = nez vers le haut
    // ordre de grandeur : Δm·g·|x| = 22 kg × 9,81 × 1,8 m ≈ 390 N·m
    expect(t.z).toBeGreaterThan(300);
    expect(t.z).toBeLessThan(500);
  });
  it('moins de carburant : le couple s\'inverse (le nez s\'abaisse)', () => {
    expect(mk(5).weightTorque(g0).z).toBeLessThan(0);
  });
  it('carburant déporté latéralement : couple de roulis du côté où il part', () => {
    const f = mk(45);
    run(f, 6, { gApp: { x: 0, y: -9.81, z: -5 } }); // fuel vers -Z
    const t = f.weightTorque(g0);
    const ref = mk(45).weightTorque(g0);
    expect(Math.abs(t.x - ref.x)).toBeGreaterThan(1);
  });
});

describe('dégâts', () => {
  it('le feu détruit pneus arrière, circuit de freinage arrière puis moteur ; l\'explosion fait beaucoup de dégâts d\'un coup', () => {
    const d = new DamageState();
    for (let i = 0; i < 12; i++) d.update(1, 1);
    expect(d.rearLineFailed).toBe(true); // 12 s × 0,06
    expect(d.tires[2]).toBeLessThan(d.tires[0]);
    expect(d.engineDead).toBe(false);
    for (let i = 0; i < 18; i++) d.update(1, 1);
    expect(d.gripScale(2)).toBeLessThan(0.9); // pneu arrière à moitié brûlé après 30 s
    expect(d.gripScale(2)).toBeLessThan(d.gripScale(0));
    for (let i = 0; i < 60; i++) d.update(1, 1);
    expect(d.engineDead).toBe(true);
    expect(d.gripScale(2)).toBeCloseTo(0.25, 6);
    const e = new DamageState();
    e.onExplosion();
    expect(e.frontLineFailed).toBe(false);
    expect(e.engine).toBeLessThan(0.5);
    expect(e.tires[0]).toBeCloseTo(0.5, 6);
  });
  it('un moteur mort ou affamé ne démarre pas et cale', () => {
    const e = new Engine(car.engine);
    e.ignition = true;
    e.starter = true;
    e.omega = 400 * (Math.PI / 30);
    e.dead = true;
    e.computeNetTorque(dt);
    expect(e.running).toBe(false);
    const s = new Engine(car.engine);
    s.ignition = true;
    s.starter = true;
    s.fuelStarved = true;
    s.omega = 400 * (Math.PI / 30);
    s.computeNetTorque(dt);
    expect(s.running).toBe(false);
  });
});

describe('événements de choc du monde physique (plomberie Rapier, un seul corps)', () => {
  it('un corps déclaré châssis qui tombe de 3 m remonte une force de contact', async () => {
    const w = await PhysicsWorld.create();
    const body = w.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(5, 3, 5));
    const col = w.world.createCollider(RAPIER.ColliderDesc.cuboid(1, 0.3, 0.5).setDensity(300), body);
    w.registerChassisCollider(col);
    let max = 0;
    for (let i = 0; i < 240; i++) {
      w.step();
      max = Math.max(max, w.impactForce);
    }
    expect(max).toBeGreaterThan(20000);
  });
  it('le souffle projette les caisses proches, pas les lointaines', async () => {
    const w = await PhysicsWorld.create();
    const near = w.addDynamicBox([4, 0.5, 0], [0.45, 0.45, 0.45], 28);
    const far = w.addDynamicBox([80, 0.5, 0], [0.45, 0.45, 0.45], 28);
    const n = w.addBlast({ x: 0, y: 0.3, z: 0 }, 14);
    expect(n).toBeGreaterThanOrEqual(1);
    expect(near.body.linvel().x).toBeGreaterThan(2);
    expect(near.body.linvel().y).toBeGreaterThan(0.5);
    expect(Math.abs(far.body.linvel().x)).toBeLessThan(1e-6);
  });
});
