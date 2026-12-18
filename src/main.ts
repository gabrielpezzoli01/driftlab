import * as THREE from 'three';
import { Controls } from './input/controls';
import { CarView, type BodyMode } from './render/carView';
import { CameraRig } from './render/cameras';
import { createMaterials } from './render/materials';
import { exportAdjustments, loadCarModel, type FitTarget } from './render/carModel';
import { GameScene } from './render/scene';
import { ContactShadow } from './render/contactShadow';
import { FuelFx } from './render/fuelFx';
import { PHYSICS_DT, PhysicsWorld } from './sim/world';
import { Vehicle, type DriveInputs } from './sim/vehicle';
import { Hud } from './ui/hud';
import { sportCoupe } from './vehicles/sportCoupe';

const nextFrame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

async function boot(): Promise<void> {
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const loadMsg = document.getElementById('loadmsg')!;
  try {
    const physics = await PhysicsWorld.create();
    const gs = new GameScene(canvas);
    gs.addProps(physics);
    const vehicle = new Vehicle(sportCoupe, physics);
    loadMsg.textContent = 'Génération des pneus, jantes, freins, suspensions, moteur et carrosserie…';
    await nextFrame();
    const mats = createMaterials(gs.renderer.capabilities.getMaxAnisotropy());
    const view = new CarView(vehicle, mats);
    gs.scene.add(view.root);
    const contact = new ContactShadow();
    gs.scene.add(contact.group);
    const fx = new FuelFx(() => gs.renderer.domElement.height);
    gs.scene.add(fx.group);

    const hud = new Hud();
    // modèle 3D optionnel : déposé dans public/models/car (manifest.json + .glb), sinon la carrosserie procédurale reste en place
    const f = vehicle.corners[0];
    const r = vehicle.corners[2];
    const target: FitTarget = {
      wheelbase: sportCoupe.wheelbase,
      frontX: f.x,
      rearX: r.x,
      wheelCenterY: -sportCoupe.cgHeight + (sportCoupe.front.tire.radius + sportCoupe.rear.tire.radius) / 2,
      trackHalf: (sportCoupe.front.trackHalf + sportCoupe.rear.trackHalf) / 2,
      wheelRadius: (sportCoupe.front.tire.radius + sportCoupe.rear.tire.radius) / 2,
      length: sportCoupe.length,
    };
    let modelRes = null as Awaited<ReturnType<typeof loadCarModel>>;
    try {
      loadMsg.textContent = 'Recherche d’un modèle 3D de voiture…';
      modelRes = await loadCarModel(`${import.meta.env.BASE_URL}models/car/`, target, mats);
      if (modelRes) {
        view.attachModel(modelRes);
        const c = modelRes.manifest.credit;
        if (c) hud.setCredit(`« ${c.title ?? 'Modèle 3D'} » par ${c.author ?? '?'} (${c.source ?? ''}), ${c.license ?? ''}. Modifié : recalé, repeint, roues remplacées par les roues simulées.`);
      }
    } catch (err) {
      console.warn('[modèle 3D] échec du chargement, carrosserie procédurale conservée :', err);
    }

    const controls = new Controls();
    const rig = new CameraRig(gs.camera, canvas, controls);
    hud.hideHelpLater(16000);
    canvas.focus();

    // interpolation visuelle entre deux pas physiques (la physique tourne à 240 Hz fixe)
    const prevP = new THREE.Vector3();
    const curP = new THREE.Vector3();
    const prevQ = new THREE.Quaternion();
    const curQ = new THREE.Quaternion();
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const eye = new THREE.Vector3();
    const readBody = (p: THREE.Vector3, q: THREE.Quaternion): void => {
      const t = vehicle.body.translation();
      const r = vehicle.body.rotation();
      p.set(t.x, t.y, t.z);
      q.set(r.x, r.y, r.z, r.w);
    };
    readBody(curP, curQ);
    prevP.copy(curP);
    prevQ.copy(curQ);

    let bodyMode: BodyMode = 0;
    let acc = 0;
    let last = performance.now();

    const frame = (now: number): void => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      const { drive, ui } = controls.update(dt, Math.abs(vehicle.speed));
      if (ui.reset) {
        vehicle.reset(0, 0, 0);
        fx.reset();
      }
      if (ui.camera) rig.next();
      if (ui.bodyMode) {
        bodyMode = ((bodyMode + 1) % 4) as BodyMode;
        view.setBodyMode(bodyMode);
      }
      if (ui.toggleAssist) vehicle.assisted = !vehicle.assisted;
      if (ui.toggleSteerAssist) vehicle.steerAssist = !vehicle.steerAssist;
      if (ui.toggleDebug) hud.toggleDebug();
      if (ui.toggleHelp) hud.toggleHelp();
      if (ui.toggleAbs) vehicle.brakes.absEnabled = !vehicle.brakes.absEnabled;
      if (ui.biasDelta) vehicle.brakes.adjustBias(ui.biasDelta);

      acc += dt;
      let input: DriveInputs = drive;
      let steps = 0;
      while (acc >= PHYSICS_DT && steps < 24) {
        prevP.copy(curP);
        prevQ.copy(curQ);
        vehicle.step(PHYSICS_DT, input);
        physics.step();
        readBody(curP, curQ);
        // les actions ponctuelles (changement de rapport, contact) ne sont appliquées qu'une fois
        input = { ...input, shiftUp: false, shiftDown: false, gearTarget: null, toggleIgnition: false, puncture: false, ignite: false, explode: false };
        acc -= PHYSICS_DT;
        steps++;
      }
      if (steps === 24) acc = 0;
      const alpha = acc / PHYSICS_DT;
      pos.lerpVectors(prevP, curP, alpha);
      quat.slerpQuaternions(prevQ, curQ, alpha);
      view.update(pos, quat);
      contact.update(vehicle, pos, quat);
      gs.syncProps();
      gs.followSun(pos);
      eye.copy(view.eye).applyQuaternion(quat).add(pos);
      for (const ev of vehicle.events.splice(0)) {
        fx.onEvent(ev);
        hud.onFuelEvent(ev);
      }
      fx.update(dt, vehicle, gs.camera);
      rig.shake = fx.shake;
      rig.update(dt, pos, quat, vehicle.ch.vel, eye);
      hud.update(dt, vehicle, rig.name, bodyMode);
      gs.renderer.render(gs.scene, gs.camera);
      requestAnimationFrame(frame);
    };
    (window as unknown as Record<string, unknown>).driftlab = {
      vehicle,
      physics,
      view,
      rig,
      model: modelRes,
      /** Après avoir déplacé model.pivot à la main (ex. driftlab.model.pivot.position.x += 0.02), affiche les valeurs à reporter dans manifest.json. */
      adjustments: () => (modelRes ? exportAdjustments(modelRes) : null),
    };
    document.getElementById('loading')!.classList.add('done');
    requestAnimationFrame(frame);
  } catch (err) {
    console.error(err);
    loadMsg.textContent = `Erreur au démarrage : ${err instanceof Error ? err.message : String(err)}`;
  }
}

void boot();
