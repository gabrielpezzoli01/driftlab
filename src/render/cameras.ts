import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Controls } from '../input/controls';
import { clamp, smoothstep } from '../sim/math';

export const CAMERA_NAMES = ['Poursuite', 'Intérieur', 'Inspection (orbite)', 'Libre'];

const angleDiff = (a: number, b: number): number => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};

/** Quatre caméras : poursuite, intérieur (tête mobile à la souris), inspection autour de la voiture, libre (clic droit + ZQSD/WASD, E/F monter-descendre). */
export class CameraRig {
  mode = 0;
  /** Amplitude de secousse (m) appliquée après le calcul de la caméra (explosion, impacts). */
  shake = 0;
  private readonly orbit: OrbitControls;
  private yaw = 0;
  private readonly pos = new THREE.Vector3();
  private readonly look = new THREE.Vector3();
  private headYaw = 0;
  private headPitch = 0;
  private freeYaw = 0;
  private freePitch = 0;
  private rmb = false;
  private drag = false;
  private readonly lastCar = new THREE.Vector3();
  private initialised = false;
  private readonly t1 = new THREE.Vector3();
  private readonly t2 = new THREE.Vector3();
  private readonly fix = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);

  constructor(private readonly camera: THREE.PerspectiveCamera, dom: HTMLElement, private readonly controls: Controls) {
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.minDistance = 1.2;
    this.orbit.maxDistance = 30;
    this.orbit.enabled = false;
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    dom.addEventListener('pointerdown', (e) => {
      if (e.button === 2) this.rmb = true;
      if (e.button === 0) this.drag = true;
    });
    window.addEventListener('pointerup', (e) => {
      if (e.button === 2) this.rmb = false;
      if (e.button === 0) this.drag = false;
    });
    window.addEventListener('pointermove', (e) => {
      if (this.mode === 1 && this.drag) {
        this.headYaw = clamp(this.headYaw - e.movementX * 0.004, -2.2, 2.2);
        this.headPitch = clamp(this.headPitch - e.movementY * 0.004, -0.9, 0.9);
      } else if (this.mode === 3 && this.rmb) {
        this.freeYaw -= e.movementX * 0.0035;
        this.freePitch = clamp(this.freePitch - e.movementY * 0.0035, -1.5, 1.5);
      }
    });
  }

  get name(): string {
    return CAMERA_NAMES[this.mode];
  }

  next(): void {
    this.mode = (this.mode + 1) % 4;
    this.orbit.enabled = this.mode === 2;
    this.initialised = false;
    this.controls.suppress = false;
    if (this.mode === 1) {
      this.headYaw = 0;
      this.headPitch = 0;
    }
    if (this.mode === 3) {
      const e = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
      this.freeYaw = e.y;
      this.freePitch = e.x;
    }
  }

  update(dt: number, carPos: THREE.Vector3, carQuat: THREE.Quaternion, carVel: THREE.Vector3, eye: THREE.Vector3): void {
    const cam = this.camera;
    const speed = carVel.length();
    if (this.mode === 0) {
      cam.fov = 62 + 10 * smoothstep(10, 70, speed);
      const fwd = this.t1.set(1, 0, 0).applyQuaternion(carQuat);
      const carYaw = Math.atan2(-fwd.z, fwd.x);
      let target = carYaw;
      if (speed > 4) target = carYaw + angleDiff(Math.atan2(-carVel.z, carVel.x), carYaw) * 0.45 * smoothstep(4, 12, speed);
      if (!this.initialised) this.yaw = target;
      this.yaw += angleDiff(target, this.yaw) * (1 - Math.exp(-3.4 * dt));
      const dist = 5.9 + speed * 0.025;
      const desired = this.t2.set(carPos.x - Math.cos(this.yaw) * dist, Math.max(carPos.y + 1.75, 0.6), carPos.z + Math.sin(this.yaw) * dist);
      if (!this.initialised) {
        this.pos.copy(desired);
        this.initialised = true;
      } else this.pos.lerp(desired, 1 - Math.exp(-9 * dt));
      this.look.set(carPos.x + Math.cos(this.yaw) * 2.5, carPos.y + 0.55, carPos.z - Math.sin(this.yaw) * 2.5);
      cam.position.copy(this.pos);
      cam.lookAt(this.look);
    } else if (this.mode === 1) {
      cam.fov = 78;
      cam.position.copy(eye);
      const head = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.headPitch, this.headYaw, 0, 'YXZ'));
      cam.quaternion.copy(carQuat).multiply(this.fix).multiply(head);
    } else if (this.mode === 2) {
      cam.fov = 50;
      if (!this.initialised) {
        this.orbit.target.copy(carPos).add(new THREE.Vector3(0, 0.3, 0));
        cam.position.copy(carPos).add(new THREE.Vector3(4.2, 1.8, 3.6));
        this.lastCar.copy(carPos);
        this.initialised = true;
      }
      const delta = this.t1.subVectors(carPos, this.lastCar);
      this.orbit.target.add(delta);
      cam.position.add(delta);
      this.lastCar.copy(carPos);
      this.orbit.update();
    } else {
      cam.fov = 62;
      this.controls.suppress = this.rmb;
      cam.quaternion.setFromEuler(new THREE.Euler(this.freePitch, this.freeYaw, 0, 'YXZ'));
      if (this.rmb) {
        const k = this.controls;
        const v = (k.isDown('shift') ? 18 : 6) * dt;
        const f = this.t1.set(0, 0, -1).applyQuaternion(cam.quaternion);
        const r = this.t2.set(1, 0, 0).applyQuaternion(cam.quaternion);
        if (k.isDown('w') || k.isDown('z')) cam.position.addScaledVector(f, v);
        if (k.isDown('s')) cam.position.addScaledVector(f, -v);
        if (k.isDown('d')) cam.position.addScaledVector(r, v);
        if (k.isDown('a') || k.isDown('q')) cam.position.addScaledVector(r, -v);
        if (k.isDown('e')) cam.position.y += v;
        if (k.isDown('f')) cam.position.y -= v;
      }
      cam.position.y = Math.max(cam.position.y, 0.15);
    }
    if (this.shake > 0.002) {
      cam.position.x += (Math.random() - 0.5) * this.shake;
      cam.position.y += (Math.random() - 0.5) * this.shake;
      cam.position.z += (Math.random() - 0.5) * this.shake;
    }
    cam.updateProjectionMatrix();
  }
}
