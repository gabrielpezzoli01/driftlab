import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import type { PhysicsWorld, Prop } from '../sim/world';
import { groundTexture } from './materials';

const SHADOW_HALF = 11;
export const SUN_DIR = new THREE.Vector3(Math.cos(0.66) * Math.cos(2.4), Math.sin(0.66), Math.cos(0.66) * Math.sin(2.4)).normalize();

/** Scène du monde : ciel, lumière, éclairage d'environnement, sol quadrillé immense, obstacles. */
export class GameScene {
  readonly scene = new THREE.Scene();
  readonly renderer: THREE.WebGLRenderer;
  readonly camera: THREE.PerspectiveCamera;
  readonly sun: THREE.DirectionalLight;
  private readonly dynamicProps: { prop: Prop; mesh: THREE.Mesh }[] = [];

  constructor(canvas: HTMLCanvasElement) {
    const r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    r.setSize(window.innerWidth, window.innerHeight);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.72;
    this.renderer = r;
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.05, 9000);

    // ciel
    const sky = new Sky();
    sky.scale.setScalar(450000);
    const u = sky.material.uniforms;
    u['turbidity'].value = 3.5;
    u['rayleigh'].value = 1.4;
    u['mieCoefficient'].value = 0.004;
    u['mieDirectionalG'].value = 0.82;
    u['sunPosition'].value.copy(SUN_DIR);
    this.scene.add(sky);
    this.scene.fog = new THREE.FogExp2(0xb7c8dc, 0.00042);

    // éclairage d'environnement : dôme dégradé (ciel / horizon / sol) + disque solaire, filtré pour les reflets PBR
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(50, 48, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: { uSun: { value: SUN_DIR.clone() } },
        vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
        fragmentShader: `varying vec3 vP; uniform vec3 uSun;
          void main(){
            float h = vP.y;
            vec3 zenith = vec3(0.16,0.34,0.74);
            vec3 horizon = vec3(0.70,0.78,0.88);
            vec3 ground = vec3(0.30,0.31,0.33);
            vec3 c = h > 0.0 ? mix(horizon, zenith, pow(clamp(h,0.0,1.0),0.55)) : mix(horizon*0.8, ground, clamp(-h*4.0,0.0,1.0));
            float s = pow(max(dot(normalize(vP), normalize(uSun)),0.0), 900.0) * 60.0;
            gl_FragColor = vec4(c*1.5 + vec3(1.0,0.93,0.82)*s, 1.0);
          }`,
      }),
    );
    const envScene = new THREE.Scene();
    envScene.add(dome);
    const pmrem = new THREE.PMREMGenerator(r);
    this.scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    pmrem.dispose();

    // soleil + ombres suivant la voiture
    this.sun = new THREE.DirectionalLight(0xfff1dd, 3.1);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    const sc = this.sun.shadow.camera;
    sc.left = -SHADOW_HALF;
    sc.right = SHADOW_HALF;
    sc.top = SHADOW_HALF;
    sc.bottom = -SHADOW_HALF;
    sc.near = 1;
    sc.far = 140;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.012;
    this.sun.shadow.radius = 2.5;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x6b6e72, 0.35));

    // sol : béton gris clair, quadrillage de 1 m, joints de 10 m
    const gt = groundTexture();
    const size = 12000;
    gt.map.repeat.set(size / 10, size / 10);
    gt.normalMap.repeat.set(size / 10, size / 10);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ map: gt.map, normalMap: gt.normalMap, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.93, metalness: 0 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);
    gt.map.anisotropy = gt.normalMap.anisotropy = r.capabilities.getMaxAnisotropy();

    // repères visuels pour le sens de la vitesse : mâts tous les 150 m (sans collision)
    const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.12, 0.12, 8, 10), new THREE.MeshStandardMaterial({ color: 0xe0562a, roughness: 0.6 }), 15 * 15);
    const m = new THREE.Matrix4();
    let k = 0;
    for (let i = -7; i <= 7; i++)
      for (let j = -7; j <= 7; j++) {
        if (i === 0 && j === 0) m.setPosition(0, -100, 0);
        else m.setPosition(i * 150, 4, j * 150);
        pole.setMatrixAt(k++, m);
      }
    this.scene.add(pole);

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      r.setSize(window.innerWidth, window.innerHeight);
    });
  }

  /** Obstacles de test (rampes, dos d'âne, caisses) : même géométrie côté physique et côté rendu. */
  addProps(physics: PhysicsWorld): void {
    const rampMat = new THREE.MeshStandardMaterial({ color: 0x8b8f95, roughness: 0.8 });
    const crateMat = new THREE.MeshStandardMaterial({ color: 0xc27a2c, roughness: 0.7 });
    const addStatic = (center: [number, number, number], half: [number, number, number], rotZ = 0, mat = rampMat): void => {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), rotZ);
      physics.addStaticBox(center, half, { x: q.x, y: q.y, z: q.z, w: q.w });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(half[0] * 2, half[1] * 2, half[2] * 2), mat);
      mesh.position.set(...center);
      mesh.quaternion.copy(q);
      mesh.castShadow = mesh.receiveShadow = true;
      this.scene.add(mesh);
    };
    // rampes : arête basse affleurant le sol
    for (const [x, z, len, ang] of [
      [45, 0, 7, 0.17],
      [45, 28, 5, 0.3],
    ] as const) {
      const yc = len * Math.sin(ang) - 0.2 * Math.cos(ang);
      addStatic([x, yc, z], [len, 0.2, 2.6], ang);
      addStatic([x + len * 2 * Math.cos(ang) * 0.5 + 3.2, yc - len * Math.sin(ang) * 0.5 + 0.0, z], [3.2, 0.08, 2.6], 0);
    }
    // dos d'âne
    for (let i = 0; i < 5; i++) addStatic([-30 - i * 6, 0.0, 0], [0.5, 0.06, 4], 0.0, new THREE.MeshStandardMaterial({ color: 0xe9c53a, roughness: 0.7 }));
    // mur de caisses
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 6 - row; col++) {
        const half: [number, number, number] = [0.45, 0.45, 0.45];
        const p = physics.addDynamicBox([80 + row * 0.02, 0.46 + row * 0.92, -10 + col * 0.95 + row * 0.47], half, 28);
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.9), crateMat);
        mesh.castShadow = mesh.receiveShadow = true;
        this.scene.add(mesh);
        this.dynamicProps.push({ prop: p, mesh });
      }
  }

  syncProps(): void {
    for (const { prop, mesh } of this.dynamicProps) {
      const t = prop.body.translation();
      const q = prop.body.rotation();
      mesh.position.set(t.x, t.y, t.z);
      mesh.quaternion.set(q.x, q.y, q.z, q.w);
    }
  }

  /**
   * Recentre le volume d'ombre sur la voiture. La cible est calée sur la grille de texels de la carte d'ombre (dans le repère de la
   * lumière) : sans cela l'ombre « nage » et se décale d'une image à l'autre.
   */
  followSun(target: THREE.Vector3): void {
    const texel = (2 * SHADOW_HALF) / this.sun.shadow.mapSize.x;
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), SUN_DIR).normalize();
    const up = new THREE.Vector3().crossVectors(SUN_DIR, right).normalize();
    const tr = target.dot(right);
    const tu = target.dot(up);
    const snapped = target.clone().addScaledVector(right, Math.round(tr / texel) * texel - tr).addScaledVector(up, Math.round(tu / texel) * texel - tu);
    this.sun.target.position.copy(snapped);
    this.sun.position.copy(snapped).addScaledVector(SUN_DIR, 70);
    this.sun.target.updateMatrixWorld();
  }
}
