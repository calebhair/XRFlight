import { Quaternion, Vector3 } from 'three';
import { PLANES, type PlaneSpec } from './planes.ts';

/**
 * 6-DOF flight model, configured by a PlaneSpec. Aerodynamics are evaluated per surface from the
 * local airflow (including rotation), so roll damping, adverse yaw, stalls and wing drop emerge.
 * Body axes: +x right, +y up, -z forward. Origin is the centre of gravity.
 */
export interface Ground {
  height(x: number, z: number): number;
  normal(x: number, z: number, out: Vector3): Vector3;
  isWater(x: number, z: number): boolean;
}
export interface Surfaces { elevator: number; aileron: number; rudder: number; throttle: number; flaps: number; brake: number; boost: number }

const DEG = Math.PI / 180;
const WING_SLOPE = 4.6;
const WING_AC_Z = -0.17;

/** Lift curve valid through 360 degrees: linear, then a soft stall into a flat plate. */
function liftCoef(alpha: number, slope: number, stall: number) {
  const s = 1 / (1 + Math.exp((Math.abs(alpha) - stall) * 38));
  return s * slope * alpha + (1 - s) * 1.05 * Math.sin(2 * alpha);
}

export class Aircraft {
  readonly pos = new Vector3();
  readonly vel = new Vector3();
  readonly quat = new Quaternion();
  /** Body-axis angular velocity: +x pitch up, +y yaw left, +z roll left. */
  readonly omega = new Vector3();
  readonly wind = new Vector3();
  readonly surf: Surfaces = { elevator: 0, aileron: 0, rudder: 0, throttle: 0, flaps: 0, brake: 0, boost: 0 };
  spec: PlaneSpec = PLANES.trainer;
  /** 1 = gear down, 0 = up. `boost` is the smoothed extra-thrust level, 0..1. */
  gear = 1; boost = 0; mach = 0;

  power = 0; rpm = 700; airspeed = 0; ias = 0; alpha = 0; beta = 0; gLoad = 1; slip = 0;
  stall = 0; onGround = false; groundSpeed = 0; touchdown = 0; crashed: string | null = null;
  readonly wheelTravel = [0, 0, 0];
  turbulence = 0.35;

  private readonly ground: Ground;
  private t = 0;
  private acc = 0;
  private readonly f = new Vector3(); private readonly m = new Vector3();
  private readonly v = new Vector3(); private readonly va = new Vector3(); private readonly r = new Vector3();
  private readonly a = new Vector3(); private readonly b = new Vector3(); private readonly n = new Vector3();
  private readonly fw = new Vector3(); private readonly iq = new Quaternion(); private readonly dq = new Quaternion();

  constructor(ground: Ground) { this.ground = ground; }

  reset(x: number, y: number, z: number, headingDeg: number, speed: number, pitchDeg = 0) {
    this.quat.setFromAxisAngle(this.a.set(0, 1, 0), -headingDeg * DEG);
    this.dq.setFromAxisAngle(this.a.set(1, 0, 0), pitchDeg * DEG);
    this.quat.multiply(this.dq);
    this.pos.set(x, y, z);
    this.vel.set(Math.sin(headingDeg * DEG), 0, -Math.cos(headingDeg * DEG)).multiplyScalar(speed);
    this.omega.set(0, 0, 0);
    this.crashed = null; this.touchdown = 0; this.acc = 0; this.stall = 0; this.gLoad = 1; this.slip = 0;
    this.boost = 0; this.gear = speed > this.spec.gearSpeed ? 0 : 1;
  }

  update(dt: number) {
    const h = 1 / 240;
    this.acc = Math.min(this.acc + dt, 0.1);
    this.touchdown = 0;
    while (this.acc >= h && !this.crashed) { this.step(h); this.acc -= h; }
  }

  private addForce(fx: number, fy: number, fz: number, r: Vector3) {
    this.f.x += fx; this.f.y += fy; this.f.z += fz;
    this.m.x += r.y * fz - r.z * fy; this.m.y += r.z * fx - r.x * fz; this.m.z += r.x * fy - r.y * fx;
  }

  /** Air-relative velocity of a body point. */
  private local(x: number, y: number, z: number) {
    this.r.set(x, y, z);
    return this.va.copy(this.omega).cross(this.r).add(this.v);
  }

  private step(h: number) {
    const s = this.surf, spec = this.spec, E = spec.engine, W = spec.wing, MASS = spec.mass, I = spec.inertia;
    this.t += h;
    this.iq.copy(this.quat).conjugate();
    const rho = 1.225 * Math.pow(Math.max(0.3, 1 - 2.2558e-5 * Math.max(0, this.pos.y)), 4.2559);
    this.v.copy(this.vel).sub(this.wind).applyQuaternion(this.iq);
    const agl = this.pos.y - this.ground.height(this.pos.x, this.pos.z);

    // Light convective turbulence, fading out near the ground.
    const g = this.turbulence * Math.min(1, Math.max(0, (agl - 15) / 250)), t = this.t;
    this.v.y -= g * (Math.sin(t * 1.3) + Math.sin(t * 2.9 + 1) * 0.6 + Math.sin(t * 0.37) * 1.4) * 0.5;
    this.v.x -= g * (Math.sin(t * 1.7 + 2) + Math.sin(t * 0.6) * 1.2) * 0.35;

    const speed = this.v.length(), u = Math.max(1, -this.v.z);
    this.airspeed = speed; this.mach = speed / (340.3 - 0.0039 * Math.max(0, Math.min(11000, this.pos.y))); this.ias = speed * Math.sqrt(rho / 1.225);
    this.alpha = Math.atan2(-this.v.y, u); this.beta = Math.atan2(this.v.x, u);
    this.f.set(0, 0, 0); this.m.set(0, 0, 0);

    // Engine: constant-speed propeller or turbojet, with an optional boost.
    this.power += (s.throttle - this.power) * h / E.spool;
    this.boost += (s.boost * this.power - this.boost) * h / 0.25;
    const air = 0.25 + 0.75 * (rho / 1.225);
    const target = 700 + 2000 * Math.pow(this.power, 0.55);
    this.rpm += (target - this.rpm) * h / 0.35;
    const out = this.power * E.output * air * (1 + E.boost * this.boost);
    const thrust = (E.kind === 'jet' ? out : out / Math.sqrt(speed * speed + E.v0 * E.v0)) + E.idle - (1 - this.power) * 0.07 * 0.5 * rho * speed * speed;
    this.addForce(0, 0, -thrust, this.r.set(0, 0.02, -2.2));
    this.m.z += this.power * E.torque * air;             // torque reaction rolls left
    this.m.y += this.power * E.pFactor * air * Math.max(-0.2, Math.min(0.3, this.alpha)); // P-factor
    const wash = E.kind === 'jet' ? 0 : Math.max(0, thrust) / (0.5 * rho * E.disc);

    // Wing panels: outer panels carry ailerons, inner panels carry flaps.
    const ge = 1 - 0.45 * Math.exp(-Math.max(0, agl - 0.7) / 1.8);
    let stallSum = 0, wingAlpha = 0;
    for (let i = 0; i < 4; i++) {
      const side = i < 2 ? -1 : 1, outer = i === 0 || i === 3;
      const v = this.local(side * (outer ? W.outer : W.inner), -0.25, WING_AC_Z), uu = Math.max(0.5, -v.z);
      const geo = Math.atan2(-v.y, -v.z) + side * 0.075 * (v.x / Math.max(8, uu));
      const ail = outer ? -side * s.aileron * 20 * DEG : 0;
      const flap = outer ? 0 : s.flaps;
      const eff = geo + W.incidence * DEG + ail * 0.42 + flap * 8.5 * DEG;
      const stall = (outer ? 18.8 : 17.2) * DEG + flap * 4 * DEG;
      const cl = liftCoef(eff, WING_SLOPE, stall);
      const sep = Math.pow(Math.sin(Math.min(Math.PI / 2, Math.max(0, Math.abs(eff) - stall * 0.92))), 1.2);
      const cd = 0.0085 + W.k * ge * Math.min(cl * cl, 2.6) + flap * 0.045 + Math.abs(ail) * 0.02 + sep * 1.7;
      const q = 0.5 * rho * (v.y * v.y + v.z * v.z) * W.area / 4, inv = 1 / Math.max(0.5, Math.hypot(v.y, v.z));
      const L = q * cl, D = q * cd;
      this.addForce(-v.x * inv * D * 0.2, (-v.z * L - v.y * D) * inv, (v.y * L - v.z * D) * inv, this.r);
      stallSum += Math.min(1, Math.max(0, (Math.abs(eff) - stall * 0.9) / (4 * DEG))); wingAlpha += geo / 4;
    }
    // Buffet/stall warning only means something with real airflow.
    this.stall = speed > 14 && agl > 1.6 ? stallSum / 4 : 0;

    // Horizontal tail sees wing downwash and propwash.
    {
      const v = this.local(0, 0.15, spec.tail.arm), vz = -v.z, q = 0.5 * rho * (v.y * v.y + vz * vz + wash * 0.55);
      const down = 0.33 * Math.max(-0.35, Math.min(0.35, wingAlpha + W.incidence / 60));
      const a = Math.atan2(-v.y, vz) - down - 0.1 * DEG - s.elevator * 24 * DEG * 0.5;
      const cl = liftCoef(a, 3.7, 20 * DEG), cd = 0.01 + 0.1 * cl * cl, inv = 1 / Math.max(0.5, Math.hypot(v.y, vz));
      const L = q * spec.tail.area * cl, D = q * spec.tail.area * cd;
      this.addForce(0, (vz * L - v.y * D) * inv, (v.y * L + vz * D) * inv, this.r);
    }
    // Fin and rudder.
    {
      const v = this.local(0, 0.65, spec.fin.arm), vz = -v.z, q = 0.5 * rho * (v.x * v.x + vz * vz + wash * 0.55);
      const a = Math.atan2(-v.x, vz) - s.rudder * 25 * DEG * 0.5;
      const cl = liftCoef(a, 2.9, 22 * DEG), inv = 1 / Math.max(0.5, Math.hypot(v.x, vz));
      const L = q * spec.fin.area * cl, D = q * spec.fin.area * (0.01 + 0.12 * cl * cl);
      this.addForce((vz * L - v.x * D) * inv, 0, (v.x * L + vz * D) * inv, this.r);
    }
    // Fuselage, gear and cooling drag, plus side area.
    {
      const q = 0.5 * rho * speed;
      // Gear follows airspeed; the airbrake only works off the ground; drag climbs steeply past the speed of sound.
      const down = this.gear < 0.5 ? this.ias < spec.gearSpeed * 0.94 : this.onGround || this.ias < spec.gearSpeed;
      this.gear = Math.max(0, Math.min(1, this.gear + (down ? h : -h) / 1.4));
      const cda = (spec.drag + spec.gearDrag * this.gear + (this.onGround ? 0 : spec.airbrake * s.brake)) * (1 + Math.max(0, (this.mach - 1) / 0.12) ** 2);
      this.r.set(0, 0, -0.25);
      this.addForce(-q * this.v.x * 2.4, -q * this.v.y * 1.6, -q * this.v.z * cda, this.r);
    }
    const side = this.f.x, lift = this.f.y;

    // Undercarriage: spring-damper struts with saturating tyre friction, in world axes.
    this.fw.copy(this.f).applyQuaternion(this.quat);
    let contact = false;
    for (let i = 0; i < 3; i++) {
      if (this.gear < 0.5) { this.wheelTravel[i] = 0; continue; }
      const w = spec.wheels[i];
      const p = this.a.copy(w.pos).applyQuaternion(this.quat).add(this.pos);
      const pen = this.ground.height(p.x, p.z) - p.y;
      this.wheelTravel[i] = Math.max(0, Math.min(0.2, pen));
      if (pen <= 0) continue;
      contact = true;
      const n = this.ground.normal(p.x, p.z, this.n);
      const vp = this.b.copy(this.omega).cross(w.pos).applyQuaternion(this.quat).add(this.vel);
      const vn = vp.dot(n);
      if (vn < -5.5) this.crashed = 'Hard impact';
      if (!this.onGround && vn < -0.25) this.touchdown = Math.max(this.touchdown, -vn);
      const N = Math.max(0, w.k * pen - w.c * vn);
      const steer = w.steer ? -s.rudder * 0.42 / (1 + this.groundSpeed * 0.09) : 0;
      const fwd = this.r.set(Math.sin(-steer), 0, -Math.cos(steer)).applyQuaternion(this.quat);
      fwd.addScaledVector(n, -fwd.dot(n)).normalize();
      const lat = this.va.copy(fwd).cross(n);
      const vf = vp.dot(fwd), vl = vp.dot(lat);
      const Fl = -0.8 * N * Math.tanh(vl / 0.35);
      const Ff = -N * (0.018 * Math.tanh(vf / 0.2) + (w.brake ? 0.5 * s.brake * Math.tanh(vf / 0.15) : 0));
      const F = fwd.multiplyScalar(Ff).addScaledVector(lat, Fl).addScaledVector(n, N);
      this.fw.add(F);
      F.applyQuaternion(this.iq);
      this.m.add(this.va.copy(w.pos).cross(F));
    }
    this.onGround = contact;
    for (const c of spec.hull) {
      const p = this.a.copy(c).applyQuaternion(this.quat).add(this.pos);
      if (p.y < this.ground.height(p.x, p.z)) this.crashed ??= 'Airframe struck the ground';
    }
    if (contact && this.ground.isWater(this.pos.x, this.pos.z)) this.crashed ??= 'Ditched in the sea';

    // Load factor and slip ball as felt by the pilot.
    const gy = contact ? this.a.copy(this.fw).applyQuaternion(this.iq).y : lift;
    this.gLoad += (gy / (MASS * 9.81) - this.gLoad) * Math.min(1, h * 8);
    this.slip += (side / (MASS * 9.81) - this.slip) * Math.min(1, h * 4);

    // Semi-implicit Euler with gyroscopic coupling.
    this.vel.addScaledVector(this.fw, h / MASS); this.vel.y -= 9.81 * h;
    this.pos.addScaledVector(this.vel, h);
    const o = this.omega, m = this.m;
    const dx = (m.x - (I.z - I.y) * o.y * o.z) / I.x, dy = (m.y - (I.x - I.z) * o.z * o.x) / I.y, dz = (m.z - (I.y - I.x) * o.x * o.y) / I.z;
    o.x += dx * h; o.y += dy * h; o.z += dz * h;
    const w = o.length();
    if (w > 1e-6) this.quat.multiply(this.dq.setFromAxisAngle(this.a.copy(o).divideScalar(w), w * h)).normalize();
    this.groundSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (!Number.isFinite(this.pos.x + this.quat.x)) this.crashed = 'Simulation fault';
  }

  /** Attitude in radians. Bank is positive right wing down; heading is clockwise from north. */
  attitude() {
    const f = this.a.set(0, 0, -1).applyQuaternion(this.quat);
    const pitch = Math.asin(Math.max(-1, Math.min(1, f.y))), heading = Math.atan2(f.x, -f.z);
    const r = this.b.set(1, 0, 0).applyQuaternion(this.quat), up = this.n.set(0, 1, 0).applyQuaternion(this.quat);
    return { pitch, bank: Math.atan2(-r.y, up.y), heading: (heading + Math.PI * 2) % (Math.PI * 2) };
  }
}
