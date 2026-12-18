import type { BrakeSpec, BrakeSystemSpec } from '../vehicles/types';
import { clamp, interp, smoothstep, type Table } from './math';

/**
 * Frottement de garniture en fonction de sa température (°C) : faible à froid, plateau vers 300–450 °C, puis fading
 * (dégazage de la résine) au-delà de ~500 °C.
 */
export const PAD_MU: Table = [
  [0, 0.28],
  [20, 0.32],
  [150, 0.38],
  [300, 0.42],
  [450, 0.43],
  [550, 0.38],
  [650, 0.27],
  [800, 0.18],
];

export const padFriction = (tempC: number): number => interp(PAD_MU, tempC);

const SIGMA = 5.670374e-8;
const AMBIENT = 20;
const WEAR_PER_JOULE = 1.25e-9; // m/J : 1 mm tous les 0,8 MJ dissipés dans la garniture, plus vite à chaud
const PAD_GAP_VISUAL = 0.0025; // m, course visuelle des plaquettes (amplifiée : le jeu réel est ≈ 0,3 mm)

export interface BrakeWheelState {
  omega: number; // rad/s
  radius: number; // rayon de roulement (m)
}

export interface BrakeInputs {
  brake: number; // 0..1 : effort sur la pédale / effort maximal
  handbrake: number; // 0..1 : tension du câble
  engineRunning: boolean;
  manifoldLoad: number; // 0 = papillon fermé (vide maximal) .. 1 = pleine charge (pas de vide)
  /** Décélération longitudinale mesurée (m/s², > 0 en freinant) : l'accéléromètre de l'ABS borne la chute de la vitesse de référence. */
  longDecel?: number;
}

/**
 * Chaîne hydraulique réelle : effort de pédale → servofrein (assistance par le vide du collecteur, accumulateur fini) →
 * maître-cylindre (pression = force / surface) → circuit avant / circuit arrière (palonnier, retard des flexibles) →
 * modulateur ABS par roue → étrier : force de serrage = pression × surface des pistons, couple = 2 faces × μ(T) × force × rayon effectif.
 * L'énergie dissipée échauffe disque et garnitures (deux nœuds thermiques couplés, convection forcée + rayonnement) ; μ(T) fait le fading.
 */
export class BrakeSystem {
  readonly spec: BrakeSystemSpec;
  readonly axle: [BrakeSpec, BrakeSpec];
  absEnabled: boolean;
  biasFront: number;
  /** Durite brûlée ou arrachée : le circuit ne tient plus de pression. */
  failFront = false;
  failRear = false;

  // état hydraulique
  pedalForce = 0;
  vacuum = 1; // 0..1, réserve de vide du servofrein
  mcPressure = 0; // Pa, pression générée par la pédale avant répartition
  lineF = 0; // Pa
  lineR = 0;
  readonly wheelP: number[] = [0, 0, 0, 0]; // Pa, pression à l'étrier (après modulation ABS)
  readonly absActive: boolean[] = [false, false, false, false];
  private readonly absTimer: number[] = [0, 0, 0, 0];
  private readonly prevOmega: number[] = [0, 0, 0, 0];
  private prevInput = 0;
  vRef = 0; // m/s, vitesse de référence estimée par l'ABS

  // état thermique et d'usure
  readonly discT: number[] = [AMBIENT, AMBIENT, AMBIENT, AMBIENT];
  readonly padT: number[] = [AMBIENT, AMBIENT, AMBIENT, AMBIENT];
  readonly padThickness: number[];
  readonly torque: number[] = [0, 0, 0, 0]; // N·m, couple de freinage disponible ce pas (hydraulique + frein à main)
  readonly hydraulicTorque: number[] = [0, 0, 0, 0];

  constructor(spec: BrakeSystemSpec, front: BrakeSpec, rear: BrakeSpec) {
    this.spec = spec;
    this.axle = [front, rear];
    this.absEnabled = spec.absDefault;
    this.biasFront = spec.biasFront;
    this.padThickness = [front.padThickness, front.padThickness, rear.padThickness, rear.padThickness];
  }

  private spec_(i: number): BrakeSpec {
    return this.axle[i < 2 ? 0 : 1];
  }

  get masterArea(): number {
    return Math.PI * (this.spec.masterBore / 2) ** 2;
  }

  /** Pression maître-cylindre pour un effort donné et un état de vide. */
  masterPressure(pedalForce: number, vacuum: number): number {
    return (pedalForce * this.spec.pedalRatio * (1 + this.spec.boosterGain * vacuum)) / this.masterArea;
  }

  /** Force de serrage (N) d'un étrier à la pression p (Pa) : un côté du disque = pression × surface des pistons. */
  clampForce(i: number, p: number): number {
    return Math.max(p - 0.2e5, 0) * this.spec_(i).pistonArea; // 0,2 bar : ressort de rappel / jeu piston
  }

  /** Couple de frottement (N·m) d'une roue pour une pression et une température de garniture données. */
  frictionTorque(i: number, p: number, padTemp: number): number {
    const a = this.spec_(i);
    const worn = smoothstep(0.0005, 0.003, this.padThickness[i]) * 0.7 + 0.3; // garniture usée jusqu'au métal : μ ×0,3
    return 2 * padFriction(padTemp) * worn * this.clampForce(i, p) * a.padEffRadius;
  }

  /**
   * Partie hydraulique et mécanique du pas : met à jour pressions et couples de freinage à appliquer aux roues.
   * `wheels` = les 4 roues (AV gauche, AV droite, AR gauche, AR droite).
   */
  hydraulics(dt: number, inp: BrakeInputs, wheels: BrakeWheelState[]): void {
    const s = this.spec;
    // servofrein : le collecteur recharge l'accumulateur ; chaque appui franc en consomme une fraction
    const manifoldVac = inp.engineRunning ? clamp(1 - inp.manifoldLoad, 0, 1) : 0;
    if (manifoldVac > this.vacuum) this.vacuum += (manifoldVac - this.vacuum) * (1 - Math.exp(-dt * 1.1));
    const rise = Math.max(0, inp.brake - this.prevInput);
    this.vacuum = clamp(this.vacuum - (rise / s.boosterVacuumVolume) * (0.4 + 0.6 * this.vacuum), 0, 1);
    this.prevInput = inp.brake;

    this.pedalForce = clamp(inp.brake, 0, 1) * s.maxPedalForce;
    this.mcPressure = this.masterPressure(this.pedalForce, this.vacuum);
    const tF = this.failFront ? 0 : this.mcPressure * 2 * this.biasFront;
    const tR = this.failRear ? 0 : this.mcPressure * 2 * (1 - this.biasFront);
    this.lineF += (tF - this.lineF) * (1 - Math.exp(-dt / (tF > this.lineF ? s.lineLagApply : s.lineLagRelease)));
    this.lineR += (tR - this.lineR) * (1 - Math.exp(-dt / (tR > this.lineR ? s.lineLagApply : s.lineLagRelease)));

    // vitesse de référence ABS : roue la plus rapide, qui ne peut baisser que de la décélération réellement mesurée
    // (sans accéléromètre : plafonnée à 1,2 g, ce qui sous-estime la vitesse réelle quand toutes les roues glissent)
    let fastest = 0;
    for (const w of wheels) fastest = Math.max(fastest, Math.abs(w.omega * w.radius));
    const decay = inp.longDecel !== undefined ? clamp(inp.longDecel, 0, 15) : 12;
    this.vRef = Math.max(fastest, this.vRef - decay * dt);

    for (let i = 0; i < 4; i++) {
      const line = i < 2 ? this.lineF : this.lineR;
      const w = wheels[i];
      const vw = Math.abs(w.omega * w.radius);
      const decel = (w.omega - this.prevOmega[i]) / dt;
      this.prevOmega[i] = w.omega;
      let p = this.wheelP[i];
      if (this.absEnabled && this.vRef > 2.5 && line > 3e5) {
        const slip = (this.vRef - vw) / this.vRef;
        const decelLimit = -22 / Math.max(w.radius, 0.2); // rad/s² : décélération de roue impossible pour un pneu qui adhère
        if (slip > s.absSlipRelease || decel < decelLimit) {
          p -= s.absReleaseRate * dt; // relâchement (électrovanne d'échappement)
          this.absTimer[i] = 0.18;
        } else if (slip < s.absSlipApply) {
          p += s.absApplyRate * dt; // ré-application progressive (électrovanne d'admission)
        }
        p = Math.min(p, line);
      } else {
        p = line;
      }
      this.absTimer[i] = Math.max(0, this.absTimer[i] - dt);
      this.absActive[i] = this.absTimer[i] > 0;
      this.wheelP[i] = clamp(p, 0, Math.max(line, 0));
    }

    for (let i = 0; i < 4; i++) {
      this.hydraulicTorque[i] = this.frictionTorque(i, this.wheelP[i], this.padT[i]);
      const hb = i >= 2 ? clamp(inp.handbrake, 0, 1) * s.handbrake.maxTorque : 0; // câble mécanique, essieu arrière seulement
      this.torque[i] = this.hydraulicTorque[i] + hb;
    }
  }

  /**
   * Partie thermique : `applied[i]` = couple de freinage effectivement dissipé (N·m), `speed` = vitesse de la voiture (m/s) pour le
   * refroidissement par l'air.
   */
  thermal(dt: number, wheels: BrakeWheelState[], applied: number[], speed: number): void {
    for (let i = 0; i < 4; i++) {
      const a = this.spec_(i);
      const w = wheels[i];
      const power = Math.abs(applied[i] * w.omega); // W
      const Td = this.discT[i];
      const Tp = this.padT[i];
      const hA = a.coolingArea * (25 + 12 * speed); // W/K : convection forcée (l'air arrive dans la jante)
      const rad = 0.7 * SIGMA * a.coolingArea * (Math.pow(Td + 273.15, 4) - Math.pow(AMBIENT + 273.15, 4));
      const conduction = 18 * (Td - Tp); // W : disque → garnitures
      this.discT[i] = clamp(Td + ((0.88 * power - hA * (Td - AMBIENT) - rad - conduction) * dt) / a.discThermalMass, AMBIENT, 1100);
      this.padT[i] = clamp(Tp + ((0.12 * power + conduction - 6 * (Tp - AMBIENT)) * dt) / a.padThermalMass, AMBIENT, 1100);
      // usure : proportionnelle à l'énergie, accélérée à chaud
      const hot = 1 + clamp((Tp - 300) / 300, 0, 2);
      this.padThickness[i] = Math.max(0, this.padThickness[i] - power * dt * WEAR_PER_JOULE * hot);
    }
  }

  /** Jeu visuel d'une garniture (m) : s'annule dès que la pression plaque la garniture sur le disque. */
  padGap(i: number): number {
    return PAD_GAP_VISUAL * (1 - clamp(this.wheelP[i] / 3e5, 0, 1));
  }

  adjustBias(delta: number): void {
    this.biasFront = clamp(this.biasFront + delta, 0.35, 0.7);
  }

  reset(): void {
    this.pedalForce = this.mcPressure = this.lineF = this.lineR = this.vRef = this.prevInput = 0;
    this.vacuum = 1;
    this.failFront = this.failRear = false;
    for (let i = 0; i < 4; i++) {
      this.wheelP[i] = 0;
      this.absActive[i] = false;
      this.absTimer[i] = 0;
      this.prevOmega[i] = 0;
      this.discT[i] = this.padT[i] = AMBIENT;
      this.torque[i] = this.hydraulicTorque[i] = 0;
    }
  }
}
