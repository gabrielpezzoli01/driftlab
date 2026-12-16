/** Fabrique un GLB de voiture jouet (conventions glTF : +Y haut, +Z avant, mètres) pour tester l'inspecteur et le recalage. */
interface Prim { positions: number[]; indices: number[]; material: number }
interface NodeDef { name: string; mesh?: number; translation?: number[]; scale?: number[]; children?: number[]; rotation?: number[] }

function box(sx: number, sy: number, sz: number): { positions: number[]; indices: number[] } {
  const p: number[] = [];
  for (let i = 0; i < 8; i++) p.push(i & 1 ? sx / 2 : -sx / 2, i & 2 ? sy / 2 : -sy / 2, i & 4 ? sz / 2 : -sz / 2);
  const f = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 2, 6, 4], [1, 5, 7, 3], [0, 4, 5, 1], [2, 3, 7, 6]];
  const idx: number[] = [];
  for (const q of f) idx.push(q[0], q[1], q[2], q[0], q[2], q[3]);
  return { positions: p, indices: idx };
}

/** Prisme à `n` côtés dont l'axe est X (roue). */
function wheelPrism(radius: number, width: number, n = 16): { positions: number[]; indices: number[] } {
  const p: number[] = [];
  const idx: number[] = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2;
    p.push(-width / 2, Math.cos(a) * radius, Math.sin(a) * radius, width / 2, Math.cos(a) * radius, Math.sin(a) * radius);
  }
  for (let k = 0; k < n; k++) {
    const a = 2 * k;
    const b = 2 * ((k + 1) % n);
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  return { positions: p, indices: idx };
}

export interface ToyOptions {
  wheelbase?: number;
  track?: number;
  radius?: number;
  scale?: number; // facteur d'unité appliqué au nœud racine (100 = centimètres)
  noWheelNames?: boolean;
  license?: string;
}

export function buildToyCarGlb(o: ToyOptions = {}): Uint8Array {
  const wb = o.wheelbase ?? 2.7;
  const track = o.track ?? 1.55;
  const r = o.radius ?? 0.33;
  const prims: Prim[] = [];
  const meshes: { name: string; prims: number[] }[] = [];
  const add = (name: string, g: { positions: number[]; indices: number[] }, material: number): number => {
    prims.push({ ...g, material });
    meshes.push({ name, prims: [prims.length - 1] });
    return meshes.length - 1;
  };
  const nodes: NodeDef[] = [];
  const addNode = (n: NodeDef): number => (nodes.push(n), nodes.length - 1);
  const children: number[] = [];
  const cz = 0.05; // le centre de l'empattement n'est pas à l'origine
  const wn = (n: string): string => (o.noWheelNames ? `Obj_${n.length}` : n);
  children.push(addNode({ name: 'Body', mesh: add('Body', box(1.8, 0.7, 4.5), 0), translation: [0, 0.65, 0] }));
  children.push(addNode({ name: 'Windows', mesh: add('Windows', box(1.5, 0.45, 2.0), 1), translation: [0, 1.1, -0.2] }));
  children.push(addNode({ name: 'Seats', mesh: add('Seats', box(0.5, 0.5, 0.5), 2), translation: [0.4, 0.8, -0.3] }));
  children.push(addNode({ name: 'SteeringWheel', mesh: add('SteeringWheel', wheelPrism(0.18, 0.04), 2), translation: [0.4, 0.95, 0.3] }));
  children.push(addNode({ name: 'Trim', mesh: add('Trim', box(1.0, 0.05, 0.2), 0), translation: [0, 0.4, 2.3] }));
  children.push(addNode({ name: 'Brake_Light', mesh: add('Brake_Light', box(0.4, 0.1, 0.05), 3), translation: [0, 0.9, -2.25] }));
  children.push(addNode({ name: 'WheelArch_FL', mesh: add('WheelArch_FL', box(0.1, 0.5, 0.8), 0), translation: [0.9, 0.7, cz + wb / 2] }));
  const names = ['FL', 'FR', 'RL', 'RR'];
  for (const n of names) {
    const front = n[0] === 'F';
    const left = n[1] === 'L';
    const g = wheelPrism(r, 0.25);
    const idx = add(wn(`wheel_${n}`), g, 4);
    children.push(addNode({ name: wn(`Wheel_${n}`), mesh: idx, translation: [left ? track / 2 : -track / 2, r, cz + (front ? wb / 2 : -wb / 2)] }));
  }
  const rootChildren = children;
  const root = addNode({ name: 'Root', children: rootChildren, scale: o.scale ? [o.scale, o.scale, o.scale] : undefined });

  // binaire
  const bin: number[] = [];
  const views: { byteOffset: number; byteLength: number }[] = [];
  const accessors: unknown[] = [];
  const primDefs: unknown[] = [];
  const pad = (): void => { while (bin.length % 4) bin.push(0); };
  const f32 = (a: number[]): void => { const b = new Float32Array(a); bin.push(...new Uint8Array(b.buffer)); };
  const u16 = (a: number[]): void => { const b = new Uint16Array(a); bin.push(...new Uint8Array(b.buffer)); };
  prims.forEach((p, i) => {
    pad();
    const posOff = bin.length;
    f32(p.positions);
    views.push({ byteOffset: posOff, byteLength: p.positions.length * 4 });
    pad();
    const idxOff = bin.length;
    u16(p.indices);
    views.push({ byteOffset: idxOff, byteLength: p.indices.length * 2 });
    const mn = [Infinity, Infinity, Infinity];
    const mx = [-Infinity, -Infinity, -Infinity];
    for (let k = 0; k < p.positions.length; k += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], p.positions[k + c]); mx[c] = Math.max(mx[c], p.positions[k + c]); }
    accessors.push({ bufferView: views.length - 2, componentType: 5126, count: p.positions.length / 3, type: 'VEC3', min: mn, max: mx });
    accessors.push({ bufferView: views.length - 1, componentType: 5123, count: p.indices.length, type: 'SCALAR' });
    primDefs.push({ attributes: { POSITION: i * 2 }, indices: i * 2 + 1, material: p.material });
  });
  pad();
  const gltf = {
    asset: { version: '2.0', generator: 'toy-car', extras: o.license ? { license: o.license } : undefined },
    scene: 0,
    scenes: [{ nodes: [root] }],
    nodes: nodes.map((n) => ({ name: n.name, mesh: n.mesh, translation: n.translation, scale: n.scale, children: n.children })),
    meshes: meshes.map((m) => ({ name: m.name, primitives: m.prims.map((i) => primDefs[i]) })),
    materials: [
      { name: 'CarPaint', pbrMetallicRoughness: { baseColorFactor: [0.6, 0.1, 0.1, 1], metallicFactor: 0.5, roughnessFactor: 0.4 } },
      { name: 'Glass', alphaMode: 'BLEND', pbrMetallicRoughness: { baseColorFactor: [0.1, 0.1, 0.1, 0.3] } },
      { name: 'Interior_Fabric', pbrMetallicRoughness: { baseColorFactor: [0.1, 0.1, 0.1, 1] } },
      { name: 'Lamp', pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } },
      { name: 'Rubber', pbrMetallicRoughness: { baseColorFactor: [0.05, 0.05, 0.05, 1] } },
    ],
    accessors,
    bufferViews: views.map((v) => ({ buffer: 0, ...v })),
    buffers: [{ byteLength: bin.length }],
  };
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (json.length % 4)) % 4;
  const jsonLen = json.length + jsonPad;
  const total = 12 + 8 + jsonLen + 8 + bin.length;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(json, 20);
  out.fill(0x20, 20 + json.length, 20 + jsonLen);
  const b = 20 + jsonLen;
  dv.setUint32(b, bin.length, true);
  dv.setUint32(b + 4, 0x004e4942, true);
  out.set(bin, b + 8);
  return out;
}
