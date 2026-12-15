import { Quaternion, Vector3 } from 'three';
import type { AxleSpec, SusHardpoints } from '../vehicles/types';
import { GRAVITY, TAU, clamp, smoothstep, wrap } from './math';
import { SuspensionGeometry, makePose } from './suspensionGeometry';
import { relaxationFactor, tireForces } from './tire';

export interface ChassisState {
  pos: Vector3;
  quat: Quaternion;
  vel: Vector3;
  angVel: Vector3;
  up: Vector3;
  fwd: Vector3;
  right: Vector3;
}

export interface RayHit {
  distance: number;
  normal: Vector3;
}
export type RayCaster = (origin: Vector3, dir: Vector3, maxLen: number) => RayHit | null;

export interface Accumulator {
  force: Vector3;
  torque: Vector3;
}

export interface CornerConfig {
  id: 'FL' | 'FR' | 'RL' | 'RR';
  x: number; // position longitudinale de l'essieu dans le repère châssis (m)
  side: -1 | 1; // -1 = gauche, +1 = droite (axe Z du châssis vers la droite)
  axle: AxleSpec;
  sus: SusHardpoints;
  staticLoad: number; // charge statique portée par le ressort (N)
  cgHeight: number;
}

/** Force d'amortisseur à deux pentes (le fort débit de piston est plus mou). v = vitesse de compression. */
export function damperForce(v: number, cBump: number, cReb: number, knee = 0.12): number {
  const c = v >= 0 ? cBump : cReb;
  const a = Math.abs(v);
  const f = a < knee ? c * a : c * knee + 0.35 * c * (a - knee);
  return v >= 0 ? f : -f;
}

// vecteurs temporaires partagés (évite les allocations dans la boucle à 240 Hz)
const rel = new Vector3();
const vC = new Vector3();
const vHub = new Vector3();
const head = new Vector3();
const rightW = new Vector3();
const origin = new Vector3();
const down = new Vector3();
const df = new Vector3();
const dl = new Vector3();
const nrm = new Vector3(0, 1, 0);
const ftire = new Vector3();
const fp = new Vector3();
const tq = new Vector3();
const patch = new Vector3();

const WREG = 0.5; // rad/s : zone de régularisation du frottement sec (frein, roulement)

export class Corner {
  readonly cfg: CornerConfig;
  readonly axle: AxleSpec;
  readonly geom: SuspensionGeometry;
  readonly side: number;
  readonly x: number;
  readonly springRate: number; // N/m au niveau du ressort
  readonly cBump: number;
  readonly cReb: number;
  readonly preload: number;
  readonly L0: number;

  // état
  z = 0;
  vu = 0; // vitesse absolue de la masse non suspendue le long de l'axe haut du châssis
  omega = 0;
  spin = 0;
  steer = 0;
  kf = 0;
  sf = 0;
  temp = 60;
  brakeCmd = 0;
  readonly pose = makePose();

  // sorties
  inContact = false;
  fn = 0;
  fx = 0;
  fy = 0;
  sigma = 0;
  slipRatio = 0;
  slipAngle = 0;
  reff: number;
  resist0 = 0;
  kImpl = 0;
  brakeSigned = 0;
  readonly hub = new Vector3();
  readonly axleDir = new Vector3(0, 0, -1);
  readonly contact = new Vector3();
  readonly groundNormal = new Vector3(0, 1, 0);

  constructor(cfg: CornerConfig) {
    this.cfg = cfg;
    this.axle = cfg.axle;
    this.side = cfg.side;
    this.x = cfg.x;
    const t = cfg.axle.tire;
    this.reff = t.radius;
    const wheelCenter: [number, number] = [cfg.axle.trackHalf, -cfg.cgHeight + t.radius];
    this.geom = new SuspensionGeometry(cfg.sus, wheelCenter);
    const p0 = this.geom.poseAt(0, makePose());
    const mr0 = p0.motionRatio;
    this.L0 = p0.springLen;
    this.springRate = cfg.axle.wheelRate / (mr0 * mr0);
    this.cBump = cfg.axle.damperBump / (mr0 * mr0);
    this.cReb = cfg.axle.damperRebound / (mr0 * mr0);
    this.preload = cfg.staticLoad / mr0;
    this.geom.poseAt(0, this.pose);
  }

  /** Efficacité de freinage selon la température du disque (fading). */
  get brakeFade(): number {
    return 1 - 0.45 * smoothstep(450, 800, this.temp);
  }

  /** Force verticale du ressort/amortisseur sur la roue à débattement z (vitesse nulle, barre anti-roulis neutre), sans changer l'état. */
  staticWheelForce(z: number): number {
    const saveZ = this.z;
    const savePose = this.geom.poseAt(z, makePose());
    this.z = z;
    Object.assign(this.pose, { motionRatio: savePose.motionRatio, springLen: savePose.springLen });
    const f = this.suspensionForce(0, z);
    this.z = saveZ;
    this.geom.poseAt(saveZ, this.pose);
    return f;
  }

  private suspensionForce(zdot: number, zOther: number): number {
    const pose = this.pose;
    const ax = this.axle;
    const mr = pose.motionRatio;
    const fs = this.preload + this.springRate * (this.L0 - pose.springLen);
    const fd = damperForce(mr * zdot, this.cBump, this.cReb);
    let f = (fs + fd) * mr;
    const z = this.z;
    if (z > ax.bumpTravel) {
      const d = z - ax.bumpTravel;
      f += 160000 * d + 2.2e7 * d * d * d + 3500 * Math.max(0, zdot);
    }
    if (z < -ax.droopTravel) {
      const d = -ax.droopTravel - z;
      f -= 160000 * d + 2.2e7 * d * d * d + 3500 * Math.max(0, -zdot);
    }
    f += ax.antiRoll * (z - zOther);
    return f;
  }

  /**
   * Un pas : lancer de rayon, contact pneu, forces de glissement, dynamique verticale de la masse non suspendue,
   * forces transmises au châssis. La vitesse de rotation de la roue est ensuite mise à jour par la chaîne cinématique.
   */
  update(dt: number, ch: ChassisState, cast: RayCaster, zOther: number, acc: Accumulator, surface = 1): void {
    const ax = this.axle;
    const t = ax.tire;
    const pose = this.geom.poseAt(this.z, this.pose);
    this.z = pose.z;

    rel.set(this.x, pose.wheel[1], this.side * pose.wheel[0]).applyQuaternion(ch.quat);
    this.hub.copy(ch.pos).add(rel);
    vC.crossVectors(ch.angVel, rel).add(ch.vel);
    const vcu = vC.dot(ch.up);
    vHub.copy(vC).addScaledVector(ch.up, this.vu - vcu);

    const delta = this.steer + ax.toeIn * this.side;
    head.copy(ch.fwd).applyAxisAngle(ch.up, delta);
    rightW.copy(ch.right).applyAxisAngle(ch.up, delta);
    this.axleDir.copy(rightW).negate();

    const lead = t.radius + 0.12;
    origin.copy(this.hub).addScaledVector(ch.up, lead);
    down.copy(ch.up).negate();
    const hit = cast(origin, down, lead + t.radius);

    let fn = 0;
    let fx = 0;
    let fy = 0;
    let kw = 0;
    let den = 1;
    this.inContact = false;
    ftire.set(0, 0, 0);

    if (hit && hit.normal.dot(ch.up) > 0.3) {
      const pen = t.radius - (hit.distance - lead);
      if (pen > 0) {
        this.inContact = true;
        nrm.copy(hit.normal);
        this.groundNormal.copy(nrm);
        this.contact.copy(origin).addScaledVector(down, hit.distance);
        df.copy(head).addScaledVector(nrm, -head.dot(nrm)).normalize();
        dl.crossVectors(df, nrm);
        fn = clamp(t.vertStiffness * pen + t.vertDamping * -vHub.dot(nrm), 0, 80000);
        const vx = vHub.dot(df);
        const vy = vHub.dot(dl);
        this.reff = t.radius - pen / 3;
        const rw = this.omega * this.reff;
        den = Math.max(Math.abs(vx), Math.abs(rw), 0.5);
        const kappaSS = (rw - vx) / den;
        const slipSS = -vy / Math.max(Math.abs(vx), 1.0);
        const a = relaxationFactor(Math.max(Math.hypot(vx, vy), Math.abs(rw)), dt, t.relaxLength);
        this.kf += a * (kappaSS - this.kf);
        this.sf += a * (slipSS - this.sf);
        const F = tireForces(t, fn, this.kf, this.sf, surface);
        fx = F.fx;
        fy = F.fy;
        this.sigma = F.sigma;
        this.slipRatio = this.kf;
        this.slipAngle = Math.atan(-this.sf);
        kw = (this.reff * this.reff * a * F.slopeX) / den;
        ftire.addScaledVector(nrm, fn).addScaledVector(df, fx).addScaledVector(dl, fy);
      }
    }
    if (!this.inContact) {
      this.kf = 0;
      this.sf = 0;
      this.sigma = 0;
      this.slipRatio = 0;
      this.slipAngle = 0;
      this.reff = t.radius;
    }
    this.fn = fn;
    this.fx = fx;
    this.fy = fy;

    // frottement sec sur la roue : frein + résistance au roulement, régularisés près de l'arrêt
    const rrMax = fn > 0 ? t.rollingResistance * fn * this.reff : 0;
    const fric = this.brakeCmd + rrMax;
    const sat = clamp(this.omega / WREG, -1, 1);
    this.brakeSigned = this.brakeCmd * sat;
    this.resist0 = this.reff * fx + fric * sat;
    this.kImpl = kw + (Math.abs(this.omega) < WREG ? fric / WREG : 0);

    // dynamique verticale de la masse non suspendue (axe haut du châssis)
    const fu = ftire.dot(ch.up);
    const zdot = this.vu - vcu;
    const fDown = this.suspensionForce(zdot, zOther);
    this.vu += (dt * (fu - fDown - t.unsprungMass * GRAVITY * ch.up.y)) / t.unsprungMass;
    this.z += dt * (this.vu - vcu);
    const zHi = this.geom.zMax - 1e-3;
    const zLo = this.geom.zMin + 1e-3;
    if (this.z > zHi) {
      this.z = zHi;
      if (this.vu > vcu) this.vu = vcu;
    } else if (this.z < zLo) {
      this.z = zLo;
      if (this.vu < vcu) this.vu = vcu;
    }

    // forces sur le châssis : composante du pneu perpendiculaire à l'axe + effort de suspension, appliqués au moyeu
    fp.copy(ftire).addScaledVector(ch.up, -fu + fDown);
    acc.force.add(fp);
    tq.crossVectors(rel, fp);
    acc.torque.add(tq);
    if (this.inContact) {
      // couple de report entre le point de contact et le moyeu, hors axe de roue (déjà pris par la dynamique de roue)
      patch.copy(this.contact).sub(this.hub);
      tq.crossVectors(patch, ftire);
      tq.addScaledVector(this.axleDir, -tq.dot(this.axleDir));
      acc.torque.add(tq);
    }
  }

  /** Applique la nouvelle vitesse de roue (issue de la chaîne cinématique) et met à jour l'angle et la thermique du frein. */
  commitSpin(dt: number, omegaNew: number, speed: number): void {
    this.omega = omegaNew;
    this.spin = wrap(this.spin + omegaNew * dt, TAU);
    const power = Math.abs(this.brakeSigned * omegaNew);
    const cooling = (12 + 1.6 * speed) * (this.temp - 25);
    this.temp += ((power - cooling) * dt) / this.axle.brake.thermalMass;
    if (this.temp < 25) this.temp = 25;
  }

  reset(): void {
    this.z = 0;
    this.vu = 0;
    this.omega = 0;
    this.steer = 0;
    this.kf = 0;
    this.sf = 0;
    this.temp = 60;
    this.brakeCmd = 0;
  }
}
