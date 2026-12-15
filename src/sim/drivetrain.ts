import type { ClutchSpec, DiffSpec, GearboxSpec } from '../vehicles/types';
import { clamp, invSmoothstep, smoothstep } from './math';

export class Clutch {
  readonly spec: ClutchSpec;
  /** Course de pédale : 0 = relâchée (embrayé), 1 = enfoncée à fond (débrayé). */
  pedal = 0;

  constructor(spec: ClutchSpec) {
    this.spec = spec;
  }

  /** Fraction du couple maximal transmissible (1 = collé, 0 = libre). */
  engagement(pedal = this.pedal): number {
    return 1 - smoothstep(this.spec.biteStart, this.spec.biteEnd, pedal);
  }

  capacity(): number {
    return this.engagement() * this.spec.maxTorque;
  }

  /** Course de pédale qui donne l'engagement e (utilisé par l'embrayage automatique). */
  pedalForEngagement(e: number): number {
    const { biteStart, biteEnd } = this.spec;
    return biteStart + (biteEnd - biteStart) * invSmoothstep(1 - clamp(e, 0, 1));
  }
}

/**
 * Boîte de vitesses à 2 arbres : chaque rapport est un couple de pignons à nombres de dents entiers, le rapport est sortie/entrée.
 * Le passage d'un rapport passe par le point mort pendant le temps de synchronisation.
 */
export class Gearbox {
  readonly spec: GearboxSpec;
  readonly forward: number[]; // forward[k-1] = rapport du k-ième
  readonly reverseRatio: number;
  readonly finalRatio: number;
  gear = 0; // -1 = marche arrière, 0 = point mort, 1..n
  private pending: number | null = null;
  private timer = 0;
  grindTimer = 0;

  constructor(spec: GearboxSpec) {
    this.spec = spec;
    const first = spec.inputStage[1] / spec.inputStage[0];
    this.forward = spec.forwardPairs.map(([i, o]) => first * (o / i));
    this.reverseRatio = -(spec.reverse[2] / spec.reverse[0]);
    this.finalRatio = spec.finalDrive[1] / spec.finalDrive[0];
  }

  get gearCount(): number {
    return this.forward.length;
  }

  get isShifting(): boolean {
    return this.pending !== null;
  }

  /** Rapport de boîte effectivement engagé (0 au point mort ou pendant la synchronisation). */
  get ratio(): number {
    if (this.pending !== null || this.gear === 0) return 0;
    return this.gear > 0 ? this.forward[this.gear - 1] : this.reverseRatio;
  }

  /** Rapport global boîte × pont. */
  get total(): number {
    return this.ratio * this.finalRatio;
  }

  ratioOf(gear: number): number {
    if (gear === 0) return 0;
    return gear > 0 ? this.forward[gear - 1] : this.reverseRatio;
  }

  /**
   * Demande de changement de rapport. En boîte manuelle, les synchros ne tolèrent pas l'embrayage collé : "craquement", rapport refusé.
   * @returns true si le passage est lancé.
   */
  request(target: number, clutchEngagement: number, assisted: boolean): boolean {
    const t = clamp(Math.round(target), -1, this.gearCount);
    const current = this.pending ?? this.gear;
    if (t === current) return false;
    if (t === 0) {
      this.gear = 0;
      this.pending = null;
      return true;
    }
    if (!assisted && clutchEngagement > 0.3) {
      this.grindTimer = 0.35;
      return false;
    }
    this.gear = 0;
    this.pending = t;
    this.timer = this.spec.shiftTime;
    return true;
  }

  update(dt: number): void {
    if (this.grindTimer > 0) this.grindTimer = Math.max(0, this.grindTimer - dt);
    if (this.pending !== null) {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.gear = this.pending;
        this.pending = null;
      }
    }
  }

  get targetGear(): number {
    return this.pending ?? this.gear;
  }
}

export interface DrivelineInput {
  dt: number;
  engineOmega: number;
  engineInertia: number;
  engineTorque: number; // couple net du moteur, hors embrayage
  clutchCapacity: number;
  ratio: number; // rapport global G = boîte × pont (signé, 0 = point mort)
  finalRatio: number;
  efficiency: number;
  inputInertia: number;
  propInertia: number;
  wheelInertia: number; // par roue motrice
  wL: number;
  wR: number;
  /** Couple résistant libre sur chaque roue motrice (route + freins + roulement), > 0 = s'oppose à la rotation positive. */
  resistL: number;
  resistR: number;
  /** Raideur implicite dRésistance/dω de chaque roue (N·m·s/rad), ≥ 0. */
  kL: number;
  kR: number;
  diff: DiffSpec;
}

export interface DrivelineOutput {
  clutchTorque: number; // couple moteur -> boîte (N·m)
  dWL: number; // variation de vitesse de la roue gauche sur le pas
  dWR: number;
  driveL: number; // couple d'entraînement réellement délivré à chaque roue par le pont
  driveR: number;
  carrierTorque: number; // couple porté par la couronne
  inputOmega: number; // vitesse de l'arbre primaire avant le pas
}

/**
 * Résout un pas de la chaîne moteur → embrayage → boîte → pont → différentiel → 2 roues motrices.
 *
 * Embrayage : couple "deadbeat" qui égalise les vitesses de part et d'autre en un pas, borné par la capacité
 * (collé si le couple demandé est inférieur à la capacité, patinage à couple de glissement sinon).
 * Différentiel : décomposition porte-satellites (somme) / différence, résolue en implicite 2×2 avec la raideur
 * de glissement des pneus, ce qui reste stable quelle que soit la raideur.
 * Inertie ramenée au porte-satellites : I_d = I_arbre·f² + I_primaire·G².
 */
export function solveDriveline(p: DrivelineInput): DrivelineOutput {
  const { dt, ratio: G, finalRatio: f } = p;
  const Iw = p.wheelInertia;
  const Id = p.propInertia * f * f + (G !== 0 ? p.inputInertia * G * G : 0);
  const wC = 0.5 * (p.wL + p.wR);
  const inputOmega = G * wC;

  let Tcl = 0;
  if (G !== 0 && p.clutchCapacity > 0) {
    const G2 = G * G;
    const Idl = p.inputInertia + (2 * Iw + p.propInertia * f * f) / G2;
    const IdlEff = Idl + (dt * (p.kL + p.kR)) / G2;
    const Tdl = -(p.resistL + p.resistR) / G;
    const wFree = p.engineOmega + (dt * p.engineTorque) / p.engineInertia - (inputOmega + (dt * Tdl) / Idl);
    const lock = wFree / (dt * (1 / p.engineInertia + 1 / IdlEff));
    Tcl = clamp(lock, -p.clutchCapacity, p.clutchCapacity);
  }

  const eta = Tcl >= 0 ? p.efficiency : 1 / p.efficiency;
  const Tc = eta * G * Tcl;

  // différentiel
  let Tlk0 = 0;
  let kd = 0;
  if (p.diff.type === 'lsd') {
    const ramp = Tc >= 0 ? p.diff.powerRamp : p.diff.coastRamp;
    const lockMax = p.diff.preload + ramp * Math.abs(Tc);
    const dw = p.wL - p.wR;
    const wreg = 1.0;
    if (Math.abs(dw) < wreg) {
      kd = lockMax / (2 * wreg);
      Tlk0 = -kd * dw;
    } else {
      Tlk0 = (-Math.sign(dw) * lockMax) / 2;
    }
  }

  const h = Id / (4 * dt);
  const aL = Iw / dt + p.kL + h + kd;
  const aR = Iw / dt + p.kR + h + kd;
  const off = h - kd;
  const bL = 0.5 * Tc + Tlk0 - p.resistL;
  const bR = 0.5 * Tc - Tlk0 - p.resistR;
  const det = aL * aR - off * off;
  const dWL = (bL * aR - off * bR) / det;
  const dWR = (aL * bR - off * bL) / det;

  const Tlk = Tlk0 - kd * (dWL - dWR);
  const common = 0.5 * Tc - h * (dWL + dWR);
  return {
    clutchTorque: Tcl,
    dWL,
    dWR,
    driveL: common + Tlk,
    driveR: common - Tlk,
    carrierTorque: Tc,
    inputOmega,
  };
}
