import type { Aircraft } from './aircraft.ts';
import type { PlaneSpec } from './planes.ts';

/** What the pilot asks for, whichever device it came from. All axes -1..1 (throttle, brake 0..1). */
export interface PilotInput {
  pitch: number; roll: number; yaw: number; throttle: number; brake: number; flapNotch: number; trim: number;
  /** Throttle-hand trigger, 0..1. resolveTrigger() turns it into boost or brake. */
  trigger: number; boost: number;
  /** Gun trigger, 0..1. */
  fire: number;
}
export const newPilotInput = (): PilotInput => ({ pitch: 0, roll: 0, yaw: 0, throttle: 0, brake: 0, flapNotch: 0, trim: 0, trigger: 0, boost: 0, fire: 0 });
const clamp = (v: number, a = -1, b = 1) => Math.min(b, Math.max(a, v));

/** How stick movement maps to command. `expo` softens small movements; the gains set how much a full deflection asks for. */
export const STEERING = {
  gentle: { name: 'Gentle', expo: 0.65, pitch: 0.75, roll: 0.5 },
  normal: { name: 'Normal', expo: 0.45, pitch: 0.9, roll: 0.7 },
  sharp: { name: 'Sharp', expo: 0, pitch: 1, roll: 1 },
};
export type SteeringId = keyof typeof STEERING;

/** One trigger, two jobs: boost with the throttle past half (if the aircraft has one), brakes otherwise. */
export function resolveTrigger(p: PilotInput, spec: PlaneSpec) {
  if (spec.engine.boost && p.throttle > 0.5) p.boost = p.trigger; else { p.boost = 0; p.brake = Math.max(p.brake, p.trigger); }
}

/** Trim setting for roughly level hands-off flight at an indicated airspeed (m/s), flaps up. */
export function trimForSpeed(ias: number, spec: PlaneSpec) {
  if (spec.id === 'trainer') return clamp(1528 / (ias * ias) - 0.755, -0.8, 0.5); // fitted
  // Others: balance the wing's moment about the centre of gravity with the tail.
  const q = 0.6125 * ias * ias, W = spec.mass * 9.81, inc = (spec.wing.incidence * Math.PI) / 180, a = W / (q * spec.wing.area * 4.6) - inc;
  const tail = (W * 0.17) / (spec.tail.arm * q * spec.tail.area * 3.7), down = 0.33 * (a + spec.wing.incidence / 60);
  return clamp(((a - down - 0.0017 - tail) / 0.2094) * 2, -1, 1);
}

/**
 * Turns pilot input into surface positions.
 * Assist on: stick commands pitch/roll *rate*, attitude is held when released, rudder is coordinated
 * and angle of attack is limited. Assist off: direct linkage with trim and speed-dependent stick weight.
 */
export class ControlSystem {
  assist = true;
  steering = STEERING.sharp;
  private pitchI = 0;
  private rollI = 0;
  private neutral = 0;
  private gamma = 0;
  private hold = 0;
  private bankRef = 0;
  private track = 0;
  private trackI = 0;

  /** `level` is for starting in the air: hold level flight at once instead of capturing whatever path the first moments settle on. */
  reset(elevator = 0, level = false) { this.pitchI = elevator; this.rollI = 0; this.neutral = level ? 1 : 0; this.gamma = 0; this.trackI = 0; }

  update(dt: number, ac: Aircraft, p: PilotInput) {
    const s = ac.surf, att = ac.attitude(), spec = ac.spec, S = this.steering;
    const soft = (v: number) => v * (1 - S.expo) + v ** 3 * S.expo, pitch = soft(p.pitch) * S.pitch, roll = soft(p.roll) * S.roll, yaw = soft(p.yaw);
    s.throttle = clamp(p.throttle, 0, 1);
    s.brake = clamp(p.brake, 0, 1);
    s.boost = clamp(p.boost, 0, 1);
    if (ac.ias > spec.flapMax) p.flapNotch = 0;
    const flapTarget = p.flapNotch / 2;
    s.flaps += clamp(flapTarget - s.flaps, -dt * 0.3, dt * 0.3);

    const V = Math.max(20, ac.ias), q = (spec.auth / V) ** 2; // authority schedule, 1 at spec.auth
    const perG = 9.81 / Math.max(30, ac.airspeed);         // pitch rate that adds 1 g
    let el: number, ai: number, ru = yaw;
    const flying = !ac.onGround && ac.ias > 12;
    if (this.assist && flying) {
      const cb = Math.cos(att.bank);
      // Pitch rate needed to sustain a level turn at this bank, faded out past ~70 degrees.
      const tb = clamp(att.bank, -1.2, 1.2), fade = clamp((1.5 - Math.abs(att.bank)) / 0.3, 0, 1);
      const turn = cb > 0 ? (9.81 / Math.max(25, ac.airspeed)) * Math.sin(tb) * Math.tan(tb) * Math.cos(att.pitch) * fade : 0;
      let qc = pitch * Math.min(0.75, 0.16 + ac.ias * 0.0075, spec.gMax * perG) + turn;
      // Hands off: capture and hold the flight path, so letting go never means losing altitude.
      const path = Math.asin(clamp(ac.vel.y / Math.max(10, ac.vel.length())));
      if (Math.abs(pitch) > 0.04 || Math.abs(att.bank) > 1.15) this.neutral = 0;
      else if ((this.neutral += dt) < 0.4) this.gamma = path;
      else {
        if (Math.abs(this.gamma) < 0.02) this.gamma *= 1 - Math.min(1, dt);
        qc += clamp((this.gamma - path) * 1.1, -Math.min(0.25, 2 * perG), Math.min(0.25, 2 * perG));
      }
      const limit = 0.2 + (3.6 - spec.wing.incidence) * 0.01745 - ac.surf.flaps * 0.05;
      qc = Math.min(qc, (limit - ac.alpha) * 4);
      // Run out of energy with the nose high and it lowers itself before the wing lets go.
      const eq = (ac.ias * 40) / spec.slow;
      if (eq < 40) qc = Math.min(qc, (eq - 33) * 0.04 + (0.28 - att.pitch) * 1.6);
      qc = clamp(qc, -Math.min(0.7, spec.gPush * perG), spec.gMax * perG);
      const e = qc - ac.omega.x;
      this.pitchI = clamp(this.pitchI + e * dt * 1.9 * q, -0.9, 0.9);
      el = this.pitchI + e * 1.15 * q;

      let pc = roll * spec.rollRate;
      if (Math.abs(roll) > 0.04) this.hold = 0;
      else if ((this.hold += dt) < 0.35) this.bankRef = att.bank;
      else {
        if (Math.abs(this.bankRef) < 0.14) this.bankRef = 0;
        pc = Math.abs(att.bank - this.bankRef) < 1.5 ? clamp((this.bankRef - att.bank) * 1.3, -0.5, 0.5) : 0;
      }
      const re = pc + ac.omega.z;
      this.rollI = this.hold ? clamp(this.rollI + re * dt * 0.4 * q, -0.15, 0.15) : 0;
      ai = re * 0.32 * q + roll * 0.2 * Math.sqrt(q) + this.rollI;
      ru += clamp(ac.beta * 3.2 + (ac.omega.y + (9.81 / Math.max(25, ac.airspeed)) * Math.sin(att.bank)) * 0.5 * Math.min(1, 2 * q), -0.6, 0.6);
    } else {
      const weight = clamp(Math.sqrt(q) * 1.15, 0.15, 1);
      el = pitch * weight + p.trim * 0.5;
      ai = roll * clamp(Math.sqrt(q) * 1.3, 0.3, 1);
      this.pitchI = clamp(el, -0.4, 0.4); this.rollI = 0;
      if (this.assist && ac.onGround) {
        // Hold the runway heading against wind and torque until the pilot steers.
        if (Math.abs(yaw) > 0.04 || ac.groundSpeed < 1.5) this.track = att.heading;
        const off = Math.atan2(Math.sin(this.track - att.heading), Math.cos(this.track - att.heading));
        if (Math.abs(yaw) <= 0.04) { this.trackI = clamp(this.trackI + off * dt * 1.5, -0.4, 0.4); ru += clamp(off * 5 + this.trackI + ac.omega.y * 1.4, -0.9, 0.9); } else this.trackI = 0;
        ai += clamp(-att.bank * 1.5, -0.4, 0.4);
      }
    }
    const rate = dt * 7;
    s.elevator += clamp(clamp(el) - s.elevator, -rate, rate);
    s.aileron += clamp(clamp(ai) - s.aileron, -rate, rate);
    s.rudder += clamp(clamp(ru) - s.rudder, -rate, rate);
  }
}
