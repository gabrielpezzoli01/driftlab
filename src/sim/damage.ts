import { clamp } from './math';

/**
 * État de dégâts causés par le feu et l'explosion. Chaque composant a une santé 1 → 0 :
 * - moteur : mort à 0 (ne démarre plus) ;
 * - pneus : le caoutchouc qui brûle perd son adhérence ;
 * - freins : une durite brûlée (santé < 0,3) fait chuter la pression du circuit ;
 * - carrosserie : degré de carbonisation (rendu).
 */
export class DamageState {
  engine = 1;
  readonly tires = [1, 1, 1, 1]; // AVG, AVD, ARG, ARD
  brakeFront = 1;
  brakeRear = 1;
  body = 0;

  /** @param fire intensité du feu sur la voiture (0..1), dt en s. Le réservoir est à l'arrière : l'arrière brûle plus vite. */
  update(dt: number, fire: number): void {
    if (fire <= 0) return;
    this.tires[0] = Math.max(0, this.tires[0] - 0.025 * fire * dt);
    this.tires[1] = Math.max(0, this.tires[1] - 0.025 * fire * dt);
    this.tires[2] = Math.max(0, this.tires[2] - 0.045 * fire * dt);
    this.tires[3] = Math.max(0, this.tires[3] - 0.045 * fire * dt);
    this.brakeFront = Math.max(0, this.brakeFront - 0.03 * fire * dt);
    this.brakeRear = Math.max(0, this.brakeRear - 0.06 * fire * dt);
    this.engine = Math.max(0, this.engine - 0.015 * fire * dt);
    this.body = Math.min(1, this.body + 0.04 * fire * dt);
  }

  onExplosion(): void {
    this.engine = Math.max(0, this.engine - 0.6);
    for (let i = 0; i < 4; i++) this.tires[i] = Math.max(0, this.tires[i] - 0.5);
    this.brakeFront = Math.max(0, this.brakeFront - 0.4);
    this.brakeRear = Math.max(0, this.brakeRear - 0.4);
    this.body = Math.min(1, this.body + 0.5);
  }

  gripScale(i: number): number {
    return 0.25 + 0.75 * clamp(this.tires[i] / 0.5, 0, 1);
  }

  get engineDead(): boolean {
    return this.engine <= 0.02;
  }
  get frontLineFailed(): boolean {
    return this.brakeFront < 0.3;
  }
  get rearLineFailed(): boolean {
    return this.brakeRear < 0.3;
  }

  reset(): void {
    this.engine = 1;
    this.tires.fill(1);
    this.brakeFront = this.brakeRear = 1;
    this.body = 0;
  }
}
