import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import type { RayHit } from './corner';

export const PHYSICS_DT = 1 / 240;

export interface Prop {
  body: RAPIER.RigidBody;
  half: [number, number, number];
  dynamic: boolean;
}

/** Enveloppe de Rapier : gravité, sol plat immense, obstacles, requêtes de rayon pour les suspensions. */
export class PhysicsWorld {
  readonly world: RAPIER.World;
  readonly props: Prop[] = [];
  private readonly ray: RAPIER.Ray;
  private readonly hit: RayHit = { distance: 0, normal: new Vector3(0, 1, 0) };
  private excluded: RAPIER.RigidBody | undefined;
  private readonly queue = new RAPIER.EventQueue(true);
  private readonly chassisColliders = new Set<number>();
  /** Somme des forces de contact (N) subies par le châssis pendant le dernier pas (hors contacts faibles). */
  impactForce = 0;

  static async create(): Promise<PhysicsWorld> {
    await RAPIER.init();
    return new PhysicsWorld();
  }

  private constructor() {
    this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = PHYSICS_DT;
    this.ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });
    // sol : grand parallélépipède dont la face haute est à y = 0
    const ground = this.world.createCollider(RAPIER.ColliderDesc.cuboid(6000, 1, 6000).setTranslation(0, -1, 0).setFriction(1.0));
    void ground;
  }

  /** Déclare un collider du châssis : ses contacts forts sont remontés dans `impactForce`. */
  registerChassisCollider(c: RAPIER.Collider): void {
    c.setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS);
    c.setContactForceEventThreshold(20000);
    this.chassisColliders.add(c.handle);
  }

  /**
   * Souffle d'une explosion : chaque corps dynamique reçoit une variation de vitesse qui décroît en (r0/r)^1,6, dirigée
   * à l'opposé du centre avec une composante vers le haut.
   */
  addBlast(center: { x: number; y: number; z: number }, deltaV0: number, r0 = 3): number {
    let hit = 0;
    for (const p of this.props) {
      if (!p.dynamic) continue;
      const t = p.body.translation();
      const dx = t.x - center.x;
      const dy = t.y - center.y + 1.2;
      const dz = t.z - center.z;
      const r = Math.hypot(dx, dy, dz);
      const dv = deltaV0 * Math.pow(r0 / Math.max(r, r0), 1.6);
      if (dv < 0.3) continue;
      const m = p.body.mass();
      const k = (m * dv) / Math.max(r, 1e-6);
      p.body.applyImpulse({ x: dx * k, y: dy * k, z: dz * k }, true);
      p.body.applyTorqueImpulse({ x: (Math.random() - 0.5) * m * dv * 0.3, y: (Math.random() - 0.5) * m * dv * 0.3, z: (Math.random() - 0.5) * m * dv * 0.3 }, true);
      hit++;
    }
    return hit;
  }

  /** Corps exclu des lancers de rayon (le châssis de la voiture). */
  setExcluded(body: RAPIER.RigidBody): void {
    this.excluded = body;
  }

  addStaticBox(center: [number, number, number], half: [number, number, number], rotation?: { x: number; y: number; z: number; w: number }): Prop {
    const bodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(...center);
    if (rotation) bodyDesc.setRotation(rotation);
    const body = this.world.createRigidBody(bodyDesc);
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(...half).setFriction(0.9), body);
    const prop: Prop = { body, half, dynamic: false };
    this.props.push(prop);
    return prop;
  }

  addDynamicBox(center: [number, number, number], half: [number, number, number], mass: number): Prop {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(...center));
    const vol = 8 * half[0] * half[1] * half[2];
    this.world.createCollider(RAPIER.ColliderDesc.cuboid(...half).setDensity(mass / vol).setFriction(0.7).setRestitution(0.1), body);
    const prop: Prop = { body, half, dynamic: true };
    this.props.push(prop);
    return prop;
  }

  castRay(origin: Vector3, dir: Vector3, maxLen: number): RayHit | null {
    const r = this.ray;
    r.origin.x = origin.x;
    r.origin.y = origin.y;
    r.origin.z = origin.z;
    r.dir.x = dir.x;
    r.dir.y = dir.y;
    r.dir.z = dir.z;
    const h = this.world.castRayAndGetNormal(r, maxLen, true, undefined, undefined, undefined, this.excluded);
    if (!h) return null;
    this.hit.distance = h.timeOfImpact;
    this.hit.normal.set(h.normal.x, h.normal.y, h.normal.z);
    return this.hit;
  }

  step(): void {
    this.world.step(this.queue);
    this.impactForce = 0;
    this.queue.drainContactForceEvents((ev) => {
      if (this.chassisColliders.has(ev.collider1()) || this.chassisColliders.has(ev.collider2())) this.impactForce += ev.totalForceMagnitude();
    });
  }
}
