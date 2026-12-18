import * as THREE from 'three';
import type { Corner } from '../sim/corner';
import { TAU, smoothstep, wrap } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';
import { Cluster } from '../ui/cluster';
import type { Materials } from './materials';
import type { ModelResult } from './carModel';
import {
  BODY,
  EYE,
  LEVER,
  PEDALS,
  STEERING,
  buildBody,
  buildCabin,
} from './parts/bodyParts';
import {
  COLLECTOR_LOCAL,
  buildBlock,
  buildConrod,
  buildCrankshaft,
  buildDifferential,
  buildExhaust,
  buildGearbox,
  buildPiston,
  buildPropshaft,
  cylX,
} from './parts/powertrainParts';
import {
  buildBallEnd,
  buildCrossmember,
  buildDamperBody,
  buildDamperRod,
  buildDamperTop,
  buildHalfshaft,
  buildKnuckle,
  buildRod,
  buildSpring,
  buildWishbone,
} from './parts/suspensionParts';
import { DISC_FACE_IN, DISC_FACE_OUT, buildBrake, buildRim, buildTireGeometry } from './parts/wheelParts';
import { tubeBetween, v3 } from './geo';
import { buildFuelParts } from './parts/fuelParts';

export type BodyMode = 0 | 1 | 2 | 3; // 0 pleine, 1 fantôme, 2 sans carrosserie, 3 mécanique seule

export const ENGINE_POS = new THREE.Vector3(1.05, -0.24, 0);
export const GEARBOX_X = 0.72;
export const DIFF_Y = -0.235;

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpC = new THREE.Vector3();
const tmpD = new THREE.Vector3();

function mesh(geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, cast = false): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = cast;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/** Pose un objet de longueur unité (axe Y) entre deux points, avec mise à l'échelle optionnelle. */
function place(obj: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, stretch: boolean): number {
  tmpC.subVectors(b, a);
  const len = tmpC.length();
  obj.position.copy(a);
  if (len > 1e-6) obj.quaternion.setFromUnitVectors(Y_AXIS, tmpC.multiplyScalar(1 / len));
  if (stretch) obj.scale.set(1, Math.max(len, 1e-4), 1);
  return len;
}

interface CornerView {
  c: Corner;
  cg: THREE.Group;
  lowerArm: THREE.Group;
  upperArm: THREE.Group;
  upright: THREE.Group;
  steerPivot: THREE.Group;
  spin: THREE.Group;
  spring: THREE.Mesh;
  damperBody: THREE.Mesh;
  damperRod: THREE.Mesh;
  damperTop: THREE.Mesh;
  tieRod: THREE.Mesh;
  tieEnd: THREE.Mesh;
  tieInner: THREE.Mesh;
  kpAxis: THREE.Vector3;
  tiePoint: THREE.Vector3;
  tieRest: THREE.Vector3;
  upperAngle0: number;
  shaft?: { holder: THREE.Group; shaft: THREE.Mesh; inner: THREE.Mesh; outer: THREE.Mesh; bootIn: THREE.Mesh; bootOut: THREE.Mesh };
  discMat: THREE.MeshStandardMaterial;
  padIn: THREE.Mesh;
  padOut: THREE.Mesh;
  index: number;
}

export class CarView {
  readonly root = new THREE.Group();
  readonly bodyGroup = new THREE.Group();
  readonly cabinGroup = new THREE.Group();
  readonly mechGroup = new THREE.Group();
  /** Moteur, boîte, arbre, pont, échappement, traverses : invisibles derrière un modèle de carrosserie en vue normale (visibles en vue fantôme/mécanique). */
  private readonly drivelineGroup = new THREE.Group();
  readonly cluster: Cluster;
  private readonly v: Vehicle;
  private readonly m: Materials;
  private readonly corners: CornerView[] = [];
  private readonly crankGroup = new THREE.Group();
  private readonly pistons: THREE.Mesh[] = [];
  private readonly rods: THREE.Mesh[] = [];
  private readonly inputGroup = new THREE.Group();
  private readonly csGroup = new THREE.Group();
  private readonly mainGroup = new THREE.Group();
  private readonly freeGears: THREE.Mesh[] = [];
  private readonly propGroup = new THREE.Group();
  private readonly propTube: THREE.Mesh;
  private readonly propJointA = new THREE.Mesh();
  private readonly propJointB = new THREE.Mesh();
  private readonly ringGroup = new THREE.Group();
  private readonly sideL = new THREE.Mesh();
  private readonly sideR = new THREE.Mesh();
  private readonly spiderA = new THREE.Mesh();
  private readonly spiderB = new THREE.Mesh();
  private readonly pinion = new THREE.Mesh();
  private readonly steeringWheel = new THREE.Group();
  private readonly pedals: THREE.Group[] = [];
  private readonly lever = new THREE.Group();
  private readonly shellMeshes: THREE.Mesh[] = [];
  private frame = 0;
  private mode: BodyMode = 0;
  /** Position de l'œil du conducteur (châssis) : remplacée par celle du modèle 3D s'il en fournit une. */
  readonly eye = EYE.clone();
  private modelRes: ModelResult | null = null;
  private liquid: THREE.Mesh | null = null;
  private liquidGrid = { x: 14, z: 10 };
  private liquidMat: THREE.MeshPhysicalMaterial | null = null;
  private readonly baseColors = new Map<THREE.Material, THREE.Color>();
  private lastChar = -1;
  private readonly cabinStatic: THREE.Object3D[] = [];
  private readonly cabinControls: THREE.Object3D[] = [];
  private readonly ownSteering: THREE.Object3D[] = [];
  private dial: THREE.Mesh | null = null;
  private modelSteer: { pivot: THREE.Group; axis: THREE.Vector3 } | null = null;
  private readonly modelBackup = new Map<THREE.Material, { transparent: boolean; opacity: number; depthWrite: boolean }>();

  constructor(vehicle: Vehicle, materials: Materials) {
    this.v = vehicle;
    this.m = materials;
    this.root.add(this.bodyGroup, this.cabinGroup, this.mechGroup);
    this.mechGroup.add(this.drivelineGroup);
    this.buildBody();
    this.buildCabin();
    const prop = buildPropshaft();
    this.propTube = new THREE.Mesh(prop.tube, materials.steel);
    this.buildPowertrain(prop);
    this.buildFuelTank();
    this.buildCorners();
    this.cluster = new Cluster();
    const dial = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.13), new THREE.MeshBasicMaterial({ map: this.cluster.texture }));
    dial.position.set(0.16, 0.255, -0.36);
    dial.rotation.set(0, -Math.PI / 2, 0);
    dial.rotateX(0.0);
    this.cabinGroup.add(dial);
    this.dial = dial;
    this.setBodyMode(0);
  }

  // ------------------------------------------------------------------ carrosserie et habitacle
  private buildBody(): void {
    const { m, v } = this;
    const L = v.spec.wheelbase;
    const a = L * (1 - v.spec.frontWeight);
    const b = L * v.spec.frontWeight;
    const yc = -v.spec.cgHeight + v.spec.front.tire.radius;
    const p = buildBody([
      { x: a, y: yc, radius: 0.372 },
      { x: -b, y: yc, radius: 0.372 },
    ]);
    const shell = mesh(p.shell, m.paint, this.bodyGroup, true);
    const inner = mesh(p.inner, m.innerShell, this.bodyGroup);
    this.shellMeshes.push(shell, inner);
    mesh(p.glass, m.glass, this.bodyGroup);
    mesh(p.wheelWells, m.wheelWell, this.bodyGroup);
    mesh(p.trim, m.trim, this.bodyGroup);
    mesh(p.lensFront, m.lensFront, this.bodyGroup);
    mesh(p.lampsFront, m.lampFront, this.bodyGroup);
    mesh(p.lampsRear, m.lampRear, this.bodyGroup);
    mesh(p.chrome, m.chrome, this.bodyGroup);
    mesh(p.carbon, m.carbon, this.bodyGroup, true);
    mesh(p.mirrors, m.paint, this.bodyGroup, true);
  }

  private buildCabin(): void {
    const { m } = this;
    const c = buildCabin();
    this.cabinStatic.push(mesh(c.dash, m.dash, this.cabinGroup), mesh(c.trim, m.trim, this.cabinGroup), mesh(c.floor, m.fabric, this.cabinGroup));
    for (const z of [-0.36, 0.36]) {
      const cushion = mesh(c.seatCushion, m.leather, this.cabinGroup);
      this.cabinStatic.push(cushion);
      cushion.position.set(-0.4, -0.2, z);
      const back = mesh(c.seatBack, m.leather, this.cabinGroup);
      this.cabinStatic.push(back);
      back.position.set(-0.64, -0.17, z);
      back.rotation.z = 0.25;
      const cushion2 = mesh(c.seatCushion, m.leather, this.cabinGroup);
      this.cabinStatic.push(cushion2);
      cushion2.position.set(-1.2, -0.2, z * 1.05);
      cushion2.scale.set(0.9, 0.8, 0.9);
      const back2 = mesh(c.seatBack, m.leather, this.cabinGroup);
      this.cabinStatic.push(back2);
      back2.position.set(-1.38, -0.17, z * 1.05);
      back2.rotation.z = 0.5;
      back2.scale.set(0.8, 0.75, 0.9);
    }
    // volant
    this.steeringWheel.position.copy(STEERING.hub);
    const tilt = new THREE.Group();
    tilt.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), STEERING.normal);
    this.steeringWheel.add(tilt);
    const spinner = new THREE.Group();
    tilt.add(spinner);
    mesh(c.steeringWheel, m.leather, spinner);
    mesh(c.steeringHub, m.trim, spinner);
    this.cabinGroup.add(this.steeringWheel);
    this.steeringWheel.userData.spinner = spinner;
    this.ownSteering.push(this.steeringWheel, mesh(c.column, m.trim, this.cabinGroup));
    // pédales articulées en tête
    [PEDALS.clutchZ, PEDALS.brakeZ, PEDALS.throttleZ].forEach((z, i) => {
      const g = new THREE.Group();
      g.position.set(PEDALS.x, PEDALS.y + 0.22, z);
      const arm = mesh(c.pedalArm, m.steel, g);
      arm.rotation.z = Math.PI;
      const pad = mesh(c.pedalPad, i === 2 ? m.trim : m.steel, g);
      pad.position.set(0.0, -0.22, 0);
      this.cabinGroup.add(g);
      this.pedals.push(g);
      this.cabinControls.push(g);
    });
    // levier de vitesses
    this.lever.position.copy(LEVER);
    mesh(c.leverShaft, m.steel, this.lever);
    mesh(c.leverKnob, m.leather, this.lever);
    this.cabinGroup.add(this.lever);
    this.cabinControls.push(this.lever);
    const mirror = mesh(c.mirror, m.trim, this.cabinGroup);
    mirror.position.set(0.12, 0.6, -0.04);
    this.cabinStatic.push(mirror);
  }

  // ------------------------------------------------------------------ groupe motopropulseur
  private buildPowertrain(prop: { tube: THREE.BufferGeometry; joint: THREE.BufferGeometry }): void {
    const { m, v } = this;
    const spec = v.spec;
    const e = v.engine;
    const n = spec.engine.cylinders;
    const eg = new THREE.Group();
    eg.position.copy(ENGINE_POS);
    this.drivelineGroup.add(eg);
    const blk = buildBlock(spec.engine);
    mesh(blk.block, m.alloyGhost, eg);
    mesh(blk.head, m.alloy, eg);
    mesh(blk.cover, m.paint, eg);
    mesh(blk.pan, m.alloy, eg);
    mesh(blk.bell, m.alloyGhost, eg);
    mesh(blk.intake, m.alloy, eg);
    mesh(blk.manifold, m.exhaust, eg);
    const phases = Array.from({ length: n }, (_, c) => wrap(-e.fireOffset(c), TAU));
    const cp = buildCrankshaft(spec.engine, phases);
    mesh(cp.crank, m.crank, this.crankGroup);
    mesh(cp.flywheel, m.steel, this.crankGroup);
    mesh(cp.clutch, m.castIron, this.crankGroup);
    mesh(cp.pulley, m.alloy, this.crankGroup);
    eg.add(this.crankGroup);
    const pg = buildPiston(spec.engine);
    const rg = buildConrod(spec.engine);
    for (let c = 0; c < n; c++) {
      this.pistons.push(mesh(pg, m.piston, eg, false));
      this.rods.push(mesh(rg, m.rod, eg, false));
    }

    // boîte
    const gb = buildGearbox(spec.gearbox);
    const gbg = new THREE.Group();
    gbg.position.set(GEARBOX_X, ENGINE_POS.y, 0);
    this.drivelineGroup.add(gbg);
    mesh(gb.casing, m.alloyGhost, gbg);
    mesh(gb.inputShaft, m.steel, this.inputGroup);
    mesh(gb.inputGear, m.gear, this.inputGroup);
    mesh(gb.counterShaft, m.steel, this.csGroup);
    mesh(gb.counterInputGear, m.gearAlt, this.csGroup);
    gb.fixedGears.forEach((g) => mesh(g, m.gearAlt, this.csGroup));
    mesh(gb.mainShaft, m.steel, this.mainGroup);
    gb.freeGears.forEach((g, k) => this.freeGears.push(mesh(g, k % 2 ? m.gear : m.gearAlt, gbg)));
    gbg.add(this.inputGroup, this.csGroup, this.mainGroup);

    // arbre de transmission et croisillons
    const start = new THREE.Vector3(GEARBOX_X - 0.64, ENGINE_POS.y, 0);
    const bx = -(spec.wheelbase * spec.frontWeight);
    const end = new THREE.Vector3(bx + 0.215 - 0.03, DIFF_Y - 0.03, 0);
    const len = end.distanceTo(start);
    this.propGroup.position.copy(start);
    this.propGroup.lookAt(end);
    this.propGroup.rotateY(-Math.PI / 2); // axe X local -> direction de l'arbre
    this.propTube.scale.set(len, 1, 1);
    this.propGroup.add(this.propTube);
    this.propTube.castShadow = false;
    this.drivelineGroup.add(this.propGroup);
    for (const [jm, x] of [
      [this.propJointA, 0.02],
      [this.propJointB, len - 0.02],
    ] as const) {
      jm.geometry = prop.joint;
      jm.material = m.steel;
      jm.position.set(x, 0, 0);
      this.propGroup.add(jm);
    }
    this.propGroup.userData.len = len;

    // pont arrière
    const d = buildDifferential(spec.gearbox.finalDrive);
    const dg = new THREE.Group();
    dg.position.set(bx, DIFF_Y, 0);
    this.drivelineGroup.add(dg);
    mesh(d.housing, m.alloyGhost, dg);
    mesh(d.ringCarrier, m.gear, this.ringGroup);
    for (const [spm, y] of [
      [this.spiderA, 0.04],
      [this.spiderB, -0.04],
    ] as const) {
      spm.geometry = d.spider;
      spm.material = m.gearAlt;
      spm.position.set(0, y, 0);
      this.ringGroup.add(spm);
    }
    this.sideL.geometry = d.sideGear;
    this.sideR.geometry = d.sideGear;
    this.sideL.material = m.steel;
    this.sideR.material = m.steel;
    this.sideL.position.set(0, 0, -0.043);
    this.sideR.position.set(0, 0, 0.043);
    dg.add(this.ringGroup, this.sideL, this.sideR);
    this.pinion.geometry = d.pinion;
    this.pinion.material = m.gearAlt;
    this.pinion.position.set(0.115, -0.03, 0);
    dg.add(this.pinion);
    const fl = new THREE.Mesh(d.flange, m.steel);
    fl.position.set(0, -0.03, 0);
    dg.add(fl);

    // échappement
    mesh(buildExhaust(COLLECTOR_LOCAL(spec.engine).add(ENGINE_POS)), m.exhaust, this.drivelineGroup, true);
    void cylX;
  }

  // ------------------------------------------------------------------ carburant
  private buildFuelTank(): void {
    const { m, v } = this;
    const spec = v.spec.fuel;
    const f = buildFuelParts(spec);
    mesh(f.shell, m.alloyGhost, this.drivelineGroup).position.set(spec.tank.cx, spec.tank.cy, spec.tank.cz);
    mesh(f.fittings, m.steel, this.drivelineGroup);
    mesh(f.line, m.rubber, this.drivelineGroup);
    this.liquidMat = new THREE.MeshPhysicalMaterial({ color: 0xe9a418, transparent: true, opacity: 0.82, roughness: 0.12, metalness: 0, clearcoat: 1, emissive: 0x000000 });
    const liq = new THREE.Mesh(f.liquid, this.liquidMat);
    liq.position.set(spec.tank.cx, spec.tank.cy - spec.tank.ly / 2 + 0.002, spec.tank.cz);
    liq.renderOrder = 1;
    this.drivelineGroup.add(liq);
    this.liquid = liq;
    this.liquidGrid = { x: f.gridX, z: f.gridZ };
  }

  /** Surface du carburant : sommet de la boîte déplacé selon la pente de la surface libre (ballottement) et le niveau réels. */
  private updateFuelTank(): void {
    const liq = this.liquid;
    if (!liq) return;
    const fuel = this.v.fuel;
    const pos = liq.geometry.getAttribute('position') as THREE.BufferAttribute;
    const t = fuel.spec.tank;
    const w = t.lx * 0.985;
    const d = t.lz * 0.985;
    const ripple = Math.min(0.004, Math.abs(fuel.slopeX) * 0.02 + Math.abs(fuel.slopeZ) * 0.02);
    for (let i = 0; i < pos.count; i++) {
      // sommets du haut : y = 1 (réglé en hauteur de liquide), sommets du bas : y = 0
      const ux = pos.getX(i);
      const uz = pos.getZ(i);
      const isTop = (liq.geometry as THREE.BoxGeometry).userData.top?.[i] ?? pos.getY(i) > 0.5;
      if (!(liq.geometry as THREE.BoxGeometry).userData.top) {
        const arr: boolean[] = [];
        for (let k = 0; k < pos.count; k++) arr.push(pos.getY(k) > 0.5);
        (liq.geometry as THREE.BoxGeometry).userData.top = arr;
      }
      if (isTop) {
        const depth = fuel.depthAt(ux * (t.lx / w), uz * (t.lz / d));
        pos.setY(i, Math.max(depth, 0.0005) + Math.sin(this.frame * 0.1 + ux * 14 + uz * 9) * ripple);
      } else pos.setY(i, 0);
    }
    pos.needsUpdate = true;
    liq.geometry.computeVertexNormals();
    liq.visible = fuel.volumeL > 0.01;
    if (this.liquidMat) this.liquidMat.emissive.setRGB(fuel.engulf * 0.6, fuel.engulf * 0.18, 0);
  }

  /** Carbonisation de la carrosserie (suie) et vitres encrassées, d'après les dégâts. */
  private updateChar(): void {
    const c = this.v.damage.body;
    if (Math.abs(c - this.lastChar) < 0.005) return;
    this.lastChar = c;
    const mats: THREE.Material[] = [this.m.paint];
    if (this.modelRes) for (const mat of this.modelRes.materials) if (mat.name.endsWith('-paint')) mats.push(mat);
    for (const mat of mats) {
      const pm = mat as THREE.MeshPhysicalMaterial;
      if (!this.baseColors.has(mat)) this.baseColors.set(mat, pm.color.clone());
      pm.color.copy(this.baseColors.get(mat)!).lerp(new THREE.Color(0x0a0908), c * 0.88);
      pm.roughness = 0.34 + c * 0.55;
      pm.clearcoat = 1 - c * 0.9;
    }
    this.m.glass.opacity = this.mode === 1 ? 0.1 : 0.38 + c * 0.4;
  }

  // ------------------------------------------------------------------ coins : suspension, freins, roues
  private buildCorners(): void {
    const { m, v } = this;
    const tires = { front: buildTireGeometry(v.spec.front.tire), rear: buildTireGeometry(v.spec.rear.tire) };
    const rimF = buildRim(v.spec.front.tire.rimDiameter, v.spec.front.tire.rimWidth);
    const rimR = buildRim(v.spec.rear.tire.rimDiameter, v.spec.rear.tire.rimWidth);
    const brakeF = buildBrake(v.spec.front.brake.discRadius);
    const brakeR = buildBrake(v.spec.rear.brake.discRadius);
    const spring = buildSpring();
    const dBody = buildDamperBody();
    const dRod = buildDamperRod();
    const dTop = buildDamperTop();
    const rodG = buildRod();
    const ball = buildBallEnd();
    const hs = buildHalfshaft();
    const [fl, fr, rl, rr] = v.corners;
    void fr;
    void rr;
    // traverses
    const x0 = fl.x;
    const x1 = rl.x;
    mesh(buildCrossmember(fl.geom, x0, 0.17), m.arm, this.drivelineGroup);
    mesh(buildCrossmember(rl.geom, x1, 0.17), m.arm, this.drivelineGroup);
    mesh(tubeBetween(v3(x0 - 0.118, -0.218, -0.3), v3(x0 - 0.118, -0.218, 0.3), 0.017, 12), m.steel, this.drivelineGroup);

    v.corners.forEach((c, idx) => {
      const g = c.geom;
      const front = c.axle.steered;
      const cg = new THREE.Group();
      cg.position.set(c.x, 0, 0);
      cg.scale.z = c.side;
      this.mechGroup.add(cg);
      const lowerP = buildWishbone(g.lowerInner, g.lowerBall0, [0.16, 0.18]);
      const upperP = buildWishbone(g.upperInner, g.upperBall0, [0.13, 0.15], 0.012);
      const lowerArm = new THREE.Group();
      lowerArm.position.set(0, g.lowerInner[1], g.lowerInner[0]);
      mesh(lowerP.arm, m.arm, lowerArm, true);
      mesh(lowerP.rubber, m.rubber, lowerArm);
      mesh(lowerP.steel, m.steel, lowerArm);
      const upperArm = new THREE.Group();
      upperArm.position.set(0, g.upperInner[1], g.upperInner[0]);
      mesh(upperP.arm, m.arm, upperArm, true);
      mesh(upperP.rubber, m.rubber, upperArm);
      mesh(upperP.steel, m.steel, upperArm);
      cg.add(lowerArm, upperArm);

      const upright = new THREE.Group();
      cg.add(upright);
      const upperRel: [number, number] = [g.upperBall0[0] - g.lowerBall0[0], g.upperBall0[1] - g.lowerBall0[1]];
      const hubRel: [number, number] = [g.wheel0[0] - g.lowerBall0[0], g.wheel0[1] - g.lowerBall0[1]];
      const kn = buildKnuckle(upperRel, hubRel);
      const steerPivot = new THREE.Group();
      upright.add(steerPivot);
      mesh(kn.body, m.castIron, steerPivot, true);
      mesh(kn.joints, m.steel, upright);
      const kpAxis = new THREE.Vector3(0, upperRel[1], upperRel[0]).normalize();

      const hub = new THREE.Group();
      hub.position.set(0, hubRel[1], hubRel[0]);
      hub.rotation.set(c.axle.staticCamber, c.axle.toeIn, 0);
      steerPivot.add(hub);
      const br = idx < 2 ? brakeF : brakeR;
      const rimP = idx < 2 ? rimF : rimR;
      mesh(br.caliperBody, m.caliper, hub, true);
      const padIn = mesh(br.padIn, m.pad, hub);
      const padOut = mesh(br.padOut, m.pad, hub);
      padIn.position.z = DISC_FACE_IN;
      padOut.position.z = DISC_FACE_OUT;
      mesh(br.caliperHardware, m.steel, hub);
      const spin = new THREE.Group();
      hub.add(spin);
      const discMat = m.discs[idx];
      mesh(br.disc, discMat, spin, true);
      mesh(br.hub, m.steel, spin);
      mesh(rimP.barrel, m.rimBarrel, spin, true);
      mesh(rimP.spokes, m.rim, spin, true);
      mesh(rimP.hardware, m.hardware, spin);
      mesh(front ? tires.front : tires.rear, c.side < 0 ? m.tireL : m.tireR, spin, true);

      const sp = mesh(spring, m.spring, cg, true);
      const db = mesh(dBody, m.damper, cg, true);
      const dr = mesh(dRod, m.steel, cg);
      const dt = mesh(dTop, m.steel, cg);
      const tie = mesh(rodG, m.steel, cg);
      const tieEnd = mesh(ball, m.steel, cg);
      const tieInner = mesh(ball, m.steel, cg);
      const cv: CornerView = {
        c,
        cg,
        lowerArm,
        upperArm,
        upright,
        steerPivot,
        spin,
        spring: sp,
        damperBody: db,
        damperRod: dr,
        damperTop: dt,
        tieRod: tie,
        tieEnd,
        tieInner,
        kpAxis,
        tiePoint: kn.tieRodPoint.clone(),
        tieRest: new THREE.Vector3(),
        upperAngle0: Math.atan2(g.upperBall0[1] - g.upperInner[1], g.upperBall0[0] - g.upperInner[0]),
        discMat,
        padIn,
        padOut,
        index: idx,
      };
      if (c.axle.driven) {
        const holder = new THREE.Group();
        const shaft = mesh(hs.shaft, m.steel, holder, true);
        const inner = mesh(hs.jointInner, m.steel, holder);
        const outer = mesh(hs.jointOuter, m.steel, holder);
        const bootIn = mesh(hs.boot, m.rubber, holder);
        const bootOut = mesh(hs.boot, m.rubber, holder);
        cg.add(holder);
        cv.shaft = { holder, shaft, inner, outer, bootIn, bootOut };
      }
      this.corners.push(cv);
    });
    // position de repos de la rotule de biellette (repère coin) pour fixer la longueur de la barre
    this.mechGroup.updateMatrixWorld(true);
    for (const cv of this.corners) {
      this.updateCorner(cv, true);
    }
  }

  private updateCorner(cv: CornerView, rest = false): void {
    const { c } = cv;
    const g = c.geom;
    const p = c.pose;
    cv.lowerArm.rotation.x = -(p.lowerAngle - g.lowerAngle0);
    const thU = Math.atan2(p.upperBall[1] - g.upperInner[1], p.upperBall[0] - g.upperInner[0]);
    cv.upperArm.rotation.x = -(thU - cv.upperAngle0);
    cv.upright.position.set(0, p.lowerBall[1], p.lowerBall[0]);
    cv.upright.rotation.x = -(p.uprightAngle - g.uprightAngle0);
    cv.steerPivot.quaternion.setFromAxisAngle(cv.kpAxis, c.steer * c.side);
    cv.spin.rotation.z = -c.spin;
    cv.discMat.emissiveIntensity = smoothstep(380, 820, c.temp) * 1.3;
    // garnitures : elles se rapprochent du disque avec la pression d'étrier et s'amincissent avec l'usure
    const bs = this.v.brakes;
    const gap = bs.padGap(cv.index);
    cv.padIn.position.z = DISC_FACE_IN - gap;
    cv.padOut.position.z = DISC_FACE_OUT + gap;
    const thick = Math.max(bs.padThickness[cv.index] / c.axle.brake.padThickness, 0.12);
    cv.padIn.scale.z = thick;
    cv.padOut.scale.z = thick;

    // ressort et amortisseur entre l'appui châssis et le triangle inférieur
    const top = tmpA.set(0, g.springTop[1], g.springTop[0]);
    const bot = tmpB.set(
      0,
      g.lowerInner[1] + g.springArmT * (p.lowerBall[1] - g.lowerInner[1]),
      g.lowerInner[0] + g.springArmT * (p.lowerBall[0] - g.lowerInner[0]),
    );
    const L = place(cv.spring, bot, top, true);
    place(cv.damperBody, bot, top, false);
    cv.damperTop.position.copy(top);
    cv.damperTop.quaternion.copy(cv.damperBody.quaternion);
    const rodStart = tmpD.copy(bot).addScaledVector(tmpC.subVectors(top, bot).normalize(), 0.28);
    place(cv.damperRod, rodStart, top, true);
    cv.damperRod.scale.y = Math.max(L - 0.28, 0.01);
    void L;

    // biellette de direction : extrémité extérieure suit la fusée, extrémité intérieure sur la crémaillère (longueur constante)
    cv.cg.updateMatrixWorld(true);
    cv.steerPivot.updateWorldMatrix(true, false);
    const tie = cv.steerPivot.localToWorld(tmpA.copy(cv.tiePoint));
    cv.cg.worldToLocal(tie);
    if (rest) cv.tieRest.copy(tie);
    const rackZ = 0.3;
    const L0 = Math.max(cv.tieRest.z - rackZ, 0.1);
    const dx = tie.x - cv.tieRest.x;
    const dy = tie.y - cv.tieRest.y;
    const dz = Math.sqrt(Math.max(L0 * L0 - dx * dx - dy * dy, 1e-4));
    const inner = tmpB.set(cv.tieRest.x, cv.tieRest.y, tie.z - dz);
    place(cv.tieRod, inner, tie, true);
    cv.tieEnd.position.copy(tie);
    cv.tieInner.position.copy(inner);

    // demi-arbre (arrière) : du porte-satellites au moyeu, avec cardans et soufflets
    if (cv.shaft) {
      const D = tmpA.set(0, DIFF_Y, 0.3);
      const H = tmpB.set(0, p.wheel[1], p.wheel[0] - 0.045);
      const dir = tmpC.subVectors(H, D);
      const len = dir.length();
      dir.multiplyScalar(1 / len);
      const s = cv.shaft;
      s.holder.position.copy(D);
      s.holder.quaternion.setFromUnitVectors(Y_AXIS, dir);
      s.shaft.scale.y = Math.max(len - 0.12, 0.05);
      s.shaft.position.y = 0.06;
      s.shaft.rotation.y = -c.spin;
      s.inner.position.y = -0.02;
      s.outer.position.y = len - 0.07;
      s.bootIn.position.y = 0.03;
      s.bootOut.position.y = len - 0.17;
    }
  }

  // ------------------------------------------------------------------ mise à jour par image
  update(pos: THREE.Vector3, quat: THREE.Quaternion): void {
    const { v } = this;
    this.root.position.copy(pos);
    this.root.quaternion.copy(quat);
    const eng = v.engine;
    const spec = v.spec;

    // moteur : vilebrequin, pistons (cinématique exacte bielle-manivelle), bielles
    this.crankGroup.rotation.x = -wrap(eng.psi, TAU);
    const r = eng.kin.r;
    const n = spec.engine.cylinders;
    for (let c = 0; c < n; c++) {
      const th = eng.cylinderAngle(c);
      const x = cylX(c, n);
      const pinY = r * Math.cos(th);
      const pinZ = -r * Math.sin(th);
      const wristY = r + eng.kin.l - eng.kin.drop(th);
      this.pistons[c].position.set(ENGINE_POS.x + x, ENGINE_POS.y + wristY, 0);
      this.rods[c].position.set(ENGINE_POS.x + x, ENGINE_POS.y + pinY, pinZ);
      this.rods[c].rotation.x = eng.kin.rodAngle(th);
    }
    // boîte : arbre primaire, contre-arbre (sens inverse), pignons libres de l'arbre secondaire, arbre secondaire = sortie
    this.inputGroup.rotation.x = -v.inputAngle;
    this.csGroup.rotation.x = v.inputAngle * (spec.gearbox.inputStage[0] / spec.gearbox.inputStage[1]);
    this.mainGroup.rotation.x = -v.propAngle;
    this.freeGears.forEach((g, k) => {
      // le pignon engagé est solidaire de l'arbre secondaire (même angle) ; les autres tournent librement à leur vitesse propre
      g.rotation.x = -v.gearAngles[k];
    });
    this.propTube.rotation.x = -v.propAngle;
    this.propJointA.rotation.x = -v.propAngle;
    this.propJointB.rotation.x = -v.propAngle;
    // pont : couronne et boîtier = vitesse porte-satellites ; planétaires = roues ; satellites tournent sur eux-mêmes
    this.ringGroup.rotation.z = -v.carrierAngle;
    this.sideL.rotation.z = -v.corners[2].spin;
    this.sideR.rotation.z = -v.corners[3].spin;
    this.spiderA.rotation.y = v.spiderAngle;
    this.spiderB.rotation.y = -v.spiderAngle;
    this.pinion.rotation.x = -v.propAngle;

    this.updateCornersAll();
    this.updateFuelTank();
    this.updateChar();

    // habitacle : volant, pédales, levier
    const spinner = this.steeringWheel.userData.spinner as THREE.Group;
    spinner.rotation.z = v.steerAngle * 14;
    if (this.modelSteer) this.modelSteer.pivot.quaternion.setFromAxisAngle(this.modelSteer.axis, v.steerAngle * 14);
    this.pedals[0].rotation.z = v.clutch.pedal * 0.32;
    this.pedals[1].rotation.z = v.brakeEff * 0.3;
    this.pedals[2].rotation.z = v.throttleEff * 0.3;
    const gear = v.gearbox.targetGear;
    const col = gear === 1 || gear === 2 ? -1 : gear === 3 || gear === 4 ? 0 : gear === 0 ? 0 : 1;
    const row = gear === 0 ? 0 : gear === -1 ? -1 : gear % 2 === 1 ? 1 : -1;
    this.lever.rotation.set(0.11 * col, 0, -0.14 * row);
    if ((this.frame++ & 3) === 0) this.cluster.draw(v);
  }

  private updateCornersAll(): void {
    this.mechGroup.updateMatrixWorld(true);
    for (const cv of this.corners) this.updateCorner(cv);
  }

  /** Position de l'œil du conducteur (monde). */
  eyeWorld(out: THREE.Vector3): THREE.Vector3 {
    return this.root.localToWorld(out.copy(this.eye));
  }

  /**
   * Remplace la carrosserie procédurale par un modèle 3D chargé. Les roues, freins, suspensions, moteur, boîte et pont restent
   * ceux de la simulation ; l'habitacle statique n'est remplacé que si le modèle en fournit un.
   */
  attachModel(res: ModelResult): void {
    this.modelRes = res;
    this.root.add(res.root);
    if (res.eye) this.eye.copy(res.eye);
    if (res.hasInterior) {
      this.cabinStatic.forEach((o) => (o.visible = false));
      const keep = res.manifest.keepControls === true;
      this.cabinControls.forEach((o) => (o.visible = keep));
      if (this.dial) {
        const c = res.manifest.cluster;
        this.dial.visible = !!c || keep;
        if (c) {
          this.dial.position.set(...c.position);
          this.dial.rotation.set(0, -Math.PI / 2 + ((c.yawDeg ?? 0) * Math.PI) / 180, 0);
          this.dial.rotateX(((c.pitchDeg ?? 0) * Math.PI) / 180);
          this.dial.scale.set((c.width ?? 0.3) / 0.3, (c.height ?? 0.13) / 0.13, 1);
        }
      }
    }
    // volant du modèle : il tourne comme le volant du jeu (rotation autour de son axe réel), le volant procédural disparaît
    if (res.steering) {
      this.ownSteering.forEach((o) => (o.visible = false));
      const pivot = new THREE.Group();
      this.root.add(pivot);
      pivot.position.copy(res.steering.center);
      this.root.updateMatrixWorld(true);
      pivot.attach(res.steering.node);
      this.modelSteer = { pivot, axis: res.steering.axis.clone() };
    }
    for (const mat of res.materials) this.modelBackup.set(mat, { transparent: mat.transparent, opacity: mat.opacity, depthWrite: mat.depthWrite });
    this.setBodyMode(this.mode);
  }

  setBodyMode(mode: BodyMode): void {
    this.mode = mode;
    const { m } = this;
    const ghost = mode === 1;
    const model = this.modelRes;
    for (const mat of [m.paint, m.innerShell]) {
      mat.transparent = ghost;
      mat.opacity = ghost ? 0.13 : 1;
      mat.depthWrite = !ghost;
      mat.needsUpdate = true;
    }
    this.shellMeshes.forEach((s) => (s.castShadow = !ghost && mode === 0));
    this.bodyGroup.visible = !model && mode <= 1;
    this.drivelineGroup.visible = !model || mode >= 1;
    this.cabinGroup.visible = mode <= 2;
    m.glass.opacity = ghost ? 0.1 : 0.38;
    if (model) {
      // vue fantôme : tous les matériaux du modèle deviennent translucides ; sans carrosserie : seul l'habitacle du modèle reste
      model.root.visible = mode <= 2;
      for (const mat of model.materials) {
        const b = this.modelBackup.get(mat);
        if (!b || mat === m.glass) continue;
        mat.transparent = ghost ? true : b.transparent;
        mat.opacity = ghost ? 0.13 : b.opacity;
        mat.depthWrite = ghost ? false : b.depthWrite;
        mat.needsUpdate = true;
      }
      model.exterior.forEach((o) => ((o as THREE.Mesh).castShadow = mode === 0));
      model.exterior.forEach((o) => (o.visible = mode <= 1));
    }
  }

  get bodyMode(): BodyMode {
    return this.mode;
  }
}

export { BODY };
