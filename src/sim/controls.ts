import type { Aircraft } from './aircraft.ts';

/** What the pilot asks for, whichever device it came from. All axes -1..1 (throttle, brake 0..1). */
export interface PilotInput {
  pitch: number; roll: number; yaw: number; throttle: number; brake: number; flapNotch: number; trim: number;
}
export const newPilotInput = (): PilotInput => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0, flapNotch: 0, trim: 0 });
const clamp = (v: number, a = -1, b = 1) => Math.min(b, Math.max(a, v));

/** Trim setting for roughly level hands-off flight at an indicated airspeed (m/s), flaps up. */
export const trimForSpeed = (ias: number) => clamp(1528 / (ias * ias) - 0.755, -0.8, 0.5);

/**
 * Turns pilot input into surface positions.
 * Assist on: stick commands pitch/roll *rate*, attitude is held when released, rudder is coordinated
 * and angle of attack is limited. Assist off: direct linkage with trim and speed-dependent stick weight.
 */
export class ControlSystem {
  assist = true;
  private pitchI = 0;
  private rollI = 0;
  private neutral = 0;
  private gamma = 0;
  private hold = 0;
  private bankRef = 0;
  private track = 0;
  private trackI = 0;

  reset(elevator = 0) { this.pitchI = elevator; this.rollI = 0; this.neutral = 0; this.trackI = 0; }

  update(dt: number, ac: Aircraft, p: PilotInput) {
    const s = ac.surf, att = ac.attitude();
    s.throttle = clamp(p.throttle, 0, 1);
    s.brake = clamp(p.brake, 0, 1);
    const flapTarget = p.flapNotch / 2;
    s.flaps += clamp(flapTarget - s.flaps, -dt * 0.3, dt * 0.3);

    const V = Math.max(20, ac.ias), q = (55 / V) ** 2; // authority schedule, 1 at ~107 kt
    let el: number, ai: number, ru = p.yaw;
    const flying = !ac.onGround && ac.ias > 12;
    if (this.assist && flying) {
      const cb = Math.cos(att.bank);
      // Pitch rate needed to sustain a level turn at this bank, faded out past ~70 degrees.
      const tb = clamp(att.bank, -1.2, 1.2), fade = clamp((1.5 - Math.abs(att.bank)) / 0.3, 0, 1);
      const turn = cb > 0 ? (9.81 / Math.max(25, ac.airspeed)) * Math.sin(tb) * Math.tan(tb) * Math.cos(att.pitch) * fade : 0;
      let qc = p.pitch * Math.min(0.75, 0.16 + ac.ias * 0.0075) + turn;
      // Hands off: capture and hold the flight path, so letting go never means losing altitude.
      const path = Math.asin(clamp(ac.vel.y / Math.max(10, ac.vel.length())));
      if (Math.abs(p.pitch) > 0.04 || Math.abs(att.bank) > 1.15) this.neutral = 0;
      else if ((this.neutral += dt) < 0.4) this.gamma = path;
      else {
        if (Math.abs(this.gamma) < 0.02) this.gamma *= 1 - Math.min(1, dt);
        qc += clamp((this.gamma - path) * 1.1, -0.25, 0.25);
      }
      const limit = 0.2 - ac.surf.flaps * 0.05;
      qc = Math.min(qc, (limit - ac.alpha) * 4);
      // Run out of energy with the nose high and it lowers itself before the wing lets go.
      if (ac.ias < 40) qc = Math.min(qc, (ac.ias - 33) * 0.04 + (0.28 - att.pitch) * 1.6);
      qc = clamp(qc, -0.7, (5.8 * 9.81) / Math.max(30, ac.airspeed));
      const e = qc - ac.omega.x;
      this.pitchI = clamp(this.pitchI + e * dt * 1.9 * q, -0.9, 0.9);
      el = this.pitchI + e * 1.15 * q;

      let pc = p.roll * 2.1;
      if (Math.abs(p.roll) > 0.04) this.hold = 0;
      else if ((this.hold += dt) < 0.35) this.bankRef = att.bank;
      else {
        if (Math.abs(this.bankRef) < 0.14) this.bankRef = 0;
        pc = Math.abs(att.bank - this.bankRef) < 1.5 ? clamp((this.bankRef - att.bank) * 1.3, -0.5, 0.5) : 0;
      }
      const re = pc + ac.omega.z;
      this.rollI = this.hold ? clamp(this.rollI + re * dt * 0.4 * q, -0.15, 0.15) : 0;
      ai = re * 0.32 * q + p.roll * 0.2 * Math.sqrt(q) + this.rollI;
      ru += clamp(ac.beta * 3.2 + (ac.omega.y + (9.81 / Math.max(25, ac.airspeed)) * Math.sin(att.bank)) * 0.5, -0.6, 0.6);
    } else {
      const weight = clamp(Math.sqrt(q) * 1.15, 0.3, 1);
      el = p.pitch * weight + p.trim * 0.5;
      ai = p.roll * clamp(Math.sqrt(q) * 1.3, 0.45, 1);
      this.pitchI = clamp(el, -0.4, 0.4); this.rollI = 0;
      if (this.assist && ac.onGround) {
        // Hold the runway heading against wind and torque until the pilot steers.
        if (Math.abs(p.yaw) > 0.04 || ac.groundSpeed < 1.5) this.track = att.heading;
        const off = Math.atan2(Math.sin(this.track - att.heading), Math.cos(this.track - att.heading));
        if (Math.abs(p.yaw) <= 0.04) { this.trackI = clamp(this.trackI + off * dt * 1.5, -0.4, 0.4); ru += clamp(off * 5 + this.trackI + ac.omega.y * 1.4, -0.9, 0.9); } else this.trackI = 0;
        ai += clamp(-att.bank * 1.5, -0.4, 0.4);
      }
    }
    const rate = dt * 7;
    s.elevator += clamp(clamp(el) - s.elevator, -rate, rate);
    s.aileron += clamp(clamp(ai) - s.aileron, -rate, rate);
    s.rudder += clamp(clamp(ru) - s.rudder, -rate, rate);
  }
}
