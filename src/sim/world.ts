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
    this.world.step();
  }
}
