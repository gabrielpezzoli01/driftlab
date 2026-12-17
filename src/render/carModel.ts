import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import type { Materials } from './materials';

/**
 * Intégration d'un modèle de voiture (GLB) à la place de la carrosserie procédurale.
 * Aucune dépendance à la physique : le modèle est seulement recalé (échelle + position) pour que ses passages de roue
 * soient centrés sur les roues physiques, qui continuent d'être les roues procédurales (pneus sculptés, disques, étriers).
 * Voir docs/MODELS.md pour le cahier des charges destiné à qui fournit le modèle.
 */

export type Axis = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';

export interface CarModelManifest {
  /** Fichier .glb relatif au manifeste. */
  file: string;
  /** Axe du modèle qui pointe vers l'avant de la voiture (glTF standard : +z). */
  forward?: Axis;
  /** Axe du modèle qui pointe vers le haut (glTF standard : +y). */
  up?: Axis;
  /** Facteur pour obtenir des mètres (1 = mètres, 0.01 = centimètres, 0.001 = millimètres). */
  units?: number;
  /** Rotation supplémentaire autour de la verticale, en degrés (réglage fin). */
  yawDeg?: number;
  /** Multiplicateur d'échelle appliqué après l'ajustement automatique (réglage fin, 1 par défaut). */
  scaleMul?: number;
  /** Décalage final dans le repère châssis (m) : [avant, haut, droite]. */
  offset?: [number, number, number];
  /**
   * Voie du modèle différente de la voie physique : "uniform" (défaut) garde les proportions et avertit ;
   * "squash" écrase le modèle latéralement pour que ses passages de roue tombent sur les roues physiques (déformation visible si > 10 %).
   */
  trackFit?: 'uniform' | 'squash';
  /** Mode d'ajustement : "wheels" aligne les essieux sur ceux de la physique (par défaut) ; "length" ajuste la longueur hors tout. */
  fit?: 'wheels' | 'length';
  fitLength?: number;
  /** Fragments de noms (insensibles à la casse) des objets qui forment les roues du modèle : ils sont masqués. */
  wheelTokens?: string[];
  /** Noms supplémentaires à masquer (volant du modèle, moteur du modèle, essuie-glaces…). */
  hideTokens?: string[];
  /**
   * Matériaux du modèle à masquer (noms exacts, insensibles à la casse) : pièces mécaniques dessinées dans le modèle
   * (ressorts, amortisseurs, étriers, bras…) qui feraient doublon avec la mécanique simulée du jeu.
   */
  hideMaterials?: string[];
  /** Remplace un matériau du modèle (nom exact) par un matériau du jeu : "carbon" (carbone vernis), "paint" (peinture), "chrome", "trim" (plastique noir). */
  materialOverrides?: Record<string, 'carbon' | 'paint' | 'chrome' | 'trim'>;
  /** Matériaux repeints par notre vernis (caisse). */
  paintTokens?: string[];
  glassTokens?: string[];
  /** Éléments d'habitacle (restent visibles quand la carrosserie est masquée). */
  interiorTokens?: string[];
  /** "ours" : vernis maillé DriftLab (couleur d'origine conservée) ; "model" : matériaux du modèle inchangés. */
  paint?: 'ours' | 'model';
  paintColor?: string;
  /** Si "model", l'habitacle procédural statique (planche, sièges…) est masqué. Volant, pédales, levier et combiné restent animés. */
  interior?: 'model' | 'procedural';
  /** Pédales, levier et combiné d'instruments animés du jeu : masqués si le modèle a son habitacle, sauf demande explicite. */
  keepControls?: boolean;
  /** Affiche le combiné d'instruments vivant du jeu à cet endroit (repère châssis, m), tourné de yawDeg autour de la verticale. */
  cluster?: { position: [number, number, number]; yawDeg?: number; pitchDeg?: number; width?: number; height?: number };
  /** Position des yeux du conducteur dans le repère châssis (sinon objet "driver_eye" du modèle, sinon défaut). */
  eye?: [number, number, number];
  credit?: { title?: string; author?: string; source?: string; license?: string };
}

export interface FitTarget {
  wheelbase: number;
  frontX: number;
  rearX: number;
  wheelCenterY: number;
  trackHalf: number;
  wheelRadius: number;
  length: number;
}

export interface ModelResult {
  root: THREE.Group;
  manifest: CarModelManifest;
  warnings: string[];
  eye: THREE.Vector3 | null;
  materials: THREE.Material[];
  /** Maillages extérieurs (masqués quand on enlève la carrosserie). */
  exterior: THREE.Object3D[];
  hasInterior: boolean;
  fit: { scale: number; lateralScale: number; wheelbaseModel: number | null; trackModel: number | null; wheelRadiusModel: number | null };
  /** Volant du modèle (nœud, centre et axe de rotation dans le repère châssis, orienté vers le conducteur) s'il existe. */
  steering: { node: THREE.Object3D; center: THREE.Vector3; axis: THREE.Vector3 } | null;
  /** Nœud recalé : modifiable à chaud depuis la console (voir exportAdjustments). */
  pivot: THREE.Group;
  base: { position: THREE.Vector3; scale: THREE.Vector3 };
}

/** Réglages à reporter dans manifest.json après un ajustement à la main de `pivot` dans la console du navigateur. */
export function exportAdjustments(r: ModelResult): { offset: number[]; scaleMul: number } {
  const d = r.pivot.position.clone().sub(r.base.position);
  return { offset: [d.x, d.y, d.z].map((v) => Math.round(v * 1000) / 1000), scaleMul: Math.round((r.pivot.scale.x / r.base.scale.x) * 10000) / 10000 };
}

export const DEFAULT_WHEEL_TOKENS = ['wheel', 'tire', 'tyre', 'rim', 'caliper', 'rotor', 'disc', 'disk', 'hubcap', 'lugnut', 'roue', 'pneu', 'jante', 'felge', 'reifen'];
const DEFAULT_PAINT = ['paint', 'body', 'bodywork', 'exterior', 'carrosserie', 'lak'];
const DEFAULT_GLASS = ['glass', 'window', 'windshield', 'windscreen', 'vitre', 'verre'];
const DEFAULT_INTERIOR = ['interior', 'seat', 'dash', 'cockpit', 'steering', 'pedal', 'console', 'cabin', 'headliner', 'carpet', 'habitacle', 'siege'];

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Découpe un nom en mots (séparateurs et casse mixte) : "FrontLeft_Wheel.001" → front, left, wheel, 001. */
export function wordsOf(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

const DEFAULT_EXCLUDE = ['steer', 'volant', 'arch', 'well', 'liner', 'house', 'shroud', 'fender'];

/**
 * Vrai si un mot du nom correspond à l'un des fragments. Fragments courts (≤ 4 lettres) : le mot doit commencer par le
 * fragment ("rim" ne reconnaît pas "trim") ; fragments longs : le mot peut le contenir ("frontwheel").
 * Les noms de volant, de passage de roue ou de doublure sont exclus par défaut ("steeringwheel", "wheelarch").
 */
export function nameMatches(name: string, tokens: string[], exclude: string[] = DEFAULT_EXCLUDE): boolean {
  const words = wordsOf(name);
  if (!words.length) return false;
  if (exclude.some((e) => words.some((w) => w.includes(e)))) return false;
  return tokens.some((t) => {
    const k = norm(t);
    return words.some((w) => (k.length <= 4 ? w.startsWith(k) : w.includes(k)));
  });
}

/** Nom complet = nom de l'objet et de ses ancêtres (les exports Sketchfab nomment les maillages "Object_12", le sens est dans le parent). */
export function pathName(o: THREE.Object3D): string {
  const parts: string[] = [];
  for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p.name) parts.push(p.name);
  return parts.join('/');
}

export function axisVector(a: Axis): THREE.Vector3 {
  const v = new THREE.Vector3();
  v[a[1] as 'x' | 'y' | 'z'] = a[0] === '-' ? -1 : 1;
  return v;
}

/** Matrice modèle → repère châssis (X avant, Y haut, Z droite), unités et lacet inclus. */
export function orientationMatrix(forward: Axis, up: Axis, units = 1, yawDeg = 0): THREE.Matrix4 {
  const f = axisVector(forward);
  const u = axisVector(up);
  if (Math.abs(f.dot(u)) > 1e-6) throw new Error(`axes avant (${forward}) et haut (${up}) non orthogonaux`);
  const r = new THREE.Vector3().crossVectors(f, u); // Z châssis = X × Y
  // colonnes de M = vecteurs modèle des axes châssis ; châssis = Mᵀ · modèle
  const m = new THREE.Matrix4().makeBasis(f, u, r).transpose();
  const yaw = new THREE.Matrix4().makeRotationY((yawDeg * Math.PI) / 180);
  return yaw.multiply(m).multiply(new THREE.Matrix4().makeScale(units, units, units));
}

export interface WheelFit {
  centers: { FL: THREE.Vector3; FR: THREE.Vector3; RL: THREE.Vector3; RR: THREE.Vector3 };
  radius: number;
  assemblies: number;
}

/**
 * Retrouve les 4 roues du modèle (repère châssis, mètres) à partir des noms. Un nœud qui regroupe les 4 roues (plus large qu'une
 * voie) est éclaté en enfants. Les pièces d'une même roue (pneu, jante…) sont réunies par quadrant.
 */
export function detectWheels(root: THREE.Object3D, tokens: string[]): WheelFit | null {
  root.updateMatrixWorld(true);
  const found: THREE.Object3D[] = [];
  const visit = (o: THREE.Object3D, ancestorMatched: boolean): void => {
    const own = nameMatches(o.name, tokens);
    if (own && !ancestorMatched) found.push(o);
    o.children.forEach((c) => visit(c, ancestorMatched || own));
  };
  visit(root, false);
  const boxes: THREE.Box3[] = [];
  const expand = (o: THREE.Object3D, depth = 0): void => {
    const b = new THREE.Box3().setFromObject(o);
    if (b.isEmpty()) return;
    const s = b.getSize(new THREE.Vector3());
    if (s.z > 1.0 && o.children.length > 0 && depth < 4) o.children.forEach((c) => expand(c, depth + 1));
    else boxes.push(b);
  };
  found.forEach((o) => expand(o));
  const wheelLike = boxes.filter((b) => {
    const s = b.getSize(new THREE.Vector3());
    return Math.max(s.x, s.y) > 0.45 && Math.max(s.x, s.y) < 1.0 && s.z < 0.5;
  });
  if (wheelLike.length < 4) return null;
  const mean = new THREE.Vector3();
  wheelLike.forEach((b) => mean.add(b.getCenter(new THREE.Vector3())));
  mean.divideScalar(wheelLike.length);
  const quad: Record<'FL' | 'FR' | 'RL' | 'RR', THREE.Box3 | null> = { FL: null, FR: null, RL: null, RR: null };
  for (const b of wheelLike) {
    const c = b.getCenter(new THREE.Vector3());
    const key = `${c.x >= mean.x ? 'F' : 'R'}${c.z < mean.z ? 'L' : 'R'}` as 'FL' | 'FR' | 'RL' | 'RR';
    quad[key] = quad[key] ? quad[key]!.union(b) : b.clone();
  }
  if (!quad.FL || !quad.FR || !quad.RL || !quad.RR) return null;
  const centers = {
    FL: quad.FL.getCenter(new THREE.Vector3()),
    FR: quad.FR.getCenter(new THREE.Vector3()),
    RL: quad.RL.getCenter(new THREE.Vector3()),
    RR: quad.RR.getCenter(new THREE.Vector3()),
  };
  const radius = (Object.values(quad) as THREE.Box3[]).reduce((r, b) => {
    const s = b.getSize(new THREE.Vector3());
    return r + Math.max(s.x, s.y) / 2;
  }, 0) / 4;
  return { centers, radius, assemblies: wheelLike.length };
}

/** Plus petit vecteur propre d'une matrice symétrique 3×3 (rotations de Jacobi) : la normale d'un disque ou d'un volant. */
export function smallestEigenvector(c: number[][]): THREE.Vector3 {
  const a = c.map((r) => r.slice());
  const v = [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ];
  for (let sweep = 0; sweep < 24; sweep++) {
    for (const [p, q] of [
      [0, 1],
      [0, 2],
      [1, 2],
    ] as const) {
      if (Math.abs(a[p][q]) < 1e-14) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const co = 1 / Math.sqrt(t * t + 1);
      const si = t * co;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p];
        const akq = a[k][q];
        a[k][p] = co * akp - si * akq;
        a[k][q] = si * akp + co * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k];
        const aqk = a[q][k];
        a[p][k] = co * apk - si * aqk;
        a[q][k] = si * apk + co * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p];
        const vkq = v[k][q];
        v[k][p] = co * vkp - si * vkq;
        v[k][q] = si * vkp + co * vkq;
      }
    }
  }
  let m = 0;
  for (let i = 1; i < 3; i++) if (a[i][i] < a[m][m]) m = i;
  return new THREE.Vector3(v[0][m], v[1][m], v[2][m]).normalize();
}

/** Trouve le volant du modèle ("Steering_Wheel"…) : centre des sommets et normale (axe de rotation), orientée vers le conducteur. */
export function findSteeringWheel(root: THREE.Object3D): ModelResult['steering'] {
  let node: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!node && o !== root && /steer.*wheel|^steering|volant/i.test(o.name.replace(/[^A-Za-z]/g, ''))) node = o;
  });
  if (!node) return null;
  const n = node as THREE.Object3D;
  n.updateWorldMatrix(true, true);
  const pts: THREE.Vector3[] = [];
  n.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const pos = m.geometry.getAttribute('position');
    const step = Math.max(1, Math.floor(pos.count / 4000));
    for (let i = 0; i < pos.count; i += step) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld));
  });
  if (pts.length < 8) return null;
  const mean = pts.reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(pts.length);
  const c = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (const p of pts) {
    const d = [p.x - mean.x, p.y - mean.y, p.z - mean.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i][j] += d[i] * d[j];
  }
  const axis = smallestEigenvector(c);
  if (axis.x > 0) axis.negate(); // vers l'arrière de la voiture = vers le conducteur
  return { node: n, center: mean, axis };
}

/** Prépare un modèle chargé : orientation, ajustement sur les roues, masquage des roues du modèle, matériaux. */
export function prepareModel(scene: THREE.Object3D, manifest: CarModelManifest, target: FitTarget, mats: Materials | null): ModelResult {
  const warnings: string[] = [];
  const forward = manifest.forward ?? '+z';
  const up = manifest.up ?? '+y';
  scene.applyMatrix4(orientationMatrix(forward, up, manifest.units ?? 1, manifest.yawDeg ?? 0));
  const pivot = new THREE.Group();
  pivot.name = 'carModelPivot';
  pivot.add(scene);
  pivot.updateMatrixWorld(true);

  const wheelTokens = manifest.wheelTokens ?? DEFAULT_WHEEL_TOKENS;
  const wheels = detectWheels(scene, wheelTokens);
  let scale = 1;
  const fit: ModelResult['fit'] = { scale: 1, lateralScale: 1, wheelbaseModel: null, trackModel: null, wheelRadiusModel: null };
  let lateral = 1;
  if (manifest.fit !== 'length' && wheels) {
    const { FL, FR, RL, RR } = wheels.centers;
    const xf = (FL.x + FR.x) / 2;
    const xr = (RL.x + RR.x) / 2;
    const wb = xf - xr;
    const track = ((FR.z - FL.z) + (RR.z - RL.z)) / 2;
    scale = target.wheelbase / wb;
    fit.wheelbaseModel = wb;
    fit.trackModel = track;
    fit.wheelRadiusModel = wheels.radius;
    scale *= manifest.scaleMul ?? 1;
    if (manifest.trackFit === 'squash') lateral = (2 * target.trackHalf) / (scale * track);
    pivot.scale.set(scale, scale, scale * lateral);
    const zc = (FL.z + FR.z + RL.z + RR.z) / 4;
    const yc = (FL.y + FR.y + RL.y + RR.y) / 4;
    pivot.position.set(target.frontX - scale * xf, target.wheelCenterY - scale * yc, -scale * lateral * zc);
    if (scale < 0.85 || scale > 1.18) warnings.push(`échelle ${scale.toFixed(2)} : empattement du modèle (${wb.toFixed(2)} m) éloigné de ${target.wheelbase.toFixed(2)} m, la voiture sera déformée en apparence`);
    const trackErr = Math.abs(scale * lateral * track - 2 * target.trackHalf);
    if (trackErr > 0.1) warnings.push(`voie du modèle ${(scale * track).toFixed(2)} m contre ${(2 * target.trackHalf).toFixed(2)} m physiques : les roues déborderont ou seront trop rentrées (${(trackErr * 100).toFixed(0)} cm) ; essayer "trackFit": "squash"`);
    if (lateral < 0.88 || lateral > 1.12) warnings.push(`écrasement latéral ${(lateral * 100).toFixed(0)} % : déformation visible de la caisse`);
    const rErr = Math.abs((scale * wheels.radius) / target.wheelRadius - 1);
    if (rErr > 0.08) warnings.push(`rayon de roue du modèle ${(scale * wheels.radius).toFixed(3)} m contre ${target.wheelRadius.toFixed(3)} m physiques (${(rErr * 100).toFixed(0)} %) : jeu des passages de roue modifié`);
  } else {
    if (manifest.fit !== 'length') warnings.push('roues du modèle introuvables (noms) : ajustement sur la longueur hors tout, à régler avec offset/scaleMul');
    const box = new THREE.Box3().setFromObject(scene);
    const len = box.max.x - box.min.x;
    scale = (manifest.fitLength ?? target.length) / len;
    scale *= manifest.scaleMul ?? 1;
    pivot.scale.setScalar(scale);
    const front = target.frontX + 0.78; // pare-chocs avant ≈ 0,78 m devant l'essieu avant
    pivot.position.set(front - scale * box.max.x, target.wheelCenterY - target.wheelRadius - scale * box.min.y, -scale * ((box.min.z + box.max.z) / 2));
    fit.wheelbaseModel = null;
  }
  fit.scale = scale;
  fit.lateralScale = lateral;
  if (manifest.offset) pivot.position.add(new THREE.Vector3(...manifest.offset));
  pivot.updateMatrixWorld(true);

  // masquage des roues du modèle et des éléments listés (les roues physiques les remplacent)
  const hide = [...wheelTokens, ...(manifest.hideTokens ?? [])];
  const stack: THREE.Object3D[] = [scene];
  while (stack.length) {
    const o = stack.pop()!;
    if (o !== scene && nameMatches(o.name, hide)) {
      o.visible = false;
      continue;
    }
    stack.push(...o.children);
  }

  // matériaux et ombres
  const paintTokens = manifest.paintTokens ?? DEFAULT_PAINT;
  const glassTokens = manifest.glassTokens ?? DEFAULT_GLASS;
  const interiorTokens = manifest.interiorTokens ?? DEFAULT_INTERIOR;
  const replaced = new Map<THREE.Material, THREE.Material>();
  const all = new Set<THREE.Material>();
  const exterior: THREE.Object3D[] = [];
  let hasInterior = false;
  const hideMats = new Set((manifest.hideMaterials ?? []).map((n) => n.toLowerCase()));
  const overrides = new Map(Object.entries(manifest.materialOverrides ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const swap = (m: THREE.Material): THREE.Material => {
    if (replaced.has(m)) return replaced.get(m)!;
    let out = m;
    const std = m as THREE.MeshStandardMaterial;
    const ov = overrides.get(m.name.toLowerCase());
    if (mats && ov) out = ov === 'paint' ? mats.paint.clone() : ov === 'carbon' ? mats.carbon : ov === 'chrome' ? mats.chrome : mats.trim;
    else if (mats && nameMatches(m.name, glassTokens, [])) out = mats.glass;
    else if (mats && manifest.paint !== 'model' && nameMatches(m.name, paintTokens, []) && !std.map) {
      const p = mats.paint.clone();
      if (manifest.paintColor) p.color.set(manifest.paintColor);
      else if (std.color) p.color.copy(std.color);
      p.name = `${m.name}-paint`;
      out = p;
    } else if (std.envMapIntensity !== undefined) std.envMapIntensity = 1.0;
    replaced.set(m, out);
    return out;
  };
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mm = mesh.material;
    if ((Array.isArray(mm) ? mm : [mm]).every((x) => hideMats.has(x.name.toLowerCase()))) {
      mesh.visible = false; // pièce mécanique du modèle remplacée par la mécanique simulée
      return;
    }
    mesh.material = Array.isArray(mm) ? mm.map(swap) : swap(mm);
    (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => all.add(m));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const names = pathName(mesh);
    const matNames = (Array.isArray(mm) ? mm : [mm]).map((m) => m.name).join('/');
    if (nameMatches(names, interiorTokens, []) || nameMatches(matNames, interiorTokens, [])) hasInterior = true;
    else exterior.push(mesh);
  });
  if (manifest.interior === 'procedural') hasInterior = false;
  else if (manifest.interior === 'model') hasInterior = true;

  // œil du conducteur
  let eye: THREE.Vector3 | null = manifest.eye ? new THREE.Vector3(...manifest.eye) : null;
  if (!eye) {
    scene.traverse((o) => {
      if (!eye && /^(driver[_ ]?eye|cockpit[_ ]?cam|eye[_ ]?point)/i.test(o.name)) eye = o.getWorldPosition(new THREE.Vector3());
    });
  }

  const root = new THREE.Group();
  root.name = 'carModel';
  root.add(pivot);
  return { root, manifest, warnings, eye, materials: [...all], exterior, hasInterior, fit, steering: findSteeringWheel(scene), pivot, base: { position: pivot.position.clone(), scale: pivot.scale.clone() } };
}

function withSlash(base: string): string {
  return base.endsWith('/') ? base : `${base}/`;
}

/** Charge le manifeste puis le GLB. Retourne null si aucun modèle n'est déposé (la carrosserie procédurale reste alors en place). */
export async function loadCarModel(baseUrl: string, target: FitTarget, mats: Materials): Promise<ModelResult | null> {
  const dir = withSlash(baseUrl);
  let manifest: CarModelManifest;
  try {
    const res = await fetch(`${dir}manifest.json`, { cache: 'no-cache' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
    manifest = (await res.json()) as CarModelManifest;
  } catch {
    return null;
  }
  const loader = new GLTFLoader();
  const draco = new DRACOLoader();
  draco.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
  loader.setDRACOLoader(draco);
  loader.setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync(`${dir}${manifest.file}`);
  draco.dispose();
  const result = prepareModel(gltf.scene, manifest, target, mats);
  for (const w of result.warnings) console.warn('[modèle 3D]', w);
  console.info('[modèle 3D] chargé', manifest.credit?.title ?? manifest.file, `échelle ${result.fit.scale.toFixed(3)}`);
  return result;
}
