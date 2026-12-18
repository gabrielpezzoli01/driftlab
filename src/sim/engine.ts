import type { EngineSpec } from '../vehicles/types';
import { DEG, RAD_TO_RPM, TAU, clamp, interp, wrap } from './math';

/**
 * Cinématique bielle-manivelle d'un cylindre.
 * θ = angle de manivelle depuis le PMH ; "drop" = distance du piston sous le PMH.
 */
export class SliderCrank {
  readonly r: number;
  readonly l: number;
  readonly area: number;
  readonly vClear: number;
  readonly vSwept: number;

  constructor(spec: EngineSpec) {
    this.r = spec.stroke / 2;
    this.l = spec.rodLength;
    this.area = (Math.PI * spec.bore * spec.bore) / 4;
    this.vSwept = this.area * spec.stroke;
    this.vClear = this.vSwept / (spec.compressionRatio - 1);
  }

  /** Distance du piston sous le PMH (m), formule exacte. */
  drop(theta: number): number {
    const s = Math.sin(theta);
    return this.r * (1 - Math.cos(theta)) + this.l - Math.sqrt(this.l * this.l - this.r * this.r * s * s);
  }

  /** d(drop)/dθ (m/rad), formule exacte. Le couple d'une force F sur le piston vaut F · dDrop. */
  dDrop(theta: number): number {
    const s = Math.sin(theta);
    return this.r * s + (this.r * this.r * s * Math.cos(theta)) / Math.sqrt(this.l * this.l - this.r * this.r * s * s);
  }

  /** d²(drop)/dθ² (développement au 2e ordre, erreur < 1 % pour r/l ≈ 0,3). */
  d2Drop(theta: number): number {
    return this.r * Math.cos(theta) + ((this.r * this.r) / this.l) * Math.cos(2 * theta);
  }

  volume(theta: number): number {
    return this.vClear + this.area * this.drop(theta);
  }

  /** Angle de la bielle par rapport à l'axe du cylindre. */
  rodAngle(theta: number): number {
    return Math.asin((this.r * Math.sin(theta)) / this.l);
  }
}

const SHAPE_RES = 2; // échantillons par degré de cycle
const SHAPE_N = 720 * SHAPE_RES;

/**
 * Forme du couple de gaz d'UN cylindre sur le cycle 720° (φ = 0 au PMH d'allumage).
 * Compression/détente polytropiques + dégagement de chaleur de Wiebe ; l'échange gazeux est traité dans les pertes.
 * Valeur = (p/p_adm − 1) · dDrop, normalisée plus tard pour que le couple moyen suive la courbe de couple.
 */
export function buildGasTorqueShape(kin: SliderCrank, compressionRatio: number, fired: boolean): Float32Array {
  const out = new Float32Array(SHAPE_N);
  const gammaC = 1.32;
  const gammaE = 1.28;
  const heatRelease = fired ? 2.4 : 0;
  const vBdc = kin.vClear + kin.vSwept;
  const pTdc = Math.pow(compressionRatio, gammaC);
  for (let i = 0; i < SHAPE_N; i++) {
    const phi = i / SHAPE_RES; // degrés
    let f = 1;
    let theta = 0;
    let active = true;
    if (phi < 180) theta = phi * DEG; // détente
    else if (phi >= 540) theta = (phi - 360) * DEG; // compression
    else active = false; // échappement + admission
    if (!active) {
      out[i] = 0;
      continue;
    }
    const v = kin.volume(theta);
    const base = phi < 180 ? pTdc * Math.pow(kin.vClear / v, gammaE) : Math.pow(vBdc / v, gammaC);
    const phiC = phi >= 360 ? phi - 720 : phi; // [-180, 180)
    const x = phiC < -15 ? 0 : 1 - Math.exp(-6.9 * Math.pow((phiC + 15) / 60, 3));
    f = base * (1 + heatRelease * x);
    out[i] = (f - 1) * kin.dDrop(theta);
  }
  return out;
}

export interface EngineSnapshot {
  rpm: number;
  load: number;
  torque: number;
  running: boolean;
  limiter: boolean;
}

export class Engine {
  readonly spec: EngineSpec;
  readonly kin: SliderCrank;
  private readonly shapeFired: Float32Array;
  private readonly shapeMotored: Float32Array;
  private readonly meanFired: number;
  private readonly firingIndex: number[]; // rang de chaque cylindre dans l'ordre d'allumage
  private readonly kCrank: number;

  omega = 0; // rad/s
  /** Angle de cycle 0..4π (vilebrequin : 2 tours par cycle). */
  psi = 0;
  ignition = false;
  starter = false;
  running = false;
  fuelCut = false;
  pedal = 0; // commande d'accélérateur 0..1
  load = 0; // remplissage (pression collecteur normalisée)
  idleOpen = 0;
  private idleI = 0;
  netTorque = 0;
  gasMean = 0;
  /** Couple indiqué moyen de la combustion ce pas (N·m, hors pertes) : sert à calculer le débit de carburant. */
  indicatedMean = 0;
  /** Pompe à vide (réservoir) : plus d'essence = plus de combustion, le moteur ralentit puis cale. */
  fuelStarved = false;
  /** Moteur détruit (incendie, explosion) : ne démarre plus. */
  dead = false;

  constructor(spec: EngineSpec) {
    this.spec = spec;
    this.kin = new SliderCrank(spec);
    this.shapeFired = buildGasTorqueShape(this.kin, spec.compressionRatio, true);
    this.shapeMotored = buildGasTorqueShape(this.kin, spec.compressionRatio, false);
    let sum = 0;
    for (let i = 0; i < SHAPE_N; i++) sum += this.shapeFired[i];
    this.meanFired = sum / SHAPE_N;
    this.firingIndex = [];
    spec.firingOrder.forEach((cyl, k) => (this.firingIndex[cyl - 1] = k));
    this.kCrank = this.gain(1000);
  }

  get rpm(): number {
    return this.omega * RAD_TO_RPM;
  }

  /** Couple indiqué pleine charge = couple net + frottement. */
  indicatedWot(rpm: number): number {
    return interp(this.spec.torqueCurve, rpm) + this.frictionTorque(rpm);
  }

  frictionTorque(rpm: number): number {
    const [c0, c1, c2] = this.spec.friction;
    return c0 + c1 * rpm + c2 * rpm * rpm;
  }

  /** Gain (N·m par unité de forme) tel que le couple moyen sur le cycle égale le couple indiqué à pleine charge. */
  private gain(rpm: number): number {
    return this.indicatedWot(rpm) / (this.spec.cylinders * this.meanFired);
  }

  /** Décalage d'allumage (rad de cycle) du cylindre c (0-indexé). */
  fireOffset(c: number): number {
    return (this.firingIndex[c] * TAU * 2) / this.spec.cylinders;
  }

  /** Angle de manivelle du cylindre c (rad, 0 = PMH). */
  cylinderAngle(c: number): number {
    return wrap(this.psi - this.fireOffset(c), TAU);
  }

  /** Couple de gaz + inertie moyen sur la fenêtre d'angle [psi0, psi0 + dpsi], tous cylindres. */
  private windowedTorque(dpsi: number, kg: number, loadScale: number, fired: boolean): number {
    const shape = fired ? this.shapeFired : this.shapeMotored;
    const n = Math.max(1, Math.ceil(Math.abs(dpsi) / (3 * DEG)));
    const w2 = this.omega * this.omega;
    const m = this.spec.reciprocatingMass;
    let acc = 0;
    for (let j = 0; j < n; j++) {
      const psi = this.psi + ((j + 0.5) / n) * dpsi;
      for (let c = 0; c < this.spec.cylinders; c++) {
        const phi = wrap(psi - this.fireOffset(c), 4 * Math.PI); // rad, 0..4π
        const idx = (phi / DEG) * SHAPE_RES;
        const i0 = Math.floor(idx) % SHAPE_N;
        const i1 = (i0 + 1) % SHAPE_N;
        const fr = idx - Math.floor(idx);
        const s = shape[i0] * (1 - fr) + shape[i1] * fr;
        const theta = wrap(phi, TAU);
        // gaz + inertie des masses alternatives : T = -m·ω²·d²x/dθ²·dx/dθ
        acc += kg * loadScale * s - m * w2 * this.kin.d2Drop(theta) * this.kin.dDrop(theta);
      }
    }
    return acc / n;
  }

  /**
   * Couple net au volant moteur pendant ce pas (N·m), avant embrayage. Met aussi à jour le ralenti, le limiteur et les états de démarrage.
   */
  computeNetTorque(dt: number): number {
    const s = this.spec;
    const rpm = this.rpm;

    if (!this.ignition || this.dead) this.running = false;
    if (this.ignition && this.starter && !this.running && rpm > 250 && !this.dead && !this.fuelStarved) this.running = true;
    if (this.running && rpm < s.stallRpm) this.running = false;

    if (rpm > s.limiterRpm) this.fuelCut = true;
    else if (rpm < s.limiterRpm - s.limiterHysteresis) this.fuelCut = false;

    // régulation de ralenti (PI sur le régime)
    if (this.running) {
      const err = s.idleRpm - rpm;
      this.idleI = clamp(this.idleI + 0.0006 * err * dt, 0, 0.12);
      this.idleOpen = clamp(this.idleI + 0.0004 * err, 0, 0.2);
    } else {
      this.idleI = 0;
      this.idleOpen = 0;
    }

    const plate = Math.max(this.pedal, this.idleOpen);
    const loadTarget = Math.pow(plate, 0.8);
    this.load += (loadTarget - this.load) * (1 - Math.exp(-dt / 0.05)); // remplissage du collecteur

    const dpsi = this.omega * dt;
    const firing = this.running && !this.fuelCut && !this.fuelStarved;
    this.indicatedMean = firing ? this.indicatedWot(rpm) * this.load : 0;
    let gas: number;
    if (firing) {
      gas = this.windowedTorque(dpsi, this.gain(rpm), this.load, true);
    } else {
      // moteur entraîné : compression/détente sans combustion (oscillation de couple, pas de couple moyen)
      gas = this.windowedTorque(dpsi, this.kCrank, 0.3, false);
    }
    this.gasMean = gas;
    const friction = this.frictionTorque(rpm);
    const pumping = (1 - this.load) * s.pumpingTorque * (0.6 + 0.4 * Math.min(rpm / 6000, 1.5));
    let t = gas - friction - pumping;
    if (this.starter) t += s.starterTorque * clamp(1 - rpm / s.starterCutoffRpm, 0, 1);
    this.netTorque = t;
    return t;
  }

  /** Intègre le régime et l'angle moteur ; `clutchTorque` est le couple prélevé par l'embrayage. */
  integrate(dt: number, clutchTorque: number): void {
    const prev = this.omega;
    this.omega += (dt * (this.netTorque - clutchTorque)) / this.spec.inertia;
    if (this.omega < 0) this.omega = 0; // pas de rotation inverse
    this.psi = wrap(this.psi + 0.5 * (prev + this.omega) * dt, 4 * Math.PI);
    if (this.starter && this.running && this.rpm > this.spec.starterCutoffRpm) this.starter = false;
  }

  reset(): void {
    this.omega = 0;
    this.psi = 0;
    this.running = false;
    this.starter = false;
    this.ignition = false;
    this.load = 0;
    this.idleI = 0;
    this.idleOpen = 0;
    this.fuelCut = false;
    this.fuelStarved = false;
    this.dead = false;
    this.indicatedMean = 0;
  }

  snapshot(): EngineSnapshot {
    return { rpm: this.rpm, load: this.load, torque: this.netTorque, running: this.running, limiter: this.fuelCut };
  }
}
