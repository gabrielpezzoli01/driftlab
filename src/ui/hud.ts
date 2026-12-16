import { RAD_TO_RPM } from '../sim/math';
import type { Vehicle } from '../sim/vehicle';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Affichage tête haute et panneau de télémétrie (valeurs lues directement dans l'état de la simulation). */
export class Hud {
  private readonly el = {
    spd: $('spd'),
    gear: $('gear'),
    rpmFill: $('rpmfill'),
    rpmText: $('rpmtext'),
    clutch: $('p-clutch'),
    brake: $('p-brake'),
    throttle: $('p-throttle'),
    status: $('status'),
    msg: $('msg'),
    debug: $('debug'),
    help: $('help'),
    cam: $('camname'),
    credit: $('credit'),
  };
  private acc = 0;
  private fps = 60;
  debugOn = false;

  /** Mention de crédit (licence CC BY) affichée en permanence. */
  setCredit(text: string): void {
    this.el.credit.textContent = text;
    this.el.credit.style.display = 'block';
  }

  toggleDebug(): void {
    this.debugOn = !this.debugOn;
    this.el.debug.style.display = this.debugOn ? 'block' : 'none';
  }

  toggleHelp(): void {
    this.el.help.classList.toggle('hidden');
  }

  hideHelpLater(ms: number): void {
    window.setTimeout(() => this.el.help.classList.add('hidden'), ms);
  }

  update(dt: number, v: Vehicle, cameraName: string, bodyMode: number): void {
    this.fps += (1 / Math.max(dt, 1e-3) - this.fps) * 0.05;
    this.acc += dt;
    if (this.acc < 0.05) return;
    this.acc = 0;
    const e = v.engine;
    const rpm = e.omega * RAD_TO_RPM;
    this.el.spd.textContent = Math.round(Math.abs(v.speed) * 3.6).toString();
    const g = v.gearbox;
    this.el.gear.textContent = g.isShifting ? '·' : g.gear === 0 ? 'N' : g.gear === -1 ? 'R' : String(g.gear);
    this.el.gear.classList.toggle('grind', g.grindTimer > 0);
    this.el.rpmFill.style.width = `${Math.min(rpm / 8000, 1) * 100}%`;
    this.el.rpmFill.classList.toggle('red', rpm > 7000);
    this.el.rpmText.textContent = `${Math.round(rpm)} tr/min`;
    this.el.clutch.style.height = `${v.clutch.pedal * 100}%`;
    this.el.brake.style.height = `${v.brakeEff * 100}%`;
    this.el.throttle.style.height = `${v.throttleEff * 100}%`;
    const modes = ['carrosserie', 'fantôme', 'sans carrosserie', 'mécanique'];
    this.el.status.textContent = `${v.assisted ? 'AUTO' : 'MANUEL'} · direction ${v.steerAssist ? 'assistée' : 'brute'} · vue ${modes[bodyMode]} · ${cameraName}`;
    let msg = '';
    if (!e.ignition) msg = 'Moteur coupé — appuyez sur I pour démarrer';
    else if (e.starter) msg = 'Démarreur…';
    else if (!e.running) msg = 'Moteur calé — appuyez sur I (deux fois : coupe puis redémarre)';
    else if (g.grindTimer > 0) msg = 'Craquement ! Enfoncez l’embrayage (Maj) avant de changer de rapport';
    else if (e.fuelCut) msg = 'Limiteur de régime';
    else if (v.auto.intent === 'R' && v.assisted) msg = 'Marche arrière : S accélère, Z/W freine';
    this.el.msg.textContent = msg;
    if (this.debugOn) this.el.debug.textContent = this.telemetry(v);
  }

  private telemetry(v: Vehicle): string {
    const e = v.engine;
    const lines: string[] = [];
    lines.push(`IPS ${this.fps.toFixed(0)}   vitesse ${(v.speed * 3.6).toFixed(1)} km/h`);
    lines.push(`moteur  ${(e.omega * RAD_TO_RPM).toFixed(0)} tr/min  couple net ${e.netTorque.toFixed(0)} N·m  charge ${(e.load * 100).toFixed(0)} %`);
    lines.push(`embrayage ${(v.clutch.engagement() * 100).toFixed(0)} % collé  couple transmis ${v.clutchTorque.toFixed(0)} N·m  rapport ${v.gearbox.ratio.toFixed(2)} (total ${v.gearbox.total.toFixed(2)})`);
    lines.push(`arbre primaire ${(v.inputOmega * RAD_TO_RPM).toFixed(0)} tr/min   arbre de transmission ${(v.gearbox.finalRatio * 0.5 * (v.corners[2].omega + v.corners[3].omega) * RAD_TO_RPM).toFixed(0)} tr/min`);
    lines.push('');
    lines.push('roue   Fz(N)  glis.long  dérive(°)  course(mm)  disque(°C)  ω(rad/s)');
    for (const c of v.corners)
      lines.push(`${c.cfg.id}   ${c.fn.toFixed(0).padStart(6)}  ${c.slipRatio.toFixed(3).padStart(8)}  ${((c.slipAngle * 180) / Math.PI).toFixed(1).padStart(8)}  ${(c.z * 1000).toFixed(0).padStart(9)}  ${c.temp.toFixed(0).padStart(9)}  ${c.omega.toFixed(1).padStart(8)}`);
    return lines.join('\n');
  }
}
