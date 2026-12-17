import RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { CarSpec } from '../vehicles/types';
import { AutoTransmission } from './autoTransmission';
import { BrakeSystem } from './brakes';
import { Corner, type Accumulator, type ChassisState } from './corner';
import { Clutch, Gearbox, solveDriveline } from './drivetrain';
import { Engine } from './engine';
import { GRAVITY, RPM_TO_RAD, TAU, clamp, lerp, wrap } from './math';
import type { PhysicsWorld } from './world';

export interface DriveInputs {
  throttle: number; // 0..1
  brake: number; // 0..1
  handbrake: number; // 0..1
  steer: number; // -1..1, + = gauche
  clutch: number; // 0..1, pédale (mode manuel)
  shiftUp: boolean;
  shiftDown: boolean;
  gearTarget: number | null; // -1 = R, 0 = N, 1..6
  toggleIgnition: boolean;
}

/** Braquage des roues avant avec géométrie d'Ackermann partielle. delta > 0 = virage à gauche. Retourne [gauche, droite]. */
export function ackermann(delta: number, wheelbase: number, track: number, factor: number): [number, number] {
  const a = Math.abs(delta);
  if (a < 1e-5) return [delta, delta];
  const R = wheelbase / Math.tan(a);
  const inner = lerp(a, Math.atan(wheelbase / (R - track / 2)), factor);
  const outer = lerp(a, Math.atan(wheelbase / (R + track / 2)), factor);
  return delta > 0 ? [inner, outer] : [-outer, -inner];
}

export class Vehicle {
  readonly spec: CarSpec;
  readonly physics: PhysicsWorld;
  readonly body: RAPIER.RigidBody;
  readonly corners: Corner[];
  readonly engine: Engine;
  readonly clutch: Clutch;
  readonly gearbox: Gearbox;
  readonly auto = new AutoTransmission();
  readonly brakes: BrakeSystem;
  readonly sprungMass: number;

  assisted = true; // boîte et embrayage automatiques
  steerAssist = true;

  readonly ch: ChassisState = {
    pos: new Vector3(),
    quat: new Quaternion(),
    vel: new Vector3(),
    angVel: new Vector3(),
    up: new Vector3(0, 1, 0),
    fwd: new Vector3(1, 0, 0),
    right: new Vector3(0, 0, 1),
  };
  private readonly acc: Accumulator = { force: new Vector3(), torque: new Vector3() };
  private readonly tmp = new Vector3();
  private readonly cast = (o: Vector3, d: Vector3, len: number) => this.physics.castRay(o, d, len);

  // état conducteur / commandes effectives
  speed = 0; // m/s le long de l'axe avant
  private prevSpeed = 0;
  /** Décélération longitudinale filtrée (m/s², > 0 en freinant), mesurée sur le châssis comme le ferait l'accéléromètre de l'ABS. */
  longDecel = 0;
  throttleEff = 0;
  brakeEff = 0;
  steerAngle = 0;
  starterTime = 0;
  // angles d'arbres pour le rendu (intégrés à partir des vraies vitesses)
  inputAngle = 0;
  propAngle = 0;
  carrierAngle = 0;
  readonly gearAngles: number[];
  spiderAngle = 0;
  inputOmega = 0;
  clutchTorque = 0;

  constructor(spec: CarSpec, physics: PhysicsWorld) {
    this.spec = spec;
    this.physics = physics;
    const unsprung = 2 * (spec.front.tire.unsprungMass + spec.rear.tire.unsprungMass);
    this.sprungMass = spec.mass - unsprung;
    const L = spec.wheelbase;
    const a = L * (1 - spec.frontWeight); // CG -> essieu avant
    const b = L * spec.frontWeight; // CG -> essieu arrière
    const fLoad = (this.sprungMass * GRAVITY * spec.frontWeight) / 2;
    const rLoad = (this.sprungMass * GRAVITY * (1 - spec.frontWeight)) / 2;
    const mk = (id: 'FL' | 'FR' | 'RL' | 'RR', front: boolean, side: -1 | 1): Corner =>
      new Corner({
        id,
        x: front ? a : -b,
        side,
        axle: front ? spec.front : spec.rear,
        sus: spec.sus,
        staticLoad: front ? fLoad : rLoad,
        cgHeight: spec.cgHeight,
      });
    this.corners = [mk('FL', true, -1), mk('FR', true, 1), mk('RL', false, -1), mk('RR', false, 1)];

    this.engine = new Engine(spec.engine);
    this.clutch = new Clutch(spec.clutch);
    this.gearbox = new Gearbox(spec.gearbox);
    this.gearAngles = new Array(this.gearbox.gearCount).fill(0);
    this.brakes = new BrakeSystem(spec.brakeSystem, spec.front.brake, spec.rear.brake);

    // châssis : masse et inertie imposées, colliders sans densité ; l'origine du corps est le centre de gravité
    const hw = spec.hull.halfWidth;
    const desc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(0, 0.62, 0)
      .setCanSleep(false)
      .setCcdEnabled(true)
      .setAdditionalMassProperties(
        this.sprungMass,
        { x: 0, y: 0, z: 0 },
        { x: spec.inertia.roll, y: spec.inertia.yaw, z: spec.inertia.pitch },
        { x: 0, y: 0, z: 0, w: 1 },
      );
    this.body = physics.world.createRigidBody(desc);
    physics.setExcluded(this.body);
    const hull = (hx: number, hy: number, hz: number, x: number, y: number, z: number) =>
      physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setDensity(0).setFriction(0.6).setRestitution(0.05),
        this.body,
      );
    const hl = (spec.hull.front + spec.hull.rear) / 2;
    hull(hl, 0.27, hw, (spec.hull.front - spec.hull.rear) / 2, -0.11, 0); // caisse basse (tout le gabarit du modèle)
    hull(0.95, 0.3, hw - 0.2, -0.45, 0.46, 0); // habitacle
    this.body.recomputeMassPropertiesFromColliders(); // Rapier ne l'actualise sinon qu'au premier pas du monde
    this.readChassis();
  }

  private readChassis(): void {
    const c = this.ch;
    const t = this.body.translation();
    const q = this.body.rotation();
    const v = this.body.linvel();
    const w = this.body.angvel();
    c.pos.set(t.x, t.y, t.z);
    c.quat.set(q.x, q.y, q.z, q.w);
    c.vel.set(v.x, v.y, v.z);
    c.angVel.set(w.x, w.y, w.z);
    c.up.set(0, 1, 0).applyQuaternion(c.quat);
    c.fwd.set(1, 0, 0).applyQuaternion(c.quat);
    c.right.set(0, 0, 1).applyQuaternion(c.quat);
  }

  get rpm(): number {
    return this.engine.rpm;
  }

  /** Vitesse de roue moyenne des roues motrices ramenée au sol (m/s). */
  get drivenWheelSpeed(): number {
    return 0.5 * (this.corners[2].omega + this.corners[3].omega) * this.corners[2].reff;
  }

  /** Remet la voiture au-dessus du sol à (x, z) avec le cap `yaw` ; le moteur reste en marche s'il l'était. */
  reset(x = 0, z = 0, yaw = 0): void {
    const wasRunning = this.engine.running;
    this.body.setTranslation({ x, y: 0.7, z }, true);
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);
    this.body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.corners.forEach((c) => c.reset());
    this.brakes.reset();
    this.engine.reset();
    if (wasRunning) {
      this.engine.ignition = true;
      this.engine.running = true;
      this.engine.omega = this.spec.engine.idleRpm * RPM_TO_RAD;
    }
    this.gearbox.gear = 0;
    this.clutch.pedal = 0;
    this.auto.reset();
    this.steerAngle = 0;
    this.readChassis();
  }

  /** Avance la voiture d'un pas de physique. La simulation du monde (`physics.step()`) est appelée ensuite par l'appelant. */
  step(dt: number, inp: DriveInputs): void {
    this.readChassis();
    const ch = this.ch;
    const e = this.engine;
    const spec = this.spec;
    this.speed = ch.vel.dot(ch.fwd);
    const aLong = (this.speed - this.prevSpeed) / dt;
    this.prevSpeed = this.speed;
    this.longDecel += (-Math.sign(this.speed || 1) * aLong - this.longDecel) * (1 - Math.exp(-dt / 0.04));

    // ---- contact / démarreur ----
    if (inp.toggleIgnition) {
      if (e.ignition) {
        e.ignition = false;
        e.starter = false;
      } else {
        e.ignition = true;
        e.starter = true;
        this.starterTime = 0;
      }
    }
    if (e.starter) {
      this.starterTime += dt;
      if (this.starterTime > 6) e.starter = false;
    }

    // ---- pédales, boîte, embrayage ----
    let throttle = inp.throttle;
    let brake = inp.brake;
    if (this.assisted) {
      const out = this.auto.update(dt, {
        rawThrottle: inp.throttle,
        rawBrake: inp.brake,
        speed: this.speed,
        rpm: e.rpm,
        running: e.running,
        gear: this.gearbox.gear,
        targetGear: this.gearbox.targetGear,
        isShifting: this.gearbox.isShifting,
        gearCount: this.gearbox.gearCount,
        ratioOf: (g) => this.gearbox.ratioOf(g),
        shiftTime: spec.gearbox.shiftTime,
      });
      if (out.gearRequest !== null) this.gearbox.request(out.gearRequest, this.clutch.engagement(), true);
      const target = this.clutch.pedalForEngagement(out.clutchEngagement);
      const d = target - this.clutch.pedal;
      this.clutch.pedal += clamp(d, -3.5 * dt, 10 * dt);
      if (out.reverse) {
        throttle = inp.brake;
        brake = inp.throttle;
      }
      if (out.throttleCut) throttle = 0;
    } else {
      this.clutch.pedal = inp.clutch;
      let target: number | null = null;
      if (inp.gearTarget !== null) target = inp.gearTarget;
      else if (inp.shiftUp) target = this.gearbox.targetGear + 1;
      else if (inp.shiftDown) target = this.gearbox.targetGear - 1;
      if (target !== null && !(target === -1 && Math.abs(this.speed) > 2)) {
        this.gearbox.request(target, this.clutch.engagement(), false);
      }
    }
    this.gearbox.update(dt);
    this.throttleEff = throttle;
    this.brakeEff = brake;
    e.pedal = throttle;

    // ---- direction ----
    const speedAbs = Math.abs(this.speed);
    const maxA = this.steerAssist
      ? (spec.steering.maxAngle - 0.09) / (1 + (speedAbs / 9) * (speedAbs / 9)) + 0.09
      : spec.steering.maxAngle;
    const target = inp.steer * maxA;
    this.steerAngle += clamp(target - this.steerAngle, -3 * dt, 3 * dt);
    const [sl, sr] = ackermann(this.steerAngle, spec.wheelbase, 2 * spec.front.trackHalf, spec.steering.ackermann);
    this.corners[0].steer = sl;
    this.corners[1].steer = sr;

    // ---- freins ----
    const [fl, fr, rl, rr] = this.corners;
    const wheelStates = this.corners.map((c) => ({ omega: c.omega, radius: c.reff }));
    this.brakes.hydraulics(dt, { brake, handbrake: inp.handbrake, engineRunning: e.running, manifoldLoad: e.load, longDecel: this.longDecel }, wheelStates);
    this.corners.forEach((c, i) => (c.brakeCmd = this.brakes.torque[i]));

    // ---- coins : contact, pneus, suspensions ----
    this.acc.force.set(0, 0, 0);
    this.acc.torque.set(0, 0, 0);
    fl.update(dt, ch, this.cast, fr.z, this.acc);
    fr.update(dt, ch, this.cast, fl.z, this.acc);
    rl.update(dt, ch, this.cast, rr.z, this.acc);
    rr.update(dt, ch, this.cast, rl.z, this.acc);

    // ---- aérodynamique ----
    const v2 = ch.vel.length();
    this.acc.force.addScaledVector(ch.vel, -0.5 * spec.aero.rho * spec.aero.cdA * v2);
    this.acc.force.addScaledVector(ch.up, -0.5 * spec.aero.rho * spec.aero.clA * v2 * v2);

    // ---- moteur + chaîne cinématique ----
    const Te = e.computeNetTorque(dt);
    const gb = spec.gearbox;
    const G = this.gearbox.total;
    const out = solveDriveline({
      dt,
      engineOmega: e.omega,
      engineInertia: spec.engine.inertia,
      engineTorque: Te,
      clutchCapacity: this.clutch.capacity(),
      ratio: G,
      finalRatio: this.gearbox.finalRatio,
      efficiency: gb.efficiency,
      inputInertia: gb.inputInertia,
      propInertia: gb.propInertia,
      wheelInertia: rl.axle.tire.wheelInertia,
      wL: rl.omega,
      wR: rr.omega,
      resistL: rl.resist0,
      resistR: rr.resist0,
      kL: rl.kImpl,
      kR: rr.kImpl,
      diff: spec.diff,
    });
    this.clutchTorque = out.clutchTorque;
    const speedMs = ch.vel.length();
    const wLold = rl.omega;
    const wRold = rr.omega;
    rl.commitSpin(dt, wLold + out.dWL);
    rr.commitSpin(dt, wRold + out.dWR);
    for (const c of [fl, fr]) {
      const dw = -c.resist0 / (c.axle.tire.wheelInertia / dt + c.kImpl);
      c.commitSpin(dt, c.omega + dw);
    }
    e.integrate(dt, out.clutchTorque);
    // échauffement des freins : énergie réellement dissipée par le frottement de garniture
    this.brakes.thermal(dt, this.corners.map((c) => ({ omega: c.omega, radius: c.reff })), this.corners.map((c) => c.brakeSigned), speedMs);
    this.corners.forEach((c, i) => (c.temp = this.brakes.discT[i]));

    // réactions sur le châssis : couples d'essieu (entraînement - frein) et réaction du groupe moteur/boîte
    const tq = this.tmp;
    const axleTorque = [-fl.brakeSigned, -fr.brakeSigned, out.driveL - rl.brakeSigned, out.driveR - rr.brakeSigned];
    this.corners.forEach((c, i) => {
      tq.copy(c.axleDir).multiplyScalar(-axleTorque[i]);
      this.acc.torque.add(tq);
    });
    tq.copy(ch.fwd).multiplyScalar(out.clutchTorque * this.gearbox.ratio);
    this.acc.torque.add(tq);

    // ---- angles d'arbres pour le rendu ----
    const wC = 0.5 * (rl.omega + rr.omega);
    const wIn = G !== 0 ? out.inputOmega : e.omega * this.clutch.engagement();
    this.inputOmega = wIn;
    this.inputAngle = wrap(this.inputAngle + wIn * dt, TAU);
    this.carrierAngle = wrap(this.carrierAngle + wC * dt, TAU);
    this.propAngle = wrap(this.propAngle + this.gearbox.finalRatio * wC * dt, TAU);
    this.spiderAngle = wrap(this.spiderAngle + 0.5 * (rl.omega - rr.omega) * dt, TAU);
    for (let k = 0; k < this.gearAngles.length; k++) {
      this.gearAngles[k] = wrap(this.gearAngles[k] + (wIn / this.gearbox.forward[k]) * dt, TAU);
    }

    // ---- application au châssis ----
    const F = this.acc.force;
    const T = this.acc.torque;
    this.body.applyImpulse({ x: F.x * dt, y: F.y * dt, z: F.z * dt }, true);
    this.body.applyTorqueImpulse({ x: T.x * dt, y: T.y * dt, z: T.z * dt }, true);
  }
}
