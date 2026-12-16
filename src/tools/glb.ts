/**
 * Lecture et contrôle d'un fichier GLB sans dépendance (utilisable en Node) : structure, triangles, dimensions, textures,
 * roues, extensions, licence. Sert à valider un modèle de voiture avant de le déposer dans le dépôt (voir docs/MODELS.md).
 */
export interface GlbReport {
  sizeMB: number;
  generator: string;
  copyright: string;
  license: string;
  extensionsUsed: string[];
  extensionsRequired: string[];
  triangles: number;
  meshCount: number;
  nodeCount: number;
  materials: { name: string; alphaMode: string; hasBaseTexture: boolean }[];
  images: { name: string; mime: string; width: number; height: number }[];
  /** Boîte englobante dans le repère du fichier, en unités du fichier. */
  bbox: { min: number[]; max: number[]; size: number[] };
  guess: { forwardAxis: 'x' | 'z'; units: number; lengthM: number; widthM: number; heightM: number };
  wheels: { found: boolean; count: number; wheelbaseM?: number; trackM?: number; radiusM?: number; names: string[] };
  errors: string[];
  warnings: string[];
  ok: boolean;
}

type Mat4 = number[];
const ident = (): Mat4 => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a: Mat4, b: Mat4): Mat4 {
  const o = new Array<number>(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function fromTRS(t = [0, 0, 0], q = [0, 0, 0, 1], s = [1, 1, 1]): Mat4 {
  const [x, y, z, w] = q;
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  return [
    (1 - 2 * (yy + zz)) * s[0], 2 * (xy + wz) * s[0], 2 * (xz - wy) * s[0], 0,
    2 * (xy - wz) * s[1], (1 - 2 * (xx + zz)) * s[1], 2 * (yz + wx) * s[1], 0,
    2 * (xz + wy) * s[2], 2 * (yz - wx) * s[2], (1 - 2 * (xx + yy)) * s[2], 0,
    t[0], t[1], t[2], 1,
  ];
}
const apply = (m: Mat4, p: number[]): number[] => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];

interface Gltf {
  asset?: { generator?: string; copyright?: string; extras?: Record<string, unknown> };
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: { name?: string; mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes?: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; mode?: number; material?: number }[] }[];
  accessors?: { count: number; min?: number[]; max?: number[] }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number }[];
  materials?: { name?: string; alphaMode?: string; pbrMetallicRoughness?: { baseColorTexture?: unknown } }[];
  textures?: { source?: number }[];
  images?: { name?: string; mimeType?: string; bufferView?: number; uri?: string }[];
  extras?: Record<string, unknown>;
}

export function parseGlb(buf: Uint8Array): { json: Gltf; bin: Uint8Array | null } {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (buf.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('pas un fichier GLB (en-tête "glTF" absent) — exportez en .glb binaire');
  if (dv.getUint32(4, true) !== 2) throw new Error('GLB version 2 attendue');
  let off = 12;
  let json: Gltf | null = null;
  let bin: Uint8Array | null = null;
  while (off + 8 <= buf.byteLength) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(data)) as Gltf;
    else if (type === 0x004e4942) bin = data;
    off += 8 + len;
  }
  if (!json) throw new Error('GLB sans bloc JSON');
  return { json, bin };
}

function imageSize(bytes: Uint8Array): { w: number; h: number; mime: string } | null {
  if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { w: dv.getUint32(16), h: dv.getUint32(20), mime: 'image/png' };
  }
  if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) { i++; continue; }
      const m = bytes[i + 1];
      const len = (bytes[i + 2] << 8) | bytes[i + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (bytes[i + 5] << 8) | bytes[i + 6], w: (bytes[i + 7] << 8) | bytes[i + 8], mime: 'image/jpeg' };
      i += 2 + len;
    }
  }
  if (bytes.length > 30 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') {
    if (String.fromCharCode(...bytes.subarray(12, 16)) === 'VP8X') return { w: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)), h: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16)), mime: 'image/webp' };
    return { w: 0, h: 0, mime: 'image/webp' };
  }
  return null;
}

const wordsOf = (n: string): string[] => n.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const WHEEL_WORDS = ['wheel', 'tire', 'tyre', 'rim', 'roue', 'pneu', 'jante', 'felge', 'reifen'];
const EXCL = ['steer', 'volant', 'arch', 'well', 'liner', 'house', 'shroud', 'fender'];
const isWheelName = (n: string): boolean => {
  const w = wordsOf(n);
  if (EXCL.some((e) => w.some((x) => x.includes(e)))) return false;
  return WHEEL_WORDS.some((t) => w.some((x) => (t.length <= 4 ? x.startsWith(t) : x.includes(t))));
};

export function inspectGlb(buf: Uint8Array, opts: { units?: number } = {}): GlbReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { json, bin } = parseGlb(buf);
  const nodes = json.nodes ?? [];
  const meshes = json.meshes ?? [];
  const acc = json.accessors ?? [];
  const sceneNodes = json.scenes?.[json.scene ?? 0]?.nodes ?? nodes.map((_, i) => i).filter((i) => !nodes.some((n) => n.children?.includes(i)));

  let tris = 0;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const wheelBoxes: { name: string; min: number[]; max: number[] }[] = [];
  const meshBox = (mi: number, m: Mat4): { min: number[]; max: number[] } | null => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const prim of meshes[mi].primitives) {
      const a = acc[prim.attributes.POSITION];
      if (!a?.min || !a.max) continue;
      for (let i = 0; i < 8; i++) {
        const p = apply(m, [i & 1 ? a.max[0] : a.min[0], i & 2 ? a.max[1] : a.min[1], i & 4 ? a.max[2] : a.min[2]]);
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
      }
    }
    return Number.isFinite(lo[0]) ? { min: lo, max: hi } : null;
  };
  const walk = (ni: number, parent: Mat4, wheelAncestor: string | null, depth = 0): void => {
    const n = nodes[ni];
    if (!n || depth > 64) return;
    const local = n.matrix ? n.matrix : fromTRS(n.translation, n.rotation, n.scale);
    const world = mul(parent, local);
    const wheelName = wheelAncestor ?? (n.name && isWheelName(n.name) ? n.name : null);
    if (n.mesh !== undefined && meshes[n.mesh]) {
      for (const prim of meshes[n.mesh].primitives) {
        if ((prim.mode ?? 4) !== 4) continue;
        tris += prim.indices !== undefined ? acc[prim.indices].count / 3 : (acc[prim.attributes.POSITION]?.count ?? 0) / 3;
      }
      const b = meshBox(n.mesh, world);
      if (b) {
        for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], b.min[k]); max[k] = Math.max(max[k], b.max[k]); }
        const wn = wheelName ?? (meshes[n.mesh].name && isWheelName(meshes[n.mesh].name!) ? meshes[n.mesh].name! : null);
        if (wn) wheelBoxes.push({ name: wn, ...b });
      }
    }
    n.children?.forEach((c) => walk(c, world, wheelName, depth + 1));
  };
  sceneNodes.forEach((i) => walk(i, ident(), null));

  // images
  const images: GlbReport['images'] = (json.images ?? []).map((im, i) => {
    let size: ReturnType<typeof imageSize> = null;
    if (im.bufferView !== undefined && bin) {
      const bv = json.bufferViews?.[im.bufferView];
      if (bv) size = imageSize(bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength));
    }
    return { name: im.name ?? `image${i}`, mime: size?.mime ?? im.mimeType ?? 'inconnu', width: size?.w ?? 0, height: size?.h ?? 0 };
  });

  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  // heuristiques : la plus grande dimension horizontale est la longueur ; unités d'après la longueur
  const horiz = [size[0], size[2]];
  const forwardAxis: 'x' | 'z' = horiz[0] > horiz[1] ? 'x' : 'z';
  const length = Math.max(...horiz);
  // 4,5 m s'écrit 4.5 (mètres), 450 (centimètres) ou 4500 (millimètres)
  const units = opts.units ?? (length > 2000 ? 0.001 : length > 20 ? 0.01 : 1);
  const lengthM = length * units;
  const widthM = Math.min(...horiz) * units;
  const heightM = size[1] * units;

  // roues : boîtes de roue par quadrant (repère du fichier ; longueur = axe forwardAxis, largeur = autre axe horizontal)
  const li = forwardAxis === 'x' ? 0 : 2;
  const wi = forwardAxis === 'x' ? 2 : 0;
  const wheelLike = wheelBoxes.filter((b) => {
    const sx = (b.max[li] - b.min[li]) * units;
    const sy = (b.max[1] - b.min[1]) * units;
    const sz = (b.max[wi] - b.min[wi]) * units;
    return Math.max(sx, sy) > 0.45 && Math.max(sx, sy) < 1.0 && sz < 0.5;
  });
  const wheels: GlbReport['wheels'] = { found: false, count: wheelLike.length, names: [...new Set(wheelBoxes.map((b) => b.name))].slice(0, 12) };
  if (wheelLike.length >= 4) {
    const cen = wheelLike.map((b) => ({ l: ((b.min[li] + b.max[li]) / 2) * units, w: ((b.min[wi] + b.max[wi]) / 2) * units, r: Math.max(b.max[li] - b.min[li], b.max[1] - b.min[1]) * units / 2 }));
    const ml = cen.reduce((s, c) => s + c.l, 0) / cen.length;
    const mw = cen.reduce((s, c) => s + c.w, 0) / cen.length;
    const q = new Map<string, { l: number; w: number; r: number; n: number }>();
    for (const c of cen) {
      const k = `${c.l >= ml ? 1 : 0}${c.w >= mw ? 1 : 0}`;
      const e = q.get(k) ?? { l: 0, w: 0, r: 0, n: 0 };
      e.l += c.l; e.w += c.w; e.r = Math.max(e.r, c.r); e.n++;
      q.set(k, e);
    }
    if (q.size === 4) {
      const v = [...q.entries()].map(([k, e]) => ({ k, l: e.l / e.n, w: e.w / e.n, r: e.r }));
      const front = v.filter((x) => x.k[0] === '1');
      const rear = v.filter((x) => x.k[0] === '0');
      const wb = Math.abs(front.reduce((s, x) => s + x.l, 0) / 2 - rear.reduce((s, x) => s + x.l, 0) / 2);
      const track = Math.abs(v.filter((x) => x.k[1] === '1').reduce((s, x) => s + x.w, 0) / 2 - v.filter((x) => x.k[1] === '0').reduce((s, x) => s + x.w, 0) / 2);
      wheels.found = true;
      wheels.wheelbaseM = wb;
      wheels.trackM = track;
      wheels.radiusM = v.reduce((s, x) => s + x.r, 0) / 4;
    }
  }

  // contrôles
  const ext = json.extensionsRequired ?? [];
  if (ext.includes('KHR_texture_basisu')) errors.push('textures KTX2/Basis (KHR_texture_basisu) non gérées : ré-exportez en PNG/JPG/WebP');
  const used = json.extensionsUsed ?? [];
  if (used.includes('KHR_draco_mesh_compression') || used.includes('EXT_meshopt_compression')) warnings.push('maillage compressé (Draco/Meshopt) : géré par le jeu, OK');
  if (used.includes('KHR_materials_pbrSpecularGlossiness')) warnings.push('matériaux spéculaire/glossiness : ancien format, les couleurs peuvent être fausses ; préférez metallic-roughness');
  const sizeMB = buf.byteLength / 1048576;
  if (sizeMB > 40) errors.push(`fichier trop lourd (${sizeMB.toFixed(1)} Mo) : viser ≤ 25 Mo (voir docs/MODELS.md pour la commande d'optimisation)`);
  else if (sizeMB > 25) warnings.push(`fichier lourd (${sizeMB.toFixed(1)} Mo) : le chargement sera lent, optimisation conseillée`);
  if (tris > 400000) errors.push(`${Math.round(tris / 1000)} k triangles : trop (la scène contient déjà ~300 k triangles de mécanique) ; viser 80–250 k`);
  else if (tris > 250000) warnings.push(`${Math.round(tris / 1000)} k triangles : élevé, des ordinateurs modestes ramer`);
  if (tris < 15000) warnings.push(`${Math.round(tris)} triangles seulement : modèle très simple (low-poly), l'arrière risque de rester « bloc »`);
  for (const im of images) if (Math.max(im.width, im.height) > 4096) errors.push(`texture ${im.name} en ${im.width}×${im.height} : max 4096, idéal 2048`);
  else if (Math.max(im.width, im.height) > 2048) warnings.push(`texture ${im.name} en ${im.width}×${im.height} : au-dessus de 2048, mémoire vidéo élevée`);
  if (lengthM < 3.6 || lengthM > 5.4) warnings.push(`longueur ${lengthM.toFixed(2)} m (hypothèse d'unité ×${units}) : hors de 3,6–5,4 m, vérifier l'unité ou la voiture`);
  if (!wheels.found) warnings.push('4 roues séparées non identifiées par leur nom : le jeu ne pourra pas aligner automatiquement le modèle ; nommer les roues (wheel_FL…) ou fournir les positions à la main');
  else {
    if (wheels.wheelbaseM! < 2.35 || wheels.wheelbaseM! > 3.0) warnings.push(`empattement ${wheels.wheelbaseM!.toFixed(2)} m : la physique est réglée pour 2,62 m (idéal 2,45–2,85 m)`);
    if (wheels.trackM! < 1.35 || wheels.trackM! > 1.7) warnings.push(`voie ${wheels.trackM!.toFixed(2)} m : la physique est réglée pour 1,50–1,52 m`);
  }
  const license = String(json.asset?.extras?.license ?? json.extras?.license ?? '');
  const copyright = json.asset?.copyright ?? '';
  if (!license && !copyright) warnings.push('aucune licence dans le fichier : fournir la page source et la licence dans models/credits (voir docs/MODELS.md)');

  return {
    sizeMB,
    generator: json.asset?.generator ?? '',
    copyright,
    license,
    extensionsUsed: used,
    extensionsRequired: ext,
    triangles: Math.round(tris),
    meshCount: meshes.length,
    nodeCount: nodes.length,
    materials: (json.materials ?? []).map((m) => ({ name: m.name ?? '', alphaMode: m.alphaMode ?? 'OPAQUE', hasBaseTexture: !!m.pbrMetallicRoughness?.baseColorTexture })),
    images,
    bbox: { min, max, size },
    guess: { forwardAxis, units, lengthM, widthM, heightM },
    wheels,
    errors,
    warnings,
    ok: errors.length === 0,
  };
}
