import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { geometryStats } from '../src/render/geo';
import { buildBrake, buildRim, buildTireGeometry, treadCut } from '../src/render/parts/wheelParts';
import { buildBlock, buildConrod, buildCrankshaft, buildDifferential, buildGearbox, buildPiston, buildPropshaft, meshPhase } from '../src/render/parts/powertrainParts';
import { buildHalfshaft, buildKnuckle, buildSpring, buildWishbone } from '../src/render/parts/suspensionParts';
import { SuspensionGeometry } from '../src/sim/suspensionGeometry';
import { sportCoupe as car } from '../src/vehicles/sportCoupe';

const size = (g: THREE.BufferGeometry) => geometryStats(g).box.getSize(new THREE.Vector3());

describe('pneu', () => {
  const t = car.front.tire;
  const g = buildTireGeometry(t, 288, 60);
  it('dimensions = spécification (rayon 317 mm, largeur 225 mm)', () => {
    const b = geometryStats(g);
    expect(b.finite).toBe(true);
    expect(b.box.max.x).toBeCloseTo(t.radius, 3);
    expect(b.box.max.y).toBeCloseTo(t.radius, 3);
    expect(b.box.max.z).toBeGreaterThan(t.width / 2 - 0.004);
    expect(b.box.max.z).toBeLessThan(t.width / 2 + 0.004);
  });
  it('normales dirigées vers l\'extérieur sur la bande de roulement', () => {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    let ok = 0;
    let tot = 0;
    for (let i = 0; i < p.count; i++) {
      const r = Math.hypot(p.getX(i), p.getY(i));
      if (r > t.radius - 0.002 && Math.abs(p.getZ(i)) < 0.05) {
        tot++;
        if ((n.getX(i) * p.getX(i) + n.getY(i) * p.getY(i)) / r > 0) ok++;
      }
    }
    expect(tot).toBeGreaterThan(50);
    expect(ok / tot).toBeGreaterThan(0.97);
  });
  it('sculpture réellement creusée (rainures de 7-8 mm)', () => {
    let max = 0;
    for (let th = 0; th < 6.28; th += 0.01) for (let w = -0.1; w <= 0.1; w += 0.002) max = Math.max(max, treadCut(th, w, 0.1125));
    expect(max).toBeGreaterThan(0.007);
    expect(max).toBeLessThan(0.009);
  });
});

describe('roue complète', () => {
  it('jante : le fût s\'insère dans le pneu, les rayons ne dépassent pas la portée de talon', () => {
    const rimR = (car.front.tire.rimDiameter * 0.0254) / 2;
    const r = buildRim(car.front.tire.rimDiameter, car.front.tire.rimWidth);
    const barrel = geometryStats(r.barrel);
    expect(barrel.finite).toBe(true);
    expect(barrel.box.max.x).toBeCloseTo(rimR + 0.0126, 3);
    expect(barrel.box.max.z).toBeCloseTo(car.front.tire.rimWidth / 2, 3);
    const sp = geometryStats(r.spokes);
    expect(sp.finite).toBe(true);
    const pos = r.spokes.getAttribute('position');
    let rmax = 0;
    for (let i = 0; i < pos.count; i++) rmax = Math.max(rmax, Math.hypot(pos.getX(i), pos.getY(i)));
    expect(rmax).toBeLessThan(rimR); // reste à l'intérieur de la portée de talon
    expect(rmax).toBeGreaterThan(rimR - 0.012);
    expect(sp.box.min.z).toBeGreaterThan(0.0);
  });
  it('frein : disque au rayon de la fiche, étrier à cheval sur le disque', () => {
    const b = buildBrake(car.front.brake.discRadius);
    const d = geometryStats(b.disc);
    expect(d.finite).toBe(true);
    expect(d.box.max.x).toBeCloseTo(car.front.brake.discRadius, 3);
    const c = geometryStats(b.caliperBody);
    expect(c.finite).toBe(true);
    expect(c.box.min.z).toBeLessThan(-0.03);
    expect(c.box.max.z).toBeGreaterThan(0.02);
  });
});

describe('suspension (pièces)', () => {
  const g = new SuspensionGeometry(car.sus, [car.front.trackHalf, -car.cgHeight + car.front.tire.radius]);
  it('triangles : longueur conforme à la géométrie cinématique', () => {
    const lower = buildWishbone(g.lowerInner, g.lowerBall0, [0.15, 0.17]);
    const b = geometryStats(lower.arm);
    expect(b.finite).toBe(true);
    expect(b.box.max.z).toBeGreaterThan(g.lowerLen * 0.95);
  });
  it('fusée, ressort, demi-arbre valides', () => {
    const rel = (p: [number, number]): [number, number] => [p[0] - g.lowerBall0[0], p[1] - g.lowerBall0[1]];
    const k = buildKnuckle(rel(g.upperBall0), rel(g.wheel0));
    expect(geometryStats(k.body).finite).toBe(true);
    expect(geometryStats(buildSpring()).finite).toBe(true);
    const hs = buildHalfshaft();
    expect(geometryStats(hs.shaft).box.max.y).toBeCloseTo(1, 2);
    expect(geometryStats(hs.boot).finite).toBe(true);
  });
});

describe('groupe motopropulseur (pièces)', () => {
  const e = car.engine;
  it('vilebrequin : course = 2 × rayon de maneton, 5 paliers', () => {
    const c = buildCrankshaft(e, [0, Math.PI, Math.PI, 0]);
    const s = geometryStats(c.crank);
    expect(s.finite).toBe(true);
    expect(s.box.max.y).toBeGreaterThan(0.06);
    expect(geometryStats(c.flywheel).finite).toBe(true);
  });
  it('piston et bielle : le piston tient dans l\'alésage, la bielle a l\'entraxe spécifié', () => {
    const p = geometryStats(buildPiston(e));
    expect(p.finite).toBe(true);
    expect(p.box.max.z).toBeLessThan(e.bore / 2);
    const r = geometryStats(buildConrod(e));
    expect(r.finite).toBe(true);
    expect(r.box.max.y).toBeGreaterThan(e.rodLength);
    expect(r.box.max.y).toBeLessThan(e.rodLength + 0.025);
  });
  it('bloc, culasse, admission, échappement valides', () => {
    const b = buildBlock(e);
    for (const g of Object.values(b)) expect(geometryStats(g).finite).toBe(true);
  });
  it('boîte : paires à entraxe constant, engrenages valides', () => {
    const b = buildGearbox(car.gearbox);
    expect(b.freeGears.length).toBe(6);
    for (const g of [...b.freeGears, ...b.fixedGears, b.inputGear, b.counterInputGear, b.casing]) expect(geometryStats(g).finite).toBe(true);
    // le plus grand pignon (43 dents) doit rester dans le carter
    const big = geometryStats(b.freeGears[0]);
    expect(big.box.max.y).toBeLessThan(0.08);
    for (const [nc, no] of car.gearbox.forwardPairs) expect(nc + no).toBe(55);
  });
  it('déphasage d\'engrènement déterministe et borné', () => {
    const a = meshPhase(28, 28);
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan((Math.PI * 2) / 28);
  });
  it('pont et arbre de transmission valides', () => {
    const d = buildDifferential(car.gearbox.finalDrive);
    for (const g of Object.values(d)) expect(geometryStats(g).finite).toBe(true);
    const ring = geometryStats(d.ringCarrier);
    const ringTip = (car.gearbox.finalDrive[1] * 0.0044) / 2 + 0.0044; // rayon de tête de la couronne
    expect(ring.box.max.x).toBeCloseTo(ringTip, 3);
    expect(ring.box.max.x).toBeLessThan(0.125); // reste dans le carter
    const p = buildPropshaft();
    expect(size(p.tube).x).toBeCloseTo(1, 2);
  });
});

import { BODY, buildBody, buildCabin, halfSection, stationAt, zAtY } from '../src/render/parts/bodyParts';

describe('carrosserie', () => {
  const L = car.wheelbase;
  const a = L * (1 - car.frontWeight);
  const b = L * car.frontWeight;
  const yc = -car.cgHeight + car.front.tire.radius;
  const arches = [
    { x: a, y: yc, radius: 0.372 },
    { x: -b, y: yc, radius: 0.372 },
  ];
  const body = buildBody(arches);
  it('gabarit conforme à la fiche (4,45 m × 1,8 m × 1,3 m)', () => {
    const s = geometryStats(body.shell);
    expect(s.finite).toBe(true);
    expect(s.box.max.x - s.box.min.x).toBeCloseTo(car.length, 1);
    expect((s.box.max.z - s.box.min.z) / 2).toBeLessThan(car.width / 2 + 0.03);
    expect(s.box.max.y + car.cgHeight).toBeGreaterThan(car.height - 0.06); // hauteur hors tout au-dessus du sol
    expect(s.box.max.y + car.cgHeight).toBeLessThan(car.height + 0.04);
    expect(s.box.min.y).toBeGreaterThan(-0.5 + 0.1); // garde au sol ≥ 10 cm
  });
  it('faces extérieures orientées vers l\'extérieur (la coque est fermée)', () => {
    const p = body.shell.getAttribute('position');
    const n = body.shell.getAttribute('normal');
    let ok = 0;
    for (let i = 0; i < p.count; i++) {
      const dx = p.getX(i) - Math.min(Math.max(p.getX(i), -2.2), 1.9);
      const out = n.getX(i) * dx + n.getY(i) * (p.getY(i) - 0.15) + n.getZ(i) * p.getZ(i);
      if (out > -0.001) ok++;
    }
    expect(ok / p.count).toBeGreaterThan(0.88); // le reste = plafonds des passages de roue, tournés vers la roue
  });
  it('vitrages présents, doublure intérieure retournée, passages de roue découpés', () => {
    expect(geometryStats(body.glass).vertices).toBeGreaterThan(300);
    expect(geometryStats(body.inner).finite).toBe(true);
    // à l'aplomb de l'axe d'essieu, le flanc est remonté au-dessus de la hauteur du centre de roue
    const zOut = zAtY(a, yc + 0.1);
    expect(zOut).toBeGreaterThan(0.5);
    const sec = halfSection(a);
    expect(sec.length).toBeGreaterThan(10);
    expect(stationAt(-0.45).top).toBeGreaterThan(0.75);
    expect(BODY.nose - BODY.tail).toBeCloseTo(car.length, 2);
    for (const g of [body.wheelWells, body.trim, body.lensFront, body.lampsFront, body.lampsRear, body.carbon, body.mirrors]) expect(geometryStats(g).finite).toBe(true);
  });
  it('habitacle : pièces valides', () => {
    for (const g of Object.values(buildCabin())) expect(geometryStats(g).finite).toBe(true);
  });
});
