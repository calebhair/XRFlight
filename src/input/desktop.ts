import type { PilotInput } from '../sim/controls.ts';

const clamp = (v: number, a = -1, b = 1) => Math.min(b, Math.max(a, v));
export const curve = (v: number, dead = 0.08, expo = 0.45) => { const a = Math.max(0, Math.abs(v) - dead) / (1 - dead); return Math.sign(v) * (a * (1 - expo) + a ** 3 * expo); };

export interface Actions { menu(): void; recenter(): void; restart(): void; camera(): void; flaps(d: number): void; assist(): void; flip(i: number): void }

/** Keyboard plus gamepad/HOTAS. Both keep working in VR, so a real stick can be used with a PC headset. */
export class DesktopInput {
  private readonly keys = new Set<string>();
  private readonly prev = new Map<number, boolean[]>();
  private readonly lastThrottle = new Map<number, number>();
  private readonly act: Actions;
  axes = { pitch: 0, roll: 0, yaw: 0 };

  constructor(act: Actions) {
    this.act = act;
    addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^(Arrow|Space|Page)/.test(e.code)) e.preventDefault();
      if (e.repeat) return; this.keys.add(e.code);
      const m: Record<string, () => void> = { Escape: act.menu, KeyM: act.menu, KeyR: act.restart, KeyC: act.camera, KeyF: () => act.flaps(1), KeyV: () => act.flaps(-1), KeyT: act.assist, Home: act.recenter };
      m[e.code]?.(); const n = /^(?:Digit|Numpad)([1-9])$/.exec(e.code); if (n) act.flip(Number(n[1]) - 1);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code)); addEventListener('blur', () => this.keys.clear());
  }

  /** Adds to `p`; the caller has already zeroed the momentary axes. */
  update(dt: number, p: PilotInput) {
    const k = (...c: string[]) => (c.some((x) => this.keys.has(x)) ? 1 : 0), a = this.axes;
    const ease = (cur: number, t: number) => cur + clamp(t - cur, -dt * (t ? 1.7 : 3.2), dt * (t ? 1.7 : 3.2));
    a.pitch = ease(a.pitch, (k('ArrowDown', 'KeyS') - k('ArrowUp', 'KeyW')) * 0.8); a.roll = ease(a.roll, (k('ArrowRight', 'KeyD') - k('ArrowLeft', 'KeyA')) * 0.8); a.yaw = ease(a.yaw, k('KeyE') - k('KeyQ'));
    p.pitch += a.pitch; p.roll += a.roll; p.yaw += a.yaw;
    p.throttle += (k('ShiftLeft', 'ShiftRight', 'PageUp') - k('ControlLeft', 'KeyZ', 'PageDown')) * dt * 0.6;
    p.trim += (k('BracketRight') - k('BracketLeft')) * dt * 0.3; p.brake = Math.max(p.brake, k('KeyB')); p.trigger = Math.max(p.trigger, k('KeyX')); p.fire = Math.max(p.fire, k('Space'));

    for (const g of navigator.getGamepads?.() ?? []) {
      if (!g?.connected) continue;
      const b = g.buttons.map((x) => x.pressed), was = this.prev.get(g.index) ?? b, hit = (i: number) => b[i] && !was[i]; this.prev.set(g.index, b);
      if (g.mapping === 'standard') {
        p.roll += curve(g.axes[2] ?? 0); p.pitch += curve(g.axes[3] ?? 0); p.yaw += curve(g.axes[0] ?? 0); p.throttle -= curve(g.axes[1] ?? 0) * dt * 0.8;
        p.trigger = Math.max(p.trigger, g.buttons[6]?.value ?? 0); p.fire = Math.max(p.fire, g.buttons[7]?.value ?? 0); p.trim += ((b[13] ? 1 : 0) - (b[12] ? 1 : 0)) * dt * 0.3;
        if (hit(0)) this.act.flaps(1); if (hit(1)) this.act.flaps(-1); if (hit(3)) this.act.camera(); if (hit(9)) this.act.menu(); if (hit(8)) this.act.recenter();
      } else if (g.mapping === '' && g.axes.length >= 3) {
        // Typical joystick layout: X roll, Y pitch, then twist (5 or 2) and a throttle slider (6 or 3).
        const big = g.axes.length >= 7; p.roll += curve(g.axes[0], 0.03, 0.3); p.pitch += curve(g.axes[1], 0.03, 0.3); p.yaw += curve(g.axes[big ? 5 : 2] ?? 0, 0.1, 0.4);
        const t = g.axes[big ? 6 : 3], l = this.lastThrottle.get(g.index) ?? t;
        if (t !== undefined) { if (Math.abs(t - l) > 0.01) { p.throttle = (1 - t) / 2; this.lastThrottle.set(g.index, t); } else if (!this.lastThrottle.has(g.index)) this.lastThrottle.set(g.index, t); }
        if (b[0]) p.fire = 1; if (b[4]) p.trigger = 1; if (hit(1)) this.act.recenter(); if (hit(2)) this.act.flaps(1); if (hit(3)) this.act.flaps(-1);
      }
    }
  }
}
