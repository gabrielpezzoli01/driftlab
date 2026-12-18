import * as THREE from 'three';
import type { Vehicle } from '../sim/vehicle';
import { RAD_TO_RPM } from '../sim/math';

/** Combiné d'instruments dessiné sur canvas, alimenté par l'état réel du moteur et des roues. */
export class Cluster {
  readonly canvas = document.createElement('canvas');
  readonly texture: THREE.CanvasTexture;
  private readonly ctx: CanvasRenderingContext2D;

  constructor() {
    this.canvas.width = 1024;
    this.canvas.height = 440;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
  }

  private gauge(cx: number, cy: number, r: number, value: number, max: number, major: number, label: string, redFrom: number, unit: string, big: string): void {
    const c = this.ctx;
    const a0 = Math.PI * 0.8;
    const a1 = Math.PI * 2.2;
    c.save();
    c.fillStyle = '#0a0c10';
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = '#2b3038';
    c.lineWidth = 6;
    c.stroke();
    c.lineWidth = 3;
    const steps = max / (major / 5);
    for (let i = 0; i <= steps; i++) {
      const v = (i * major) / 5;
      const a = a0 + (v / max) * (a1 - a0);
      const isMajor = i % 5 === 0;
      const r0 = r * (isMajor ? 0.78 : 0.86);
      c.strokeStyle = v >= redFrom ? '#ff3b30' : '#e7ecf2';
      c.beginPath();
      c.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      c.lineTo(cx + Math.cos(a) * r * 0.93, cy + Math.sin(a) * r * 0.93);
      c.stroke();
      if (isMajor) {
        c.fillStyle = v >= redFrom ? '#ff3b30' : '#e7ecf2';
        c.font = `bold ${Math.round(r * 0.13)}px Arial`;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(String(label === 'x1000' ? v / 1000 : v), cx + Math.cos(a) * r * 0.64, cy + Math.sin(a) * r * 0.64);
      }
    }
    c.fillStyle = '#9aa4b2';
    c.font = `${Math.round(r * 0.11)}px Arial`;
    c.textAlign = 'center';
    c.fillText(unit, cx, cy + r * 0.34);
    c.fillStyle = '#ffffff';
    c.font = `bold ${Math.round(r * 0.26)}px Arial`;
    c.fillText(big, cx, cy + r * 0.52);
    const a = a0 + Math.min(Math.max(value / max, 0), 1) * (a1 - a0);
    c.strokeStyle = '#ff7a1a';
    c.lineWidth = 6;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(cx - Math.cos(a) * r * 0.12, cy - Math.sin(a) * r * 0.12);
    c.lineTo(cx + Math.cos(a) * r * 0.86, cy + Math.sin(a) * r * 0.86);
    c.stroke();
    c.fillStyle = '#1b1f26';
    c.beginPath();
    c.arc(cx, cy, r * 0.07, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  draw(v: Vehicle): void {
    const c = this.ctx;
    c.fillStyle = '#050608';
    c.fillRect(0, 0, 1024, 440);
    const rpm = v.engine.omega * RAD_TO_RPM;
    const kmh = Math.abs(v.speed) * 3.6;
    this.gauge(250, 220, 200, rpm, 8000, 1000, 'x1000', 7000, 'x1000 tr/min', Math.round(rpm).toString());
    this.gauge(774, 220, 200, kmh, 300, 50, '', 260, 'km/h', Math.round(kmh).toString());
    const g = v.gearbox;
    const label = g.isShifting ? '-' : g.gear === 0 ? 'N' : g.gear === -1 ? 'R' : String(g.gear);
    c.fillStyle = g.grindTimer > 0 ? '#ff3b30' : '#7dffb1';
    c.font = 'bold 120px Arial';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, 512, 190);
    c.font = 'bold 26px Arial';
    c.fillStyle = v.assisted ? '#7db7ff' : '#ffd37d';
    c.fillText(v.assisted ? 'AUTO' : 'MANUEL', 512, 275);
    c.fillStyle = v.engine.running ? '#7dffb1' : '#ff6b5e';
    c.fillText(v.engine.running ? 'MOTEUR' : 'COUPE', 512, 315);
    // jauge d'essence : niveau réel du réservoir
    const fu = v.fuel;
    const frac = Math.min(Math.max(fu.volumeL / fu.spec.capacityL, 0), 1);
    c.fillStyle = '#1b1f26';
    c.fillRect(402, 398, 220, 16);
    c.fillStyle = fu.volumeL < fu.spec.lowFuelL ? '#ff3b30' : '#ffb020';
    c.fillRect(402, 398, 220 * frac, 16);
    c.fillStyle = '#9aa4b2';
    c.font = 'bold 18px Arial';
    c.textAlign = 'left';
    c.fillText('E', 402, 392);
    c.textAlign = 'right';
    c.fillText('F', 622, 392);
    c.textAlign = 'center';
    if (fu.volumeL < fu.spec.lowFuelL) {
      c.fillStyle = Math.floor(Date.now() / 400) % 2 ? '#ff3b30' : '#7a1a14';
      c.fillText('RÉSERVE', 512, 392);
    }
    if (v.engine.fuelCut) {
      c.fillStyle = '#ff3b30';
      c.fillText('LIMITEUR', 512, 355);
    }
    this.texture.needsUpdate = true;
  }
}
