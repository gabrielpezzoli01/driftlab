import type { CarSpec, TireSpec } from './types';
import { DEG } from '../sim/math';

/**
 * Pneus calés sur le modèle 3D publié (Widebody Drift Coupe, mis à l'échelle de l'empattement 2,62 m) :
* avant ≈ 309/27 R21,5 (rayon 0,357 m), arrière ≈ 384/23 R22,5 (rayon 0,373 m), mesurés sur le pneu du modèle (matériaux « Tread_Sport » et « Sidewall »). Ils remplissent ainsi les passages de roue du modèle.
 */
const tire = (o: { radius: number; width: number; aspect: number; rimDiameter: number; rimWidth: number; inertia: number; unsprung: number; kv: number; cv: number }): TireSpec => ({
  radius: o.radius,
  width: o.width,
  aspect: o.aspect,
  rimDiameter: o.rimDiameter,
  rimWidth: o.rimWidth,
  mu0: 1.08,
  fz0: 3200,
  loadSensitivity: 0.16,
  kappaPeak: 0.14,
  alphaPeak: 0.17,
  relaxLength: 0.35,
  vertStiffness: o.kv,
  vertDamping: o.cv,
  rollingResistance: 0.011,
  wheelInertia: o.inertia,
  unsprungMass: o.unsprung,
});

/**
 * Coupé propulsion, moteur 4 cylindres en ligne 2,0 L atmosphérique, boîte manuelle 6 rapports, différentiel arrière autobloquant.
 * Les valeurs sont celles d'un coupé sportif de ~1 300 kg ; elles seront affinées lors de l'étalonnage.
 */
export const sportCoupe: CarSpec = {
  name: 'Coupé propulsion 2.0 (v0)',
  mass: 1340, // +40 kg : jantes, pneus et disques plus grands (la masse suspendue reste ≈ 1 180 kg)
  cgHeight: 0.5,
  wheelbase: 2.62,
  frontWeight: 0.52,
  inertia: { roll: 490, yaw: 2240, pitch: 2090 },
  length: 4.45,
  width: 1.8,
  height: 1.3,
  engine: {
    cylinders: 4,
    bore: 0.086,
    stroke: 0.086,
    rodLength: 0.143,
    reciprocatingMass: 0.52,
    compressionRatio: 11.5,
    inertia: 0.22,
    torqueCurve: [
      [0, 40],
      [500, 85],
      [1000, 130],
      [1500, 150],
      [2000, 165],
      [2500, 175],
      [3000, 185],
      [3500, 192],
      [4000, 198],
      [4500, 203],
      [5000, 207],
      [5500, 210],
      [6000, 208],
      [6500, 202],
      [7000, 192],
      [7500, 170],
      [8000, 140],
    ],
    idleRpm: 850,
    limiterRpm: 7600,
    limiterHysteresis: 120,
    stallRpm: 280,
    starterTorque: 75,
    starterCutoffRpm: 650,
    friction: [8, 0.0016, 2.5e-7],
    pumpingTorque: 12,
    firingOrder: [1, 3, 4, 2],
  },
  gearbox: {
    // rapports = dents de l'arbre secondaire / dents du contre-arbre (somme constante = entraxe constant)
    inputStage: [28, 28],
    forwardPairs: [
      [12, 43],
      [17, 38],
      [22, 33],
      [25, 30],
      [28, 27],
      [31, 24],
    ],
    reverse: [12, 20, 41],
    finalDrive: [11, 51], // 4,64 au lieu de 3,91 : rapport / rayon de roue inchangé malgré les roues plus grandes
    inputInertia: 0.03,
    propInertia: 0.05,
    efficiency: 0.93,
    shiftTime: 0.16,
  },
  clutch: { maxTorque: 380, biteStart: 0.22, biteEnd: 0.72 },
  diff: { type: 'lsd', preload: 60, powerRamp: 0.35, coastRamp: 0.2 },
  front: {
    trackHalf: 0.8627, // voie avant 1,725 m = voie du modèle (1,62 m) × 1,065
    wheelRate: 28000,
    damperBump: 1800,
    damperRebound: 3400,
    antiRoll: 6900, // abaissé : même raideur de roulis totale malgré la voie plus large (K ∝ t²)
    bumpTravel: 0.085,
    droopTravel: 0.1,
    staticCamber: -1.0 * DEG,
    toeIn: 0.0,
    steered: true,
    driven: false,
    tire: tire({ radius: 0.3568, width: 0.309, aspect: 27, rimDiameter: 21.5, rimWidth: 0.26, inertia: 2.0, unsprung: 38, kv: 280000, cv: 1300 }),
    // discThermalMass : seule la piste de friction chauffe pendant les quelques secondes d'un freinage (le bol et le moyeu suivent lentement)
    brake: { discRadius: 0.2, padEffRadius: 0.155, pistonArea: 2.513e-3, padArea: 0.0095, padThickness: 0.012, discThermalMass: 2400, padThermalMass: 1400, coolingArea: 0.3 },
  },
  rear: {
    trackHalf: 0.8861, // voie arrière 1,772 m = voie du modèle (1,664 m) × 1,065
    wheelRate: 26000,
    damperBump: 1700,
    damperRebound: 3200,
    antiRoll: 3200,
    bumpTravel: 0.085,
    droopTravel: 0.105,
    staticCamber: -1.5 * DEG,
    toeIn: 0.0007,
    steered: false,
    driven: true,
    tire: tire({ radius: 0.3728, width: 0.384, aspect: 23, rimDiameter: 22.5, rimWidth: 0.33, inertia: 2.5, unsprung: 42, kv: 300000, cv: 1400 }),
    brake: { discRadius: 0.19, padEffRadius: 0.148, pistonArea: 1.45e-3, padArea: 0.0075, padThickness: 0.011, discThermalMass: 1800, padThermalMass: 1100, coolingArea: 0.26 },
  },
  sus: {
    lowerBall: [-0.045, -0.19],
    upperBall: [-0.085, 0.19],
    lowerInner: [-0.46, -0.19],
    upperInner: [-0.38, 0.17],
    springTop: [-0.3, 0.52],
    springArmT: 0.7,
  },
  steering: { maxAngle: 0.56, ackermann: 0.8 },
  brakeSystem: {
    masterBore: 0.0222,
    pedalRatio: 4.0,
    maxPedalForce: 350,
    boosterGain: 1.0,
    boosterVacuumVolume: 3,
    biasFront: 0.58,
    lineLagApply: 0.035,
    lineLagRelease: 0.06,
    handbrake: { maxTorque: 1500 },
    absDefault: true,
    absSlipRelease: 0.17,
    absSlipApply: 0.11,
    absReleaseRate: 1.0e7, // 100 bar/s
    absApplyRate: 4.0e7, // 400 bar/s
  },
  hull: { front: 2.2, rear: 2.4, halfWidth: 0.98 },
  // Réservoir de 60 L en selle derrière l'essieu arrière : à plein il déporte ~2 % du poids vers l'arrière par rapport à la référence (30 L)
  fuel: {
    capacityL: 60,
    initialL: 45,
    referenceL: 30,
    density: 0.745,
    lhv: 43e6,
    tank: { cx: -1.8, cy: -0.3, cz: 0, lx: 0.55, ly: 0.14, lz: 0.9 }, // 69 L géométriques : 13 % de volume d'expansion au plein de 60 L
    pickup: { x: -0.12, z: 0 },
    pickupMinDepth: 0.006,
    lowFuelL: 7,
    refuelRateLps: 0.9,
  },
  aero: { cdA: 0.65, clA: 0.12, rho: 1.2 },
};
