import * as THREE from 'three';

/** Bruit de valeurs périodique (raccord invisible), amplitude 0..1. */
function hash(ix: number, iy: number, seed: number): number {
  let h = (ix * 374761393 + iy * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

function tileNoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const w = (v: number): number => ((v % period) + period) % period;
  const a = hash(w(xi), w(yi), seed);
  const b = hash(w(xi + 1), w(yi), seed);
  const c = hash(w(xi), w(yi + 1), seed);
  const d = hash(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

export function fbm(u: number, v: number, base: number, oct: number, seed = 1): number {
  let s = 0;
  let amp = 0.5;
  let f = base;
  let norm = 0;
  for (let o = 0; o < oct; o++) {
    s += amp * tileNoise(u * f, v * f, f, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    f *= 2;
  }
  return s / norm;
}

export interface PBR {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  orm: THREE.CanvasTexture;
}

type PixelFn = (u: number, v: number, out: Float32Array) => void; // out: r,g,b (0..1), rough, metal, height

function canvasOf(size: number, h = size): { c: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = h;
  return { c, ctx: c.getContext('2d', { willReadFrequently: true })! };
}

function tex(c: HTMLCanvasElement, srgb: boolean, repeat = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

/** Normal map par différences finies d'une carte de hauteur (périodique si `wrapEdges`). */
export function heightToNormal(h: Float32Array, w: number, ht: number, strength: number): ImageData {
  const out = new ImageData(w, ht);
  for (let y = 0; y < ht; y++)
    for (let x = 0; x < w; x++) {
      const xl = h[y * w + ((x - 1 + w) % w)];
      const xr = h[y * w + ((x + 1) % w)];
      const yu = h[((y - 1 + ht) % ht) * w + x];
      const yd = h[((y + 1) % ht) * w + x];
      const dx = (xl - xr) * strength;
      const dy = (yd - yu) * strength;
      const l = Math.hypot(dx, dy, 1);
      const i = (y * w + x) * 4;
      out.data[i] = ((dx / l) * 0.5 + 0.5) * 255;
      out.data[i + 1] = ((dy / l) * 0.5 + 0.5) * 255;
      out.data[i + 2] = ((1 / l) * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  return out;
}

export function makePBR(size: number, fn: PixelFn, normalStrength = 2): PBR {
  const alb = canvasOf(size);
  const orm = canvasOf(size);
  const nor = canvasOf(size);
  const a = alb.ctx.createImageData(size, size);
  const o = orm.ctx.createImageData(size, size);
  const h = new Float32Array(size * size);
  const px = new Float32Array(6);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      fn(x / size, y / size, px);
      const i = (y * size + x) * 4;
      a.data[i] = px[0] * 255;
      a.data[i + 1] = px[1] * 255;
      a.data[i + 2] = px[2] * 255;
      a.data[i + 3] = 255;
      o.data[i] = 255; // occlusion
      o.data[i + 1] = px[3] * 255; // roughness (canal G)
      o.data[i + 2] = px[4] * 255; // metalness (canal B)
      o.data[i + 3] = 255;
      h[y * size + x] = px[5];
    }
  alb.ctx.putImageData(a, 0, 0);
  orm.ctx.putImageData(o, 0, 0);
  nor.ctx.putImageData(heightToNormal(h, size, size, normalStrength), 0, 0);
  return { map: tex(alb.c, true), normalMap: tex(nor.c, false), orm: tex(orm.c, false) };
}

export function groundTexture(): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  // 10 m × 10 m : béton gris clair, joints tous les mètres (fins), tous les 10 m (marqués)
  const S = 2048;
  const { c, ctx } = canvasOf(S);
  const img = ctx.createImageData(S, S);
  const hmap = new Float32Array(S * S);
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const v = y / S;
      const n = fbm(u, v, 8, 4, 3) * 0.6 + fbm(u, v, 64, 3, 9) * 0.4;
      const g = 0.6 + (n - 0.5) * 0.16;
      const i = (y * S + x) * 4;
      img.data[i] = g * 255;
      img.data[i + 1] = g * 255;
      img.data[i + 2] = (g * 1.02) * 255;
      img.data[i + 3] = 255;
      hmap[y * S + x] = n * 0.6;
    }
  ctx.putImageData(img, 0, 0);
  const px = S / 10;
  ctx.strokeStyle = 'rgba(70,74,80,0.55)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let k = 0; k < 10; k++) {
    ctx.moveTo(k * px, 0);
    ctx.lineTo(k * px, S);
    ctx.moveTo(0, k * px);
    ctx.lineTo(S, k * px);
  }
  ctx.stroke();
  ctx.strokeStyle = 'rgba(45,48,54,0.85)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(S, 0);
  ctx.moveTo(0, 0);
  ctx.lineTo(0, S);
  ctx.stroke();
  // joints en creux dans la carte de hauteur
  for (let y = 0; y < S; y++)
    for (let x = 0; x < S; x++) {
      const dx = Math.min(x % px, px - (x % px));
      const dy = Math.min(y % px, px - (y % px));
      const d = Math.min(dx, dy);
      if (d < 3) hmap[y * S + x] -= 0.5 * (1 - d / 3);
    }
  const nor = canvasOf(S);
  nor.ctx.putImageData(heightToNormal(hmap, S, S, 3), 0, 0);
  const map = tex(c, true);
  const normalMap = tex(nor.c, false);
  for (const t of [map, normalMap]) {
    t.anisotropy = 16;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
  }
  return { map, normalMap };
}

/** Flanc de pneu : inscriptions en relief (hauteur -> normal map) sur la face extérieure (v > 0,5), caoutchouc granuleux. */
export function tireSidewallTextures(): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture; orm: THREE.CanvasTexture } {
  const W = 2048;
  const H = 1024;
  const text = canvasOf(W, H);
  const t = text.ctx;
  t.fillStyle = '#000';
  t.fillRect(0, 0, W, H);
  t.fillStyle = '#fff';
  t.textBaseline = 'middle';
  const line = (s: string, vNorm: number, px: number, x: number): void => {
    t.font = `bold ${px}px "Arial Narrow", Arial, Helvetica, sans-serif`;
    t.fillText(s, x, (1 - vNorm) * H);
  };
  for (let rep = 0; rep < 2; rep++) {
    const x0 = rep * (W / 2) + 30;
    line('RADIAL PERFORMANCE  225/45 R17  94W', 0.885, 46, x0);
    line('TUBELESS  •  TREADWEAR 300  •  TRACTION AA  •  TEMPERATURE A', 0.83, 22, x0);
    line('MAX LOAD 670 kg   MAX PRESS 350 kPa', 0.8, 20, x0 + 20);
    line('DOT 4F 3K  0425', 0.945, 20, x0 + 500);
  }
  // nervures concentriques (hauteur) et petits losanges
  t.fillStyle = '#9a9a9a';
  t.fillRect(0, (1 - 0.975) * H, W, 4);
  t.fillRect(0, (1 - 0.76) * H, W, 5);
  const src = text.ctx.getImageData(0, 0, W, H);
  const h = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const base = fbm(x / W, y / H, 32, 3, 5) * 0.25;
      h[y * W + x] = src.data[(y * W + x) * 4] / 255 + base;
    }
  const nor = canvasOf(W, H);
  nor.ctx.putImageData(heightToNormal(h, W, H, 5), 0, 0);

  const alb = canvasOf(W, H);
  const orm = canvasOf(W, H);
  const a = alb.ctx.createImageData(W, H);
  const o = orm.ctx.createImageData(W, H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const letter = src.data[i] / 255;
      const n = fbm(x / W, y / H, 64, 3, 11);
      const g = 0.045 + n * 0.02 + letter * 0.12;
      a.data[i] = g * 255;
      a.data[i + 1] = g * 255;
      a.data[i + 2] = g * 255;
      a.data[i + 3] = 255;
      o.data[i] = 255;
      o.data[i + 1] = (0.78 + n * 0.12 - letter * 0.12) * 255;
      o.data[i + 2] = 0;
      o.data[i + 3] = 255;
    }
  alb.ctx.putImageData(a, 0, 0);
  orm.ctx.putImageData(o, 0, 0);
  const rep = (tx: THREE.CanvasTexture): THREE.CanvasTexture => {
    tx.wrapS = THREE.RepeatWrapping;
    tx.wrapT = THREE.ClampToEdgeWrapping;
    return tx;
  };
  return { map: rep(tex(alb.c, true)), normalMap: rep(tex(nor.c, false)), orm: rep(tex(orm.c, false)) };
}

export interface Materials {
  paint: THREE.MeshPhysicalMaterial;
  innerShell: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  trim: THREE.MeshStandardMaterial;
  carbon: THREE.MeshPhysicalMaterial;
  chrome: THREE.MeshStandardMaterial;
  lensFront: THREE.MeshPhysicalMaterial;
  lampFront: THREE.MeshStandardMaterial;
  lampRear: THREE.MeshStandardMaterial;
  wheelWell: THREE.MeshStandardMaterial;
  tireR: THREE.MeshStandardMaterial;
  tireL: THREE.MeshStandardMaterial;
  rim: THREE.MeshStandardMaterial;
  rimBarrel: THREE.MeshStandardMaterial;
  hardware: THREE.MeshStandardMaterial;
  disc: THREE.MeshStandardMaterial;
  caliper: THREE.MeshPhysicalMaterial;
  pad: THREE.MeshStandardMaterial;
  steel: THREE.MeshStandardMaterial;
  castIron: THREE.MeshStandardMaterial;
  alloy: THREE.MeshStandardMaterial;
  alloyGhost: THREE.MeshStandardMaterial;
  rubber: THREE.MeshStandardMaterial;
  arm: THREE.MeshStandardMaterial;
  spring: THREE.MeshStandardMaterial;
  damper: THREE.MeshStandardMaterial;
  exhaust: THREE.MeshStandardMaterial;
  fabric: THREE.MeshStandardMaterial;
  dash: THREE.MeshStandardMaterial;
  leather: THREE.MeshStandardMaterial;
  gear: THREE.MeshStandardMaterial;
  gearAlt: THREE.MeshStandardMaterial;
  piston: THREE.MeshStandardMaterial;
  crank: THREE.MeshStandardMaterial;
  rod: THREE.MeshStandardMaterial;
  discs: THREE.MeshStandardMaterial[];
}

export function createMaterials(maxAniso: number): Materials {
  const brushed = makePBR(
    512,
    (u, v, o) => {
      const streak = tileNoise(u * 2, v * 380, 380, 7) * 0.6 + tileNoise(u * 6, v * 90, 90, 3) * 0.4;
      const g = 0.72 + streak * 0.1;
      o[0] = g;
      o[1] = g;
      o[2] = g * 1.03;
      o[3] = 0.32 + streak * 0.25;
      o[4] = 1;
      o[5] = streak * 0.5;
    },
    1.5,
  );
  const cast = makePBR(
    512,
    (u, v, o) => {
      const n = fbm(u, v, 24, 4, 2);
      const m = fbm(u, v, 6, 3, 8);
      const g = 0.22 + n * 0.12 + m * 0.05;
      o[0] = g * 1.05;
      o[1] = g;
      o[2] = g * 0.95;
      o[3] = 0.55 + n * 0.3;
      o[4] = 0.75;
      o[5] = n * 0.8;
    },
    3,
  );
  const fabricT = makePBR(
    512,
    (u, v, o) => {
      const a = Math.abs(Math.sin(u * Math.PI * 64));
      const b = Math.abs(Math.sin(v * Math.PI * 64));
      const w = (a * (Math.floor(u * 64 + v * 64) % 2 ? 1 : 0.6) + b * 0.7) * 0.5;
      const g = 0.07 + w * 0.05;
      o[0] = g;
      o[1] = g * 1.02;
      o[2] = g * 1.1;
      o[3] = 0.95;
      o[4] = 0;
      o[5] = w;
    },
    2.5,
  );
  const leatherT = makePBR(
    512,
    (u, v, o) => {
      const n = fbm(u, v, 96, 2, 4);
      const g = 0.06 + n * 0.03;
      o[0] = g * 1.2;
      o[1] = g;
      o[2] = g * 0.9;
      o[3] = 0.55 + n * 0.2;
      o[4] = 0;
      o[5] = n;
    },
    2,
  );
  const carbonT = makePBR(
    512,
    (u, v, o) => {
      const d = (u + v) * 32;
      const cu = Math.floor(u * 32);
      const cv = Math.floor(v * 32);
      const checker = (cu + cv) % 2;
      const t = checker ? Math.abs(Math.sin(d * Math.PI)) : Math.abs(Math.sin((u - v) * 32 * Math.PI));
      const g = 0.03 + t * 0.05;
      o[0] = g;
      o[1] = g;
      o[2] = g * 1.15;
      o[3] = 0.28;
      o[4] = 0.2;
      o[5] = t * 0.6 + checker * 0.2;
    },
    2.5,
  );
  const flake = makePBR(
    512,
    (u, v, o) => {
      const n = tileNoise(u * 256, v * 256, 256, 21);
      o[0] = 1;
      o[1] = 1;
      o[2] = 1;
      o[3] = 0.28 + n * 0.1;
      o[4] = 0.55;
      o[5] = n;
    },
    0.6,
  );
  const rubberT = makePBR(
    256,
    (u, v, o) => {
      const n = fbm(u, v, 48, 3, 5);
      const g = 0.04 + n * 0.025;
      o[0] = g;
      o[1] = g;
      o[2] = g;
      o[3] = 0.9;
      o[4] = 0;
      o[5] = n;
    },
    2,
  );
  const side = tireSidewallTextures();
  const sideL = {
    map: side.map.clone(),
    normalMap: side.normalMap.clone(),
    orm: side.orm.clone(),
  };
  for (const t of Object.values(sideL)) {
    t.repeat.x = -1;
    t.offset.x = 1;
    t.needsUpdate = true;
  }
  for (const set of [brushed, cast, fabricT, leatherT, carbonT, flake, rubberT]) for (const t of [set.map, set.normalMap, set.orm]) t.anisotropy = maxAniso;

  // chaque matériau reçoit ses propres copies de texture : la répétition (tiling) n'est pas partagée entre matériaux
  const std = (p: PBR, opts: THREE.MeshStandardMaterialParameters = {}, rep = 1): THREE.MeshStandardMaterial => {
    const [map, normalMap, orm] = [p.map, p.normalMap, p.orm].map((t) => {
      const c = t.clone();
      c.repeat.set(rep, rep);
      c.needsUpdate = true;
      return c;
    });
    return new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap: orm, metalnessMap: orm, ...opts });
  };
  flake.normalMap.repeat.set(6, 6);
  const paint = new THREE.MeshPhysicalMaterial({
    color: 0x1b5a7a,
    metalness: 0.65,
    roughness: 0.34,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    normalMap: flake.normalMap,
    normalScale: new THREE.Vector2(0.18, 0.18),
    envMapIntensity: 1.1,
  });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x1d2a33, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.38, envMapIntensity: 1.6, side: THREE.DoubleSide, depthWrite: false });
  const discMat = (): THREE.MeshStandardMaterial => {
    const m = std(brushed, { color: 0xbfc1c4, emissive: 0xff3a00, emissiveIntensity: 0 }, 3);
    m.side = THREE.DoubleSide;
    return m;
  };
  const m: Materials = {
    paint,
    innerShell: std(fabricT, { color: 0x2a2c30, side: THREE.FrontSide }, 12),
    glass,
    trim: new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.55, metalness: 0.1, side: THREE.DoubleSide }),
    carbon: new THREE.MeshPhysicalMaterial({ map: carbonT.map, normalMap: carbonT.normalMap, roughnessMap: carbonT.orm, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 }),
    chrome: new THREE.MeshStandardMaterial({ color: 0xe6e8ec, metalness: 1, roughness: 0.08 }),
    lensFront: new THREE.MeshPhysicalMaterial({ color: 0xcfe0e8, transparent: true, opacity: 0.35, roughness: 0.03, metalness: 0, clearcoat: 1 }),
    lampFront: new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d0, emissiveIntensity: 0.6, roughness: 0.2 }),
    lampRear: new THREE.MeshStandardMaterial({ color: 0x5a0508, emissive: 0xff1010, emissiveIntensity: 0.55, roughness: 0.25 }),
    wheelWell: new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: 0.95, side: THREE.DoubleSide }),
    tireR: new THREE.MeshStandardMaterial({ map: side.map, normalMap: side.normalMap, roughnessMap: side.orm, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 1, metalness: 0 }),
    tireL: new THREE.MeshStandardMaterial({ map: sideL.map, normalMap: sideL.normalMap, roughnessMap: sideL.orm, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 1, metalness: 0 }),
    rim: std(brushed, { color: 0xc9ccd1, side: THREE.DoubleSide }, 3),
    rimBarrel: std(brushed, { color: 0xb5b8bd, side: THREE.DoubleSide }, 4),
    hardware: std(brushed, { color: 0x8d9096 }, 2),
    disc: discMat(),
    caliper: new THREE.MeshPhysicalMaterial({ color: 0xc41414, metalness: 0.2, roughness: 0.38, clearcoat: 0.8 }),
    pad: new THREE.MeshStandardMaterial({ color: 0x26211d, roughness: 0.9, metalness: 0.2 }),
    steel: std(brushed, { color: 0x9a9ea4 }, 2),
    castIron: std(cast, { color: 0xffffff }, 2),
    alloy: std(cast, { color: 0xb9bcc2, metalness: 1 }, 3),
    alloyGhost: std(cast, { color: 0xaab0b8, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }, 3),
    rubber: std(rubberT, { color: 0x151515 }, 6),
    arm: std(cast, { color: 0x2d2f33 }, 2),
    spring: new THREE.MeshStandardMaterial({ color: 0xd4a017, roughness: 0.4, metalness: 0.6 }),
    damper: new THREE.MeshStandardMaterial({ color: 0xc89a2a, roughness: 0.35, metalness: 0.9 }),
    exhaust: std(brushed, { color: 0x9c9fa5, roughness: 0.45 }, 3),
    fabric: std(fabricT, { color: 0x34363c }, 6),
    dash: std(leatherT, { color: 0x2a2a2e }, 4),
    leather: std(leatherT, { color: 0x4a2f22 }, 4),
    gear: std(brushed, { color: 0xc5c8cc }, 2),
    gearAlt: std(brushed, { color: 0xb2b6bb }, 2),
    piston: std(brushed, { color: 0xd0d3d8 }, 2),
    crank: std(brushed, { color: 0x8c9096 }, 3),
    rod: std(brushed, { color: 0xa9adb3 }, 2),
    discs: [discMat(), discMat(), discMat(), discMat()],
  };
  return m;
}
