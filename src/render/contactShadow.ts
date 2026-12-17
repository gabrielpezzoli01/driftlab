import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';
import { smoothstep } from '../sim/math';

function blobTexture(w: number, h: number, core: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  // rectangle arrondi flou : noyau sombre + pénombre
  const img = g.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (x / (w - 1)) * 2 - 1;
      const v = (y / (h - 1)) * 2 - 1;
      const d = Math.pow(Math.pow(Math.abs(u), 3.2) + Math.pow(Math.abs(v), 3.2), 1 / 3.2); // super-ellipse
      const a = 1 - smoothstep(core, 1, d);
      const i = (y * w + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 0;
      img.data[i + 3] = a * 255;
    }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Ombre de contact : occlusion ambiante sous la caisse et à chaque pneu, que l'ombre portée du soleil (floue, décalée par
 * l'inclinaison de la lumière) ne donne pas. Suit la voiture, s'estompe quand elle décolle.
 */
export class ContactShadow {
  readonly group = new THREE.Group();
  private readonly body: THREE.Mesh;
  private readonly tires: THREE.Mesh[] = [];
  private readonly mat: THREE.MeshBasicMaterial[] = [];
  private readonly fwd = new THREE.Vector3();

  constructor() {
    const mk = (tex: THREE.Texture, sx: number, sz: number, opacity: number): THREE.Mesh => {
      const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      this.mat.push(m);
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
      mesh.rotation.x = -Math.PI / 2;
      mesh.scale.set(sx, sz, 1);
      mesh.renderOrder = 2;
      this.group.add(mesh);
      return mesh;
    };
    this.body = mk(blobTexture(256, 128, 0.35), 5.4, 2.6, 0.5);
    const tireTex = blobTexture(64, 128, 0.2);
    for (let i = 0; i < 4; i++) this.tires.push(mk(tireTex, 0.5, 1.05, 0.55));
  }

  /** `groundY` : hauteur du sol sous la voiture (0 sur le terrain plat). */
  update(v: Vehicle, pos: THREE.Vector3, quat: THREE.Quaternion, groundY = 0): void {
    this.fwd.set(1, 0, 0).applyQuaternion(quat);
    const yaw = Math.atan2(-this.fwd.z, this.fwd.x);
    const clearance = Math.max(pos.y - groundY - 0.485, 0);
    const k = 1 - smoothstep(0.1, 1.2, clearance);
    this.body.position.set(pos.x, groundY + 0.012, pos.z);
    this.body.rotation.set(-Math.PI / 2, 0, 0);
    this.body.rotateZ(yaw);
    this.mat[0].opacity = 0.5 * k;
    v.corners.forEach((c, i) => {
      const m = this.tires[i];
      const on = c.inContact;
      m.visible = on;
      if (!on) return;
      m.position.set(c.contact.x, c.contact.y + 0.014, c.contact.z);
      m.rotation.set(-Math.PI / 2, 0, 0);
      m.rotateZ(Math.atan2(-this.fwd.z, this.fwd.x) + c.steer);
      m.scale.set(1.0, c.axle.tire.width * 1.4, 1); // 1 m dans le sens de la marche, un peu plus large que le pneu
      this.mat[i + 1].opacity = 0.55 * smoothstep(0, 600, c.fn);
    });
  }
}
