import { clamp, smoothstep } from './math';

export interface AutoInput {
  rawThrottle: number; // 0..1, pédale d'accélérateur du joueur
  rawBrake: number; // 0..1, pédale de frein du joueur
  speed: number; // m/s, signée selon l'axe avant du véhicule
  rpm: number;
  running: boolean;
  gear: number; // rapport engagé (0 = point mort ou synchro en cours)
  targetGear: number; // rapport visé (confond avec gear hors passage)
  isShifting: boolean;
  gearCount: number;
  ratioOf: (gear: number) => number;
  shiftTime: number;
}

export interface AutoOutput {
  /** Engagement souhaité de l'embrayage (0 = libre, 1 = collé). */
  clutchEngagement: number;
  gearRequest: number | null;
  /** Coupure d'allumage pendant le passage de rapport (évite l'emballement à vide). */
  throttleCut: boolean;
  /** Marche arrière sélectionnée : les pédales sont inversées (S accélère, Z/W freine). */
  reverse: boolean;
}

/**
 * Logique de conduite assistée : sélection D/R à l'arrêt, passages de rapports selon régime et charge,
 * embrayage piloté par le régime moteur (décollage progressif, anti-calage). Ne modifie aucune physique.
 */
export class AutoTransmission {
  intent: 'D' | 'R' = 'D';
  private hold = 0;
  private sinceShift = 10;
  private shiftTimer = 0;

  reset(): void {
    this.intent = 'D';
    this.hold = 0;
    this.sinceShift = 10;
    this.shiftTimer = 0;
  }

  update(dt: number, s: AutoInput): AutoOutput {
    this.sinceShift += dt;
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    const out: AutoOutput = { clutchEngagement: 1, gearRequest: null, throttleCut: false, reverse: this.intent === 'R' };

    if (!s.running) {
      this.intent = 'D';
      this.hold = 0;
      if (s.targetGear !== 0) out.gearRequest = 0;
      out.reverse = false;
      return out;
    }

    // bascule D <-> R à l'arrêt : maintenir le frein (D→R) ou l'accélérateur (R→D)
    const still = Math.abs(s.speed) < 1.0;
    const wantsSwitch =
      still &&
      (this.intent === 'D' ? s.rawBrake > 0.5 && s.rawThrottle < 0.1 : s.rawThrottle > 0.5 && s.rawBrake < 0.1);
    if (wantsSwitch) {
      this.hold += dt;
      if (this.hold > 0.35) {
        this.intent = this.intent === 'D' ? 'R' : 'D';
        this.hold = 0;
      }
    } else this.hold = 0;
    out.reverse = this.intent === 'R';

    const throttle = this.intent === 'R' ? s.rawBrake : s.rawThrottle;
    let wanted = s.targetGear;

    if (this.intent === 'R') wanted = -1;
    else if (s.targetGear <= 0) wanted = 1;
    else if (!s.isShifting && this.sinceShift > 0.7) {
      const upRpm = 3200 + 3400 * throttle;
      const downRpm = 1700 + 1100 * throttle;
      const g = s.targetGear;
      if (s.rpm > upRpm && g < s.gearCount) wanted = g + 1;
      else if (s.rpm < downRpm && g > 1) {
        const predicted = (s.rpm * s.ratioOf(g - 1)) / s.ratioOf(g);
        if (predicted < upRpm - 400) wanted = g - 1;
      }
      if (still && throttle < 0.05 && g > 1) wanted = 1;
    }

    if (wanted !== s.targetGear && !s.isShifting && this.sinceShift > 0.25) {
      // pas de marche arrière ni de prise de 1re en roulant vite
      if (!(Math.abs(s.speed) > 3 && (wanted === -1 || (s.targetGear === -1 && wanted === 1)))) {
        out.gearRequest = wanted;
        this.sinceShift = 0;
        this.shiftTimer = s.shiftTime + 0.12;
      }
    }

    if (this.shiftTimer > 0 || s.isShifting) {
      out.clutchEngagement = 0;
      out.throttleCut = true;
      return out;
    }

    if (s.gear === 0) {
      out.clutchEngagement = 1;
    } else {
      const byRpm = clamp((s.rpm - 1100) / 1000, 0, 1);
      const bySpeed = smoothstep(2.5, 7, Math.abs(s.speed));
      out.clutchEngagement = Math.max(byRpm, bySpeed);
    }
    return out;
  }
}
