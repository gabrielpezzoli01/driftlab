import type { DriveInputs } from '../sim/vehicle';
import { clamp } from '../sim/math';

export interface UiEvents {
  reset: boolean;
  camera: boolean;
  bodyMode: boolean;
  toggleAssist: boolean;
  toggleSteerAssist: boolean;
  toggleDebug: boolean;
  toggleHelp: boolean;
  toggleAbs: boolean;
  /** Variation de la répartition de freinage avant (palonnier) : + vers l'avant, - vers l'arrière. */
  biasDelta: number;
}

/** Clavier AZERTY et QWERTY (ZQSD / WASD + flèches). Les valeurs sont lissées comme une pédale réelle, pas binaires. */
export class Controls {
  private readonly down = new Set<string>();
  private pressed = new Set<string>();
  throttle = 0;
  brake = 0;
  steer = 0;
  clutch = 0;
  handbrake = 0;
  /** Suspend la conduite (ex. caméra libre en cours de déplacement). */
  suppress = false;

  constructor(target: Window = window) {
    const block = new Set(['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' ', 'tab', 'pageup', 'pagedown', 'backspace']);
    target.addEventListener('keydown', (e) => {
      const k = e.key.toLowerCase();
      if (block.has(k)) e.preventDefault();
      if (!e.repeat) this.pressed.add(k).add(e.code);
      this.down.add(k).add(e.code);
    });
    target.addEventListener('keyup', (e) => {
      this.down.delete(e.key.toLowerCase());
      this.down.delete(e.code);
      if (e.key === 'Shift') this.down.delete('shift');
    });
    target.addEventListener('blur', () => this.down.clear());
  }

  private any(...keys: string[]): boolean {
    return keys.some((k) => this.down.has(k));
  }

  private edge(...keys: string[]): boolean {
    return keys.some((k) => this.pressed.has(k));
  }

  /** @param speed vitesse (m/s) pour adoucir le braquage au clavier. */
  update(dt: number, speed: number): { drive: DriveInputs; ui: UiEvents } {
    const drive = !this.suppress;
    const fw = drive && this.any('w', 'z', 'arrowup');
    const bk = drive && this.any('s', 'arrowdown');
    const lf = drive && this.any('a', 'q', 'arrowleft');
    const rt = drive && this.any('d', 'arrowright');
    const slew = (cur: number, target: number, up: number, downRate: number): number => {
      const r = target > cur ? up : downRate;
      return clamp(cur + clamp(target - cur, -r * dt, r * dt), 0, 1);
    };
    this.throttle = slew(this.throttle, fw ? 1 : 0, 3.2, 7);
    this.brake = slew(this.brake, bk ? 1 : 0, 5, 9);
    this.handbrake = slew(this.handbrake, drive && this.any(' ') ? 1 : 0, 14, 10);
    this.clutch = slew(this.clutch, drive && this.any('shift') ? 1 : 0, 7, 2.4);
    const sTarget = (lf ? 1 : 0) - (rt ? 1 : 0);
    const rate = sTarget === 0 || Math.sign(sTarget) !== Math.sign(this.steer) ? 5.5 : 2.7 / (1 + speed / 22);
    this.steer = clamp(this.steer + clamp(sTarget - this.steer, -rate * dt, rate * dt), -1, 1);

    let gearTarget: number | null = null;
    const digits: [string, number][] = [
      ['Digit1', 1],
      ['Digit2', 2],
      ['Digit3', 3],
      ['Digit4', 4],
      ['Digit5', 5],
      ['Digit6', 6],
      ['Numpad1', 1],
      ['Numpad2', 2],
      ['Numpad3', 3],
      ['Numpad4', 4],
      ['Numpad5', 5],
      ['Numpad6', 6],
    ];
    for (const [code, g] of digits) if (this.edge(code)) gearTarget = g;
    if (this.edge('n')) gearTarget = 0;
    if (this.edge('v')) gearTarget = -1;

    const out = {
      drive: {
        throttle: this.throttle,
        brake: this.brake,
        handbrake: this.handbrake,
        steer: this.steer,
        clutch: this.clutch,
        shiftUp: this.edge('e', 'pageup'),
        shiftDown: this.edge('f', 'pagedown'),
        gearTarget,
        toggleIgnition: this.edge('i'),
        refuel: drive && this.any('p'),
        puncture: drive && this.edge('l'),
        ignite: drive && this.edge('o'),
        explode: drive && this.edge('backspace'),
      } as DriveInputs,
      ui: {
        reset: this.edge('r'),
        camera: this.edge('c'),
        bodyMode: this.edge('x'),
        toggleAssist: this.edge('t'),
        toggleSteerAssist: this.edge('h'),
        toggleDebug: this.edge('g'),
        toggleHelp: this.edge('k'),
        toggleAbs: this.edge('b'),
        biasDelta: (this.edge('BracketRight', 'NumpadAdd') ? 0.01 : 0) - (this.edge('BracketLeft', 'NumpadSubtract') ? 0.01 : 0),
      } as UiEvents,
    };
    this.pressed = new Set();
    return out;
  }

  isDown(key: string): boolean {
    return this.down.has(key);
  }
}
