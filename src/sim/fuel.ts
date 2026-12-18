import { RPM_TO_RAD, clamp } from './math';

/** Repère châssis : X avant, Y haut, Z droite. */
export interface V3 {
  x: number;
  y: number;
  z: number;
}

export interface FuelSpec {
  capacityL: number; // plein (litres)
  initialL: number;
  /** Volume pris en compte dans la masse et le centre de gravité de base de la voiture (la répartition 52/48 est donnée pour ce niveau). */
  referenceL: number;
  density: number; // kg/L
  lhv: number; // J/kg, pouvoir calorifique inférieur
  /** Réservoir : centre et dimensions intérieures (m) dans le repère châssis. */
  tank: { cx: number; cy: number; cz: number; lx: number; ly: number; lz: number };
  pickup: { x: number; z: number }; // crépine de la pompe, relative au centre du réservoir
  pickupMinDepth: number; // m de carburant nécessaires au-dessus de la crépine
  lowFuelL: number; // voyant de réserve
  refuelRateLps: number;
}

export interface FuelEngineState {
  running: boolean;
  rpm: number;
  load: number; // 0..1
  pedal: number; // 0..1
  fuelCut: boolean;
  /** Couple indiqué moyen (N·m) délivré par la combustion ce pas, hors pertes. */
  indicatedMean: number;
}

export interface FuelContext {
  dt: number;
  /** Gravité apparente dans le repère châssis : g − a (m/s²). En chute libre elle s'annule : le liquide flotte. */
  gApp: V3;
  engine: FuelEngineState;
  pos: V3; // position monde du châssis (CG)
  quat: { x: number; y: number; z: number; w: number };
  vel: V3; // vitesse monde
  exhaustTemp: number; // °C
  maxDiscTemp: number; // °C
  /** Variation de vitesse équivalente d'un choc récent sur le châssis (m/s). */
  impactDeltaV: number;
  refuel: boolean;
  stationary: boolean;
}

export type FuelEvent =
  | { type: 'puncture'; area: number }
  | { type: 'ignition'; cause: string }
  | { type: 'rupture' }
  | { type: 'explosion'; center: V3; deltaV: number; fireballRadius: number; participatingKg: number }
  | { type: 'empty' };

export interface Hole {
  area: number; // m²
  x: number; // position sur le fond du réservoir, relative au centre
  z: number;
}

export interface Puddle {
  x: number;
  z: number;
  volumeL: number;
  radius: number;
  burning: boolean;
  age: number;
}

const G = 9.81;
const CD_ORIFICE = 0.62; // coefficient de décharge d'un orifice à bord vif
const FILM = 0.0025; // m, épaisseur d'une flaque d'essence sur béton
const BURN_FLUX = 0.055; // kg/(m²·s), régression d'une nappe d'essence en feu
const EVAP_LPH_M2 = 0.3; // L/h par m² de flaque non enflammée
const GRID_X = 14;
const GRID_Z = 10;
export const WALL_RUPTURE_TEMP = 300; // °C, paroi de ciel gazeux

/** Hauteur de chute libre de l'essence qui s'écoule (m) : décale l'impact vers l'arrière quand la voiture roule. */
const DROP_TIME = 0.12;

export function rotateByQuat(q: FuelContext['quat'], v: V3): V3 {
  // v' = v + 2w(q×v) + 2 q×(q×v)
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });

/** Générateur pseudo-aléatoire déterministe (xorshift32) : les tests d'allumage sont reproductibles. */
export function makeRng(seed = 12345): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

export class FuelSystem {
  readonly spec: FuelSpec;
  readonly volumeTotalL: number; // volume géométrique du réservoir
  volumeL: number;

  // ballottement : pentes de la surface libre (dy/dx, dy/dz) et leurs vitesses
  slopeX = 0;
  slopeZ = 0;
  private rateX = 0;
  private rateZ = 0;
  weightless = false;
  private h0 = 0; // hauteur de liquide au centre du fond, après conservation du volume
  cgX = 0; // centre de gravité du liquide, relatif au centre du réservoir
  cgY = 0; // depuis le fond
  cgZ = 0;
  wettedFraction = 0;

  // pompe
  pickupDepth = 0;
  starved = false;
  private starveTimer = 0;
  private recoverTimer = 0;

  // consommation
  flowLph = 0;
  burnedL = 0;

  // fuite
  readonly holes: Hole[] = [];
  leakLps = 0;
  readonly puddles: Puddle[] = [];
  leakedL = 0;
  evaporatedL = 0;
  burnedPuddleL = 0;

  // feu
  ignited = false;
  leakOnFire = false;
  engulf = 0;
  wallTemp = 20;
  carFire = 0; // 0..1 : intensité du feu sur la voiture (dégâts et rendu)
  ruptured = false;
  exploded = false;
  private afterBurn = 0; // s restantes de combustion de l'épave
  private impactArmed = true;
  events: FuelEvent[] = [];
  refueling = false;

  private readonly rng: () => number;
  private readonly cellX: number[] = [];
  private readonly cellZ: number[] = [];

  constructor(spec: FuelSpec, rng: () => number = makeRng()) {
    this.spec = spec;
    this.rng = rng;
    const t = spec.tank;
    this.volumeTotalL = t.lx * t.ly * t.lz * 1000;
    for (let i = 0; i < GRID_X; i++) this.cellX.push(((i + 0.5) / GRID_X) * t.lx - t.lx / 2);
    for (let j = 0; j < GRID_Z; j++) this.cellZ.push(((j + 0.5) / GRID_Z) * t.lz - t.lz / 2);
    this.volumeL = spec.initialL;
    this.solveLiquid();
  }

  get massKg(): number {
    return this.volumeL * this.spec.density;
  }

  /** Niveau moyen (m) si la surface était horizontale. */
  get meanDepth(): number {
    const t = this.spec.tank;
    return this.volumeL / (t.lx * t.lz * 1000);
  }

  /** Épaisseur de liquide (m) au point (x, z) du fond, relatif au centre du réservoir. */
  depthAt(x: number, z: number): number {
    return clamp(this.h0 + this.slopeX * x + this.slopeZ * z, 0, this.spec.tank.ly);
  }

  private volumeFor(h0: number): number {
    const t = this.spec.tank;
    const dA = (t.lx / GRID_X) * (t.lz / GRID_Z);
    let v = 0;
    for (let i = 0; i < GRID_X; i++)
      for (let j = 0; j < GRID_Z; j++) v += clamp(h0 + this.slopeX * this.cellX[i] + this.slopeZ * this.cellZ[j], 0, t.ly);
    return v * dA * 1000;
  }

  /** Cherche la hauteur de référence h0 qui conserve le volume pour les pentes actuelles ; calcule centre de gravité et mouillage. */
  solveLiquid(): void {
    const t = this.spec.tank;
    const reach = Math.abs(this.slopeX) * t.lx * 0.5 + Math.abs(this.slopeZ) * t.lz * 0.5;
    let lo = -reach - 1e-3;
    let hi = t.ly + reach + 1e-3;
    const V = clamp(this.volumeL, 0, this.volumeTotalL);
    for (let k = 0; k < 28; k++) {
      const mid = 0.5 * (lo + hi);
      if (this.volumeFor(mid) < V) lo = mid;
      else hi = mid;
    }
    this.h0 = 0.5 * (lo + hi);
    const dA = (t.lx / GRID_X) * (t.lz / GRID_Z);
    let sx = 0;
    let sz = 0;
    let sy = 0;
    let vol = 0;
    let wet = 0;
    for (let i = 0; i < GRID_X; i++)
      for (let j = 0; j < GRID_Z; j++) {
        const d = clamp(this.h0 + this.slopeX * this.cellX[i] + this.slopeZ * this.cellZ[j], 0, t.ly);
        vol += d;
        sx += d * this.cellX[i];
        sz += d * this.cellZ[j];
        sy += 0.5 * d * d;
        if (d > 1e-4) wet++;
      }
    if (vol > 1e-9) {
      this.cgX = sx / vol;
      this.cgZ = sz / vol;
      this.cgY = sy / vol;
    } else {
      this.cgX = this.cgZ = 0;
      this.cgY = 0;
    }
    this.wettedFraction = wet / (GRID_X * GRID_Z);
    void dA;
  }

  /** Pulsation propre du premier mode de ballottement d'un réservoir parallélépipédique de longueur L : ω² = (π g / L)·tanh(π h / L). */
  sloshOmega(L: number, g: number): number {
    return Math.sqrt(((Math.PI * g) / L) * Math.tanh((Math.PI * this.meanDepth) / L));
  }

  private stepSlosh(dt: number, gApp: V3): void {
    const t = this.spec.tank;
    const gMag = Math.hypot(gApp.x, gApp.y, gApp.z);
    this.weightless = gMag < 1.5;
    const eqX = this.weightless ? 0 : clamp(-gApp.x / gApp.y, -2, 2);
    const eqZ = this.weightless ? 0 : clamp(-gApp.z / gApp.y, -2, 2);
    const g = Math.max(gMag, 1);
    const zeta = 0.12; // chicanes dans le réservoir
    const wX = this.sloshOmega(t.lx, g);
    const wZ = this.sloshOmega(t.lz, g);
    this.rateX += dt * (-2 * zeta * wX * this.rateX - wX * wX * (this.slopeX - eqX));
    this.rateZ += dt * (-2 * zeta * wZ * this.rateZ - wZ * wZ * (this.slopeZ - eqZ));
    this.slopeX = clamp(this.slopeX + dt * this.rateX, -2, 2);
    this.slopeZ = clamp(this.slopeZ + dt * this.rateZ, -2, 2);
  }

  /** Débit massique de carburant (kg/s) : puissance indiquée / (rendement indiqué × PCI), coupure d'injection en décélération. */
  fuelMassFlow(e: FuelEngineState): number {
    if (!e.running || e.fuelCut || this.starved || this.volumeL <= 0) return 0;
    if (e.pedal < 0.02 && e.rpm > 1500) return 0; // coupure d'injection en décélération
    const eta = 0.2 + 0.14 * Math.pow(clamp(e.load, 0, 1), 0.6); // rendement indiqué : 20 % au ralenti, 34 % à pleine charge
    const power = e.indicatedMean * e.rpm * RPM_TO_RAD;
    return Math.max(power, 0) / (eta * this.spec.lhv);
  }

  private worldOf(ctx: FuelContext, local: V3): V3 {
    const r = rotateByQuat(ctx.quat, local);
    return { x: ctx.pos.x + r.x, y: ctx.pos.y + r.y, z: ctx.pos.z + r.z };
  }

  /** Perce le réservoir : orifice sur le fond, à (x, z) relatifs au centre. */
  puncture(area = 1.5e-4, x = -0.05, z = 0.1): void {
    this.holes.push({ area, x, z });
    this.events.push({ type: 'puncture', area });
  }

  ignite(cause = 'manuel'): void {
    if (this.ignited) return;
    this.ignited = true;
    for (const p of this.puddles) p.burning = true;
    this.leakOnFire = this.leakLps > 0;
    this.events.push({ type: 'ignition', cause });
  }

  private addLeak(ctx: FuelContext, hole: Hole, volumeL: number): void {
    const t = this.spec.tank;
    const w = this.worldOf(ctx, { x: t.cx + hole.x, y: t.cy - t.ly / 2, z: t.cz + hole.z });
    const x = w.x + ctx.vel.x * DROP_TIME;
    const z = w.z + ctx.vel.z * DROP_TIME;
    const last = this.puddles[this.puddles.length - 1];
    if (last && Math.hypot(last.x - x, last.z - z) < 0.7 + last.radius * 0.5) {
      last.volumeL += volumeL;
      if (this.ignited && this.leakOnFire) last.burning = true;
      return;
    }
    if (this.puddles.length >= 160) this.puddles.shift();
    this.puddles.push({ x, z, volumeL, radius: 0.05, burning: this.ignited && this.leakOnFire, age: 0 });
    this.leakedL += 0; // comptabilisé par l'appelant
  }

  private stepPuddles(dt: number): void {
    let burning = 0;
    for (const p of this.puddles) {
      p.age += dt;
      const target = Math.sqrt(Math.max(p.volumeL, 0) * 1e-3 / (FILM * Math.PI));
      p.radius += clamp(target - p.radius, -0.5 * dt, 0.5 * dt);
      const area = Math.PI * p.radius * p.radius;
      if (p.burning) {
        const dv = ((BURN_FLUX * area) / this.spec.density) * dt; // L
        const used = Math.min(dv, p.volumeL);
        p.volumeL -= used;
        this.burnedPuddleL += used;
        burning++;
      } else {
        const ev = Math.min((EVAP_LPH_M2 * area * dt) / 3600, p.volumeL);
        p.volumeL -= ev;
        this.evaporatedL += ev;
      }
    }
    if (burning > 0) {
      // propagation : une nappe en feu allume ses voisines
      for (const a of this.puddles) {
        if (!a.burning) continue;
        for (const b of this.puddles) {
          if (b.burning) continue;
          if (Math.hypot(a.x - b.x, a.z - b.z) < a.radius + b.radius + 0.3 && this.rng() < 2.5 * dt) b.burning = true;
        }
      }
    }
    // une flaque est retirée quand elle est vide (et pas dès sa création : une fuite fine l'alimente goutte à goutte)
    for (let i = this.puddles.length - 1; i >= 0; i--) if (this.puddles[i].volumeL < 0.004 && this.puddles[i].age > 3) this.puddles.splice(i, 1);
  }

  private engulfment(ctx: FuelContext): number {
    const t = this.spec.tank;
    const tw = this.worldOf(ctx, { x: t.cx, y: t.cy, z: t.cz });
    const half = 0.5 * Math.hypot(t.lx, t.lz);
    let sum = 0;
    for (const p of this.puddles) {
      if (!p.burning) continue;
      const reach = p.radius + half;
      const d = Math.hypot(p.x - tw.x, p.z - tw.z);
      if (d >= reach) continue;
      sum += (1 - d / reach) * Math.min(1, (Math.PI * p.radius * p.radius) / (t.lx * t.lz));
    }
    return clamp(sum, 0, 1);
  }

  private stepFire(ctx: FuelContext): void {
    const dt = ctx.dt;
    let eng = this.engulfment(ctx);
    if (this.leakOnFire && this.leakLps > 0) eng = Math.max(eng, 0.35); // flamme accrochée à la fuite
    if (this.leakLps <= 0) this.leakOnFire = false;
    this.engulf = this.exploded ? 0 : eng;

    // paroi du ciel gazeux : seule la partie non mouillée chauffe vite (le liquide refroidit le reste)
    const f = clamp(this.volumeL / this.volumeTotalL, 0, 1);
    const u = 1 - f;
    const flux = 70e3 * this.engulf * Math.min(1, 2 * u); // W
    const C = 7800 * u + 300; // J/K
    this.wallTemp += ((flux - 25 * (this.wallTemp - 20)) / C) * dt;
    this.wallTemp = clamp(this.wallTemp, 20, 900);

    if (!this.exploded && this.engulf > 0.02 && this.wallTemp > WALL_RUPTURE_TEMP && this.volumeL > 0.5) {
      if (u >= 0.15) this.explode(ctx);
      else if (!this.ruptured) {
        // réservoir plein : le liquide refroidit la paroi, il se déchire en grosse fuite sans explosion de vapeurs
        this.ruptured = true;
        this.holes.push({ area: 6e-4, x: 0, z: 0 });
        this.events.push({ type: 'rupture' });
      }
    }
    if (this.exploded) this.afterBurn = Math.max(0, this.afterBurn - dt);
    this.carFire = clamp(Math.max(this.engulf, this.leakOnFire && this.leakLps > 0 ? 0.5 : 0, this.exploded ? this.afterBurn / 30 : 0), 0, 1);
  }

  /** Explosion des vapeurs et du carburant projeté : boule de feu, souffle, destruction du réservoir. */
  explode(ctx: FuelContext): void {
    if (this.exploded) return;
    const mFuel = this.massKg;
    const vUll = Math.max(this.volumeTotalL - this.volumeL, 0);
    const participating = 0.08 * mFuel + 0.0021 * vUll; // kg : fraction vaporisée/projetée + vapeurs du ciel gazeux
    const deltaV = Math.min(22, 14 * Math.sqrt(Math.max(participating, 0) / 2.9));
    const radius = 2.9 * Math.cbrt(Math.max(participating, 0.2));
    const t = this.spec.tank;
    const center = this.worldOf(ctx, { x: t.cx, y: t.cy, z: t.cz });
    this.exploded = true;
    this.afterBurn = 30;
    const remaining = Math.max(this.volumeL - participating / this.spec.density, 0);
    // le reste du carburant s'enflamme sur place en une grande nappe
    this.puddles.push({ x: center.x, z: center.z, volumeL: remaining * 0.6, radius: 0.5, burning: true, age: 0 });
    this.volumeL = 0;
    this.ignited = true;
    this.leakOnFire = false;
    this.holes.length = 0;
    this.events.push({ type: 'explosion', center, deltaV, fireballRadius: radius, participatingKg: participating });
  }

  /** Masse supplémentaire (kg) par rapport à la masse de référence incluse dans la masse de base de la voiture. */
  get massDelta(): number {
    return this.massKg - this.spec.referenceL * this.spec.density;
  }

  /**
   * Couple (repère châssis) dû à l'écart de répartition du carburant par rapport à la référence :
   * Σ m·r × g, la masse de référence étant déjà dans le centre de gravité de base.
   */
  weightTorque(gChassis: V3): V3 {
    const t = this.spec.tank;
    const refDepth = (this.spec.referenceL * this.spec.density) / this.spec.density / (t.lx * t.lz * 1000);
    const mRef = this.spec.referenceL * this.spec.density;
    const rF: V3 = { x: t.cx + this.cgX, y: t.cy - t.ly / 2 + this.cgY, z: t.cz + this.cgZ };
    const rR: V3 = { x: t.cx, y: t.cy - t.ly / 2 + refDepth / 2, z: t.cz };
    const m = { x: this.massKg * rF.x - mRef * rR.x, y: this.massKg * rF.y - mRef * rR.y, z: this.massKg * rF.z - mRef * rR.z };
    return cross(m, gChassis);
  }

  drainEvents(): FuelEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  reset(): void {
    this.volumeL = this.spec.initialL;
    this.slopeX = this.slopeZ = this.rateX = this.rateZ = 0;
    this.holes.length = 0;
    this.puddles.length = 0;
    this.leakLps = this.leakedL = this.evaporatedL = this.burnedPuddleL = this.burnedL = 0;
    this.ignited = this.leakOnFire = this.ruptured = this.exploded = false;
    this.engulf = this.carFire = this.afterBurn = 0;
    this.wallTemp = 20;
    this.starved = false;
    this.starveTimer = this.recoverTimer = 0;
    this.impactArmed = true;
    this.events = [];
    this.solveLiquid();
  }

  update(ctx: FuelContext): void {
    const dt = ctx.dt;
    this.stepSlosh(dt, ctx.gApp);
    this.solveLiquid();

    // crépine : de l'air à l'aspiration = le moteur se noie… ou s'étouffe (manque de carburant)
    const t = this.spec.tank;
    this.pickupDepth = this.depthAt(this.spec.pickup.x, this.spec.pickup.z);
    const dry = this.pickupDepth < this.spec.pickupMinDepth || this.weightless || this.volumeL < 0.15;
    if (dry) {
      this.recoverTimer = 0;
      this.starveTimer += dt;
      if (this.starveTimer > 0.6) this.starved = true; // les durites contiennent ~0,6 s de carburant
    } else {
      this.starveTimer = 0;
      this.recoverTimer += dt;
      if (this.recoverTimer > 0.3) this.starved = false;
    }

    // consommation
    const flow = this.fuelMassFlow(ctx.engine); // kg/s
    const dV = (flow / this.spec.density) * dt;
    this.flowLph = (flow / this.spec.density) * 3600;
    const used = Math.min(dV, this.volumeL);
    this.volumeL -= used;
    this.burnedL += used;
    if (this.volumeL <= 0 && flow > 0) this.events.push({ type: 'empty' });

    // ravitaillement
    this.refueling = false;
    if (ctx.refuel && ctx.stationary && !this.ignited && !this.exploded && !ctx.engine.running && this.volumeL < this.spec.capacityL) {
      this.volumeL = Math.min(this.spec.capacityL, this.volumeL + this.spec.refuelRateLps * dt);
      this.refueling = true;
    }

    // fuite (Torricelli : Q = Cd·A·√(2·g·h))
    const gMag = Math.max(Math.hypot(ctx.gApp.x, ctx.gApp.y, ctx.gApp.z), 0);
    let leak = 0;
    for (const h of this.holes) {
      const depth = this.depthAt(h.x, h.z);
      if (depth <= 1e-4 || this.volumeL <= 0) continue;
      const q = CD_ORIFICE * h.area * Math.sqrt(2 * gMag * depth); // m³/s
      const vol = Math.min(q * 1000 * dt, this.volumeL); // L
      this.volumeL -= vol;
      leak += vol / dt;
      this.leakedL += vol;
      this.addLeak(ctx, h, vol);
    }
    this.leakLps = leak;

    // chocs : un choc violent perce le réservoir et peut enflammer la fuite
    if (ctx.impactDeltaV < 3) this.impactArmed = true;
    if (this.impactArmed && ctx.impactDeltaV > 6 && !this.exploded) {
      this.impactArmed = false;
      this.puncture(1.2e-4 * (ctx.impactDeltaV / 6), 0.0, 0.0);
      const pIgnite = clamp((ctx.impactDeltaV - 6) / 20, 0, 0.6);
      if (this.volumeL > 0 && this.rng() < pIgnite) this.ignite('étincelles du choc');
    }

    // allumage spontané : nappe/vapeurs d'essence + pièce chaude
    const hazard = this.leakLps > 0 || this.puddles.length > 0;
    if (!this.ignited && hazard && !this.exploded) {
      const rate = 0.08 * clamp((ctx.exhaustTemp - 400) / 300, 0, 1) + 0.05 * clamp((ctx.maxDiscTemp - 700) / 200, 0, 1);
      if (rate > 0 && this.rng() < rate * dt) this.ignite(ctx.exhaustTemp > 400 ? 'échappement brûlant' : 'disque de frein brûlant');
    }

    this.stepPuddles(dt);
    this.stepFire(ctx);
    void t;
  }
}
