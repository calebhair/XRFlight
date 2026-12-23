import { Vector3 } from 'three';
import type { Aircraft, Ground } from './aircraft.ts';
import type { Bot } from './traffic.ts';

const MUZZLE_V = 900, CONVERGE = 500, RATE = 18, LIFE = 2.4;
export const MAX_ROUNDS = 160, BALLOONS = 14, BALLOON_R = 10;
const ZERO = new Vector3(), HIT_R = BALLOON_R + 3.5; // a little generous, so near misses feel fair

const PLANE_R = 6.5, PLAYER_R = 3.2;
/** `owner` is -1 for the player, otherwise a bot index. Only rounds with `harm` can hurt the player. */
export interface Round { p: Vector3; v: Vector3; life: number; owner: number; harm: boolean }
export interface Balloon { p: Vector3; color: number; age: number; wait: number }
/** `color` picks a colour, except for 'hit', where it is the index of the bot that was hit. `mine` marks the player's doing. */
export interface GunEvent { kind: 'shot' | 'pop' | 'dust' | 'hit' | 'hurt' | 'boom' | 'angry' | 'squad'; p: Vector3; color: number; mine: boolean }

/** Unit direction to fire in so a round meets a target moving at constant velocity. */
export function solveAim(from: Vector3, fv: Vector3, to: Vector3, tv: Vector3, out: Vector3) {
  let t = from.distanceTo(to) / MUZZLE_V;
  for (let i = 0; i < 3; i++) { out.copy(to).sub(from).addScaledVector(tv, t).addScaledVector(fv, -t); out.y += 4.905 * t * t; t = out.length() / MUZZLE_V; }
  return out.normalize();
}

/** Guns, tracer rounds and balloon targets. No rendering, so it runs in Node. */
export class Gunnery {
  readonly rounds: Round[] = Array.from({ length: MAX_ROUNDS }, () => ({ p: new Vector3(), v: new Vector3(), life: 0, owner: -1, harm: false }));
  bots: Bot[] = [];
  readonly balloons: Balloon[] = Array.from({ length: BALLOONS }, (_, i) => ({ p: new Vector3(), color: i % 5, age: 0, wait: 0 }));
  /** What happened in the last update. */
  readonly events: GunEvent[] = [];
  score = 0;
  private cool = 0; private next = 0; private side = 1;
  private readonly ground: Ground; private readonly rand: () => number;
  private readonly a = new Vector3(); private readonly b = new Vector3(); private readonly c = new Vector3();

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

  /** Where to hold the gunsight to hit a moving target: put the ring on this point. */
  leadPoint(ac: Aircraft, to: Vector3, tv: Vector3, out: Vector3) {
    const t = CONVERGE / MUZZLE_V; solveAim(ac.pos, ac.vel, to, tv, out).multiplyScalar(CONVERGE).add(ac.pos).addScaledVector(ac.vel, t); out.y -= 4.905 * t * t; return out;
  }

  /** Adds a round for one of the other aircraft. */
  launch(p: Vector3, dir: Vector3, v: Vector3, owner: number, harm: boolean) {
    const r = this.rounds[this.next]; this.next = (this.next + 1) % MAX_ROUNDS; r.p.copy(p); r.v.copy(dir).multiplyScalar(MUZZLE_V).add(v); r.life = 1.6; r.owner = owner; r.harm = harm; this.events.push({ kind: 'shot', p: p.clone(), color: 0, mine: false });
  }

  private fire(ac: Aircraft, late: number) {
    const r = this.rounds[this.next]; this.next = (this.next + 1) % MAX_ROUNDS; this.side = -this.side;
    r.p.set(this.side * 1.9, -0.2, -0.9); r.v.set(0, 0.6, -CONVERGE).sub(r.p).normalize().multiplyScalar(MUZZLE_V).applyQuaternion(ac.quat).add(ac.vel);
    r.p.applyQuaternion(ac.quat).add(ac.pos).addScaledVector(r.v, late); r.life = LIFE; r.owner = -1; r.harm = false; this.events.push({ kind: 'shot', p: r.p.clone(), color: 0, mine: true });
  }

  private pop(b: Balloon, mine: boolean) { if (mine) this.score++; b.wait = 1.5; this.events.push({ kind: 'pop', p: b.p.clone(), color: b.color, mine }); }

  update(dt: number, ac: Aircraft, firing: boolean) {
    this.events.length = 0;
    for (const r of this.rounds) {
      if (r.life <= 0) continue;
      r.life -= dt; r.v.y -= 9.81 * dt; const step = this.b.copy(r.v).multiplyScalar(dt), len2 = step.lengthSq();
      // Rounds cover about 15 m a frame, so test the whole segment.
      for (const b of this.balloons) {
        if (b.wait > 0) continue; const to = this.a.copy(b.p).sub(r.p), k = Math.max(0, Math.min(1, to.dot(step) / len2));
        if (to.addScaledVector(step, -k).lengthSq() < HIT_R * HIT_R) { this.pop(b, r.owner < 0); r.life = 0; break; }
      }
      // Planes move too, so work in the target's frame. Bots only ever hit the player, never each other.
      const near = (p: Vector3, v: Vector3, R: number) => { const s = this.c.copy(r.v).sub(v).multiplyScalar(dt), to = this.a.copy(p).addScaledVector(v, -dt).sub(r.p), k = Math.max(0, Math.min(1, to.dot(s) / s.lengthSq())); return to.addScaledVector(s, -k).lengthSq() < R * R; };
      if (r.life > 0 && r.owner < 0) for (let i = 0; i < this.bots.length; i++) { const b = this.bots[i]; if (b.state === 'gone' || b.state === 'down') continue; if (near(b.p, ZERO, PLANE_R + b.speed * dt * 0.5)) { r.life = 0; this.events.push({ kind: 'hit', p: b.p.clone(), color: i, mine: true }); break; } }
      if (r.life > 0 && r.harm && near(ac.pos, ac.vel, PLAYER_R)) { r.life = 0; this.events.push({ kind: 'hurt', p: ac.pos.clone(), color: 0, mine: false }); }
      r.p.add(step); if (r.life <= 0) continue;
      const g = this.ground.height(r.p.x, r.p.z); if (r.p.y < g) { r.life = 0; r.p.y = g; this.events.push({ kind: 'dust', p: r.p.clone(), color: this.ground.isWater(r.p.x, r.p.z) ? 1 : 0, mine: r.owner < 0 }); }
    }
    this.cool -= dt;
    if (firing) while (this.cool <= 0) { this.fire(ac, Math.min(dt, -this.cool)); this.cool += 1 / RATE; } else this.cool = Math.max(0, this.cool);
    const fwd = new Vector3(0, 0, -1).applyQuaternion(ac.quat);
    for (const b of this.balloons) {
      if (b.wait > 0) { b.wait -= dt; if (b.wait <= 0) this.place(b, ac); continue; }
      b.age += dt; const to = this.a.copy(b.p).sub(ac.pos), d = to.length();
      if (d < HIT_R) this.pop(b, true); // flying through one counts too
      else if (d > 900 && to.dot(fwd) < -0.3 * d) this.place(b, ac);
    }
  }
}
