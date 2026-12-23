import { Vector3 } from 'three';
import type { Aircraft, Ground } from './aircraft.ts';

const MUZZLE_V = 900, CONVERGE = 500, RATE = 18, LIFE = 2.4;
export const MAX_ROUNDS = 64, BALLOONS = 14, BALLOON_R = 10;
const HIT_R = BALLOON_R + 3.5; // a little generous, so near misses feel fair

export interface Round { p: Vector3; v: Vector3; life: number }
export interface Balloon { p: Vector3; color: number; age: number; wait: number }
export interface GunEvent { kind: 'shot' | 'pop' | 'dust'; p: Vector3; color: number }

/** Guns, tracer rounds and balloon targets. No rendering, so it runs in Node. */
export class Gunnery {
  readonly rounds: Round[] = Array.from({ length: MAX_ROUNDS }, () => ({ p: new Vector3(), v: new Vector3(), life: 0 }));
  readonly balloons: Balloon[] = Array.from({ length: BALLOONS }, (_, i) => ({ p: new Vector3(), color: i % 5, age: 0, wait: 0 }));
  /** What happened in the last update. */
  readonly events: GunEvent[] = [];
  score = 0;
  private cool = 0; private next = 0; private side = 1;
  private readonly ground: Ground; private readonly rand: () => number;
  private readonly a = new Vector3(); private readonly b = new Vector3();

  constructor(ground: Ground, rand: () => number = Math.random) { this.ground = ground; this.rand = rand; }

  reset(ac: Aircraft) {
    this.score = 0; this.cool = 0; this.events.length = 0; for (const r of this.rounds) r.life = 0;
    for (const b of this.balloons) this.place(b, ac);
  }

  /** Puts a balloon somewhere ahead, near the pilot's height, further out the faster they are going. */
  private place(b: Balloon, ac: Aircraft) {
    const f = this.a.set(0, 0, -1).applyQuaternion(ac.quat), h = Math.atan2(f.x, -f.z) + (this.rand() - 0.5) * 1.5, d = 700 + this.rand() * (1600 + ac.airspeed * 9);
    b.p.set(ac.pos.x + Math.sin(h) * d, 0, ac.pos.z - Math.cos(h) * d);
    b.p.y = Math.max(this.ground.height(b.p.x, b.p.z) + 60 + this.rand() * 90, ac.pos.y - 180 + this.rand() * 300); b.age = 0; b.wait = 0;
  }

  /** Where rounds fired now will be at the convergence range: the point the gunsight marks. */
  aimPoint(ac: Aircraft, out: Vector3) {
    const t = CONVERGE / MUZZLE_V; out.set(0, 0.6, -CONVERGE).applyQuaternion(ac.quat).add(ac.pos).addScaledVector(ac.vel, t); out.y -= 4.905 * t * t; return out;
  }

  private fire(ac: Aircraft, late: number) {
    const r = this.rounds[this.next]; this.next = (this.next + 1) % MAX_ROUNDS; this.side = -this.side;
    r.p.set(this.side * 1.9, -0.2, -0.9); r.v.set(0, 0.6, -CONVERGE).sub(r.p).normalize().multiplyScalar(MUZZLE_V).applyQuaternion(ac.quat).add(ac.vel);
    r.p.applyQuaternion(ac.quat).add(ac.pos).addScaledVector(r.v, late); r.life = LIFE; this.events.push({ kind: 'shot', p: r.p.clone(), color: 0 });
  }

  private pop(b: Balloon) { this.score++; b.wait = 1.5; this.events.push({ kind: 'pop', p: b.p.clone(), color: b.color }); }

  update(dt: number, ac: Aircraft, firing: boolean) {
    this.events.length = 0;
    for (const r of this.rounds) {
      if (r.life <= 0) continue;
      r.life -= dt; r.v.y -= 9.81 * dt; const step = this.b.copy(r.v).multiplyScalar(dt), len2 = step.lengthSq();
      // Rounds cover about 15 m a frame, so test the whole segment.
      for (const b of this.balloons) {
        if (b.wait > 0) continue; const to = this.a.copy(b.p).sub(r.p), k = Math.max(0, Math.min(1, to.dot(step) / len2));
        if (to.addScaledVector(step, -k).lengthSq() < HIT_R * HIT_R) { this.pop(b); r.life = 0; break; }
      }
      r.p.add(step); if (r.life <= 0) continue;
      const g = this.ground.height(r.p.x, r.p.z); if (r.p.y < g) { r.life = 0; r.p.y = g; this.events.push({ kind: 'dust', p: r.p.clone(), color: this.ground.isWater(r.p.x, r.p.z) ? 1 : 0 }); }
    }
    this.cool -= dt;
    if (firing) while (this.cool <= 0) { this.fire(ac, Math.min(dt, -this.cool)); this.cool += 1 / RATE; } else this.cool = Math.max(0, this.cool);
    const fwd = new Vector3(0, 0, -1).applyQuaternion(ac.quat);
    for (const b of this.balloons) {
      if (b.wait > 0) { b.wait -= dt; if (b.wait <= 0) this.place(b, ac); continue; }
      b.age += dt; const to = this.a.copy(b.p).sub(ac.pos), d = to.length();
      if (d < HIT_R) this.pop(b); // flying through one counts too
      else if (d > 900 && to.dot(fwd) < -0.3 * d) this.place(b, ac);
    }
  }
}
