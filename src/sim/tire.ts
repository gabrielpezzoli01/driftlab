import type { TireSpec } from '../vehicles/types';
import { clamp } from './math';

/**
 * Courbe d'adhérence normalisée f(σ) (σ = glissement combiné / glissement au pic, pic en σ = 1).
 * f = sin(C·atan(Bσ)), E = 0. Avec C = 1,4 : B = tan(π/2C) fait culminer la courbe en σ = 1,
 * et la force retombe vers sin(C·π/2) ≈ 0,81 du pic en glissement total (dérive possible).
 */
export const TIRE_C = 1.4;
export const TIRE_B = Math.tan(Math.PI / (2 * TIRE_C));

export function adhesionCurve(sigma: number): number {
  return Math.sin(TIRE_C * Math.atan(TIRE_B * sigma));
}

/** Pente df/dσ. */
export function adhesionSlope(sigma: number): number {
  const bs = TIRE_B * sigma;
  return (TIRE_C * TIRE_B * Math.cos(TIRE_C * Math.atan(bs))) / (1 + bs * bs);
}

export interface TireForces {
  fx: number; // N, + = vers l'avant du plan de roue
  fy: number; // N, + = vers la droite du plan de roue
  sigma: number;
  /** Raideur d'asservissement dFx/dκ (N par unité de glissement), pour l'intégration implicite de la roue. */
  slopeX: number;
}

/** Adhérence maximale à la charge Fz (sensibilité à la charge incluse). */
export function peakFriction(spec: TireSpec, fz: number, surface = 1): number {
  const mu = spec.mu0 * (1 - spec.loadSensitivity * (fz / spec.fz0 - 1));
  return clamp(mu, 0.5 * spec.mu0, 1.4 * spec.mu0) * surface;
}

/**
 * Forces de pneu à partir des glissements (déjà filtrés par la longueur de relaxation).
 * kappa = glissement longitudinal ; slipTan = tan(dérive), positif quand le pneu doit pousser vers la droite.
 * La force résultante est portée par le vecteur de glissement : l'ellipse de friction est respectée par construction.
 */
export function tireForces(spec: TireSpec, fz: number, kappa: number, slipTan: number, surface = 1): TireForces {
  if (fz <= 0) return { fx: 0, fy: 0, sigma: 0, slopeX: 0 };
  const sx = kappa / spec.kappaPeak;
  const sy = slipTan / Math.tan(spec.alphaPeak);
  const sigma = Math.hypot(sx, sy);
  const mu = peakFriction(spec, fz, surface);
  if (sigma < 1e-6) return { fx: 0, fy: 0, sigma: 0, slopeX: (mu * fz * TIRE_B * TIRE_C) / spec.kappaPeak };
  const f = mu * fz * adhesionCurve(sigma);
  const cx = sx / sigma;
  const slope = Math.max(0, mu * fz * adhesionSlope(sigma)) / spec.kappaPeak;
  return { fx: f * cx, fy: (f * sy) / sigma, sigma, slopeX: slope * cx * cx };
}

/** Coefficient de filtrage (longueur de relaxation) pour un pas dt à la vitesse v. */
export function relaxationFactor(speed: number, dt: number, relaxLength: number): number {
  return 1 - Math.exp((-Math.max(speed, 0.5) * dt) / relaxLength);
}
