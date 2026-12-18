// Description purement "données" d'un véhicule : tout ce qui est physique est ici, rien n'est codé en dur dans le simulateur.

import type { FuelSpec } from '../sim/fuel';

export interface EngineSpec {
  cylinders: number;
  bore: number; // m
  stroke: number; // m
  rodLength: number; // m (entraxe bielle)
  reciprocatingMass: number; // kg par cylindre (piston + segments + 1/3 bielle)
  compressionRatio: number;
  inertia: number; // kg·m² (vilebrequin + volant moteur + plateau d'embrayage)
  torqueCurve: [number, number][]; // [tr/min, N·m] couple net pleine charge
  idleRpm: number;
  limiterRpm: number;
  limiterHysteresis: number;
  stallRpm: number;
  starterTorque: number; // N·m
  starterCutoffRpm: number;
  friction: [number, number, number]; // N·m = c0 + c1·rpm + c2·rpm²
  pumpingTorque: number; // N·m de frein moteur de pompage, papillon fermé
  firingOrder: number[]; // ex. [1,3,4,2]
}

export interface GearboxSpec {
  /** Étage d'entrée à prise constante : [dents du pignon de l'arbre primaire, dents du pignon du contre-arbre] (rapport 1 : 28/28). */
  inputStage: [number, number];
  /** Boîte à 3 arbres (primaire et secondaire alignés, contre-arbre décalé) : [dents du pignon du contre-arbre, dents du pignon de l'arbre secondaire] ; rapport = secondaire / contre-arbre. */
  forwardPairs: [number, number][];
  /** Marche arrière : [pignon d'entrée, pignon intermédiaire, pignon de sortie]. */
  reverse: [number, number, number];
  /** Pont : [dents du pignon d'attaque, dents de la couronne]. */
  finalDrive: [number, number];
  inputInertia: number; // arbre primaire + disque
  propInertia: number; // arbre de transmission + pignon d'attaque
  efficiency: number;
  shiftTime: number; // s (temps de synchronisation)
}

export interface ClutchSpec {
  maxTorque: number; // N·m
  biteStart: number; // course de pédale où l'embrayage commence à patiner (0..1)
  biteEnd: number; // course où il est complètement débrayé
}

export interface DiffSpec {
  type: 'open' | 'lsd';
  preload: number; // N·m
  powerRamp: number; // fraction du couple d'entrée verrouillée en accélération
  coastRamp: number;
}

export interface TireSpec {
  radius: number; // rayon à vide (m)
  width: number; // m
  aspect: number; // % (flanc)
  rimDiameter: number; // pouces (diamètre nominal)
  rimWidth: number; // m (largeur de jante)
  mu0: number; // adhérence pic à Fz0
  fz0: number; // charge de référence (N)
  loadSensitivity: number; // perte relative de μ pour +100 % de charge
  kappaPeak: number; // glissement longitudinal au pic
  alphaPeak: number; // dérive au pic (rad)
  relaxLength: number; // m
  vertStiffness: number; // N/m
  vertDamping: number; // N·s/m
  rollingResistance: number; // coefficient
  wheelInertia: number; // kg·m² (roue + pneu + disque + demi-arbre)
  unsprungMass: number; // kg par coin
}

/** Frein d'une roue : disque ventilé + étrier à pistons hydrauliques. */
export interface BrakeSpec {
  discRadius: number; // m, rayon extérieur du disque
  padEffRadius: number; // m, rayon effectif de la garniture (centre de pression)
  pistonArea: number; // m², surface de pistons de CHAQUE côté du disque (force de serrage = pression × surface)
  padArea: number; // m²
  padThickness: number; // m, garniture neuve
  discThermalMass: number; // J/K (masse du disque × chaleur massique)
  padThermalMass: number; // J/K, pour l'ensemble des garnitures de la roue
  coolingArea: number; // m², surface d'échange du disque (faces + ailettes)
}

/** Circuit hydraulique, servofrein et frein à main. */
export interface BrakeSystemSpec {
  masterBore: number; // m, alésage du maître-cylindre (un par circuit)
  pedalRatio: number; // démultiplication de la pédale
  maxPedalForce: number; // N, effort maximal du conducteur
  boosterGain: number; // surcroît d'assistance avec le vide plein (pression = effort × rapport × (1 + gain × vide))
  boosterVacuumVolume: number; // nombre d'appuis pleins que l'accumulateur de vide fournit moteur coupé
  biasFront: number; // 0..1, répartition par palonnier (0,5 = pressions égales)
  lineLagApply: number; // s, constante de temps (compliance des flexibles, inertie du fluide)
  lineLagRelease: number; // s
  handbrake: { maxTorque: number }; // N·m par roue arrière à la tension maximale du câble
  absDefault: boolean;
  absSlipRelease: number; // glissement au-delà duquel l'ABS relâche
  absSlipApply: number; // en dessous, il ré-applique
  absReleaseRate: number; // Pa/s, vitesse de baisse de pression par l'électrovanne d'échappement
  absApplyRate: number; // Pa/s, vitesse de remontée (admission, plus lente)
}

export interface AxleSpec {
  trackHalf: number; // m
  wheelRate: number; // N/m, raideur ressort ramenée à la roue
  damperBump: number; // N·s/m à la roue (compression)
  damperRebound: number; // N·s/m à la roue (détente)
  antiRoll: number; // N/m (raideur de barre anti-roulis ramenée à la roue)
  bumpTravel: number; // m, début de butée de compression
  droopTravel: number; // m, début de butée de détente
  staticCamber: number; // rad
  toeIn: number; // rad
  steered: boolean;
  driven: boolean;
  tire: TireSpec;
  brake: BrakeSpec;
}

/** Points durs d'une suspension à double triangle, relatifs au centre de roue : [Δs latéral vers l'extérieur, Δy vertical]. */
export interface SusHardpoints {
  lowerBall: [number, number];
  upperBall: [number, number];
  lowerInner: [number, number];
  upperInner: [number, number];
  springTop: [number, number];
  springArmT: number; // position de l'ancrage bas du ressort sur le triangle inférieur (0 = pivot, 1 = rotule)
}

export interface CarSpec {
  name: string;
  mass: number; // masse totale (kg)
  cgHeight: number; // m au-dessus du sol
  wheelbase: number;
  frontWeight: number; // fraction de masse sur l'essieu avant
  inertia: { roll: number; yaw: number; pitch: number }; // masse suspendue, kg·m²
  length: number;
  width: number;
  height: number;
  engine: EngineSpec;
  gearbox: GearboxSpec;
  clutch: ClutchSpec;
  diff: DiffSpec;
  front: AxleSpec;
  rear: AxleSpec;
  sus: SusHardpoints;
  steering: { maxAngle: number; ackermann: number };
  brakeSystem: BrakeSystemSpec;
  fuel: FuelSpec;
  /** Enveloppe de collision du châssis dans le repère CG (m). */
  hull: { front: number; rear: number; halfWidth: number };
  aero: { cdA: number; clA: number; rho: number };
}
