import {
  BoxGeometry, Color, ConeGeometry, DoubleSide, DynamicDrawUsage, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial,
  Object3D, PlaneGeometry, Quaternion, RingGeometry, SphereGeometry, Vector3, CircleGeometry, type BufferGeometry, type Material,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Aircraft } from '../sim/aircraft.ts';
import { BALLOON_R, BALLOONS, MAX_ROUNDS, type Gunnery } from '../sim/gunnery.ts';

const COLORS = [0xe0261c, 0xf28a10, 0xf2d21a, 0x2a8fe0, 0xc936b4].map((c) => new Color(c)), DUST = [new Color(0x9a8564), new Color(0xe4f0f4)];
const MINE = new Color(2.6, 0.62, 0.04), THEIRS = new Color(3, 0.06, 0.1), FRIENDLY = new Color(1.6, 1.5, 0.3), SPARK = new Color(1, 0.75, 0.3), WRECK = new Color(0x2a2c2e);
const SHARDS = 220, Z = new Vector3(0, 0, 1);

/** Draws tracers, balloons, debris and the gunsight. Four instanced draws in all. */
export class GunneryView {
  readonly group = new Group();
  private readonly tracers: InstancedMesh; private readonly balloons: InstancedMesh; private readonly bits: InstancedMesh; private readonly sight: Mesh;
  private readonly shards = Array.from({ length: SHARDS }, () => ({ p: new Vector3(), v: new Vector3(), life: 0, size: 1, spin: 0, color: DUST[0] })); private next = 0;
  private readonly o = new Object3D(); private readonly d = new Vector3(); private readonly q = new Quaternion(); private readonly none = new Matrix4().makeScale(0, 0, 0);

  constructor() {
    const mk = (g: BufferGeometry, m: Material, n: number) => { const e = new InstancedMesh(g, m, n); e.instanceMatrix.setUsage(DynamicDrawUsage); e.frustumCulled = false; this.group.add(e); return e; };
    const tg = new BoxGeometry(1, 1, 1); tg.translate(0, 0, -0.5); // trails behind the round
    this.tracers = mk(tg, new MeshBasicMaterial({ color: new Color(1, 1, 1) }), MAX_ROUNDS); this.tracers.renderOrder = 7;
    const s = new SphereGeometry(1, 20, 14); s.scale(1, 1.18, 1); const knot = new ConeGeometry(0.13, 0.2, 10); knot.translate(0, -1.24, 0);
    this.balloons = mk(mergeGeometries([s, knot]), new MeshStandardMaterial({ roughness: 0.3, envMapIntensity: 0.9 }), BALLOONS);
    this.bits = mk(new PlaneGeometry(1, 1), new MeshStandardMaterial({ roughness: 0.6, side: DoubleSide }), SHARDS);
    for (let i = 0; i < MAX_ROUNDS; i++) this.tracers.setColorAt(i, MINE); for (let i = 0; i < SHARDS; i++) this.bits.setColorAt(i, DUST[0]); for (let i = 0; i < BALLOONS; i++) this.balloons.setColorAt(i, COLORS[0]);
    const ring: BufferGeometry[] = [new RingGeometry(0.91, 1, 48), new CircleGeometry(0.07, 14)]; for (let i = 0; i < 4; i++) { const t = new PlaneGeometry(0.06, 0.28); t.translate(0, 1.14, 0); t.rotateZ((i * Math.PI) / 2); ring.push(t); }
    this.sight = new Mesh(mergeGeometries(ring), new MeshBasicMaterial({ color: new Color(0.03, 1.5, 0.3), transparent: true, opacity: 0.95, depthWrite: false, side: DoubleSide })); this.sight.renderOrder = 7; this.group.add(this.sight);
  }

  private burst(p: Vector3, n: number, speed: number, size: number, life: number, color: Color, spread: number) {
    for (let i = 0; i < n; i++) {
      const s = this.shards[this.next]; this.next = (this.next + 1) % SHARDS; s.v.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
      s.p.copy(p).addScaledVector(s.v, spread); s.v.multiplyScalar(speed * (0.4 + Math.random())); if (spread === 0) s.v.y = Math.abs(s.v.y) * 1.5; s.life = life * (0.6 + Math.random() * 0.4); s.size = size * (0.5 + Math.random()); s.spin = Math.random() * 12; s.color = color;
    }
  }

  update(g: Gunnery, ac: Aircraft, eye: Vector3, dt: number, sight: boolean) {
    const o = this.o;
    if (dt > 0) for (const e of g.events) if (e.kind === 'pop') this.burst(e.p, 26, 26, 3.4, 1.6, COLORS[e.color], BALLOON_R * 0.8); else if (e.kind === 'dust') this.burst(e.p, 5, 9, 1.3, 0.7, DUST[e.color], 0); else if (e.kind === 'hit') this.burst(e.p, 5, 22, 0.7, 0.5, SPARK, 1); else if (e.kind === 'boom') this.burst(e.p, 22, 34, 2, 2.2, WRECK, 2);
    g.rounds.forEach((r, i) => {
      if (r.life <= 0) { this.tracers.setMatrixAt(i, this.none); return; }
      // Keep distant tracers at least about a pixel wide.
      const w = Math.max(0.05, r.p.distanceTo(eye) * 0.0024), flown = ((r.owner < 0 ? 2.4 : 1.6) - r.life) * 900; o.position.copy(r.p); o.quaternion.setFromUnitVectors(Z, this.d.copy(r.v).normalize()); o.scale.set(w, w, Math.min(16, Math.max(1, flown))); o.updateMatrix(); this.tracers.setMatrixAt(i, o.matrix); this.tracers.setColorAt(i, r.owner < 0 ? MINE : r.harm ? THEIRS : FRIENDLY);
    });
    g.balloons.forEach((b, i) => {
      if (b.wait > 0) { this.balloons.setMatrixAt(i, this.none); return; }
      const k = Math.min(1, b.age * 1.5); o.position.copy(b.p); o.position.y += Math.sin(b.age * 0.8 + i) * 0.8; o.quaternion.identity(); o.scale.setScalar(BALLOON_R * k * (2 - k)); o.updateMatrix(); this.balloons.setMatrixAt(i, o.matrix); this.balloons.setColorAt(i, COLORS[b.color]);
    });
    this.shards.forEach((s, i) => {
      if (s.life <= 0) { this.bits.setMatrixAt(i, this.none); return; }
      s.life -= dt; s.v.multiplyScalar(Math.max(0, 1 - dt * 1.4)); s.v.y -= 9 * dt; s.p.addScaledVector(s.v, dt); s.spin += dt * 9;
      o.position.copy(s.p); o.quaternion.setFromAxisAngle(this.d.set(Math.sin(i), Math.cos(i * 1.7), Math.sin(i * 2.3)).normalize(), s.spin); o.scale.setScalar(s.size * Math.min(1, Math.max(0, s.life) * 3)); o.updateMatrix(); this.bits.setMatrixAt(i, o.matrix); this.bits.setColorAt(i, s.color);
    });
    for (const m of [this.tracers, this.balloons, this.bits]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    // The sight floats far out along the line to the aim point, so both eyes and the target agree on where it is.
    this.sight.visible = sight;
    if (sight) { g.aimPoint(ac, this.d).sub(eye).normalize(); this.sight.position.copy(eye).addScaledVector(this.d, 60); this.sight.quaternion.copy(ac.quat).multiply(this.q.identity()); this.sight.scale.setScalar(1.5); }
  }
}
