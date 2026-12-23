import {
  BufferAttribute, BufferGeometry, ConeGeometry, DoubleSide, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, MeshBasicMaterial, ShaderMaterial, Vector3,
} from 'three';
import type { Aircraft } from '../sim/aircraft.ts';
import { OUT, U } from './atmosphere.ts';

const BOX = 90, STREAKS = 170, PTS = 70, LIFE = 1.6;
const smooth = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Things that make speed visible: specks of haze streaming past, wingtip vapour under load, and a shock cone near Mach 1. */
export class SpeedFx {
  readonly group = new Group();
  private readonly streaks: Mesh; private readonly su;
  private readonly vapour: Mesh; private readonly vp = new Float32Array(PTS * 2 * 2 * 3); private readonly vc = new Float32Array(PTS * 2 * 2 * 4).fill(1);
  private readonly trail = Array.from({ length: PTS }, () => ({ l: new Vector3(), r: new Vector3(), age: LIFE, a: 0 })); private head = 0; private gap = 0;
  private readonly cone: Mesh; private readonly coneMat: MeshBasicMaterial;
  private readonly d = new Vector3(); private readonly e = new Vector3(); private readonly s = new Vector3();

  constructor() {
    // Specks are fixed in the air and wrap around a box that follows the aircraft, so their motion is the true motion.
    const g = new InstancedBufferGeometry(), seed = new Float32Array(STREAKS * 3); for (let i = 0; i < seed.length; i++) seed[i] = Math.random();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3)); g.setIndex([0, 1, 2, 2, 1, 3]); g.setAttribute('seed', new InstancedBufferAttribute(seed, 3)); g.instanceCount = STREAKS;
    this.su = { uSunE: U.uSunE, uAmb: U.uAmb, uOff: { value: new Vector3() }, uVel: { value: new Vector3(0, 0, -1) }, uRel: { value: new Vector3() }, uK: { value: 0 } };
    this.streaks = new Mesh(g, new ShaderMaterial({
      uniforms: this.su, transparent: true, depthWrite: false, side: DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec3 seed; uniform vec3 uOff, uVel, uRel; uniform float uK; varying float vA; varying float vX;
        void main(){
          vec3 p = mod(seed * ${BOX.toFixed(1)} - uOff, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)};
          vec3 dir = normalize(uVel); float along = dot(p, dir), off = length(p - dir * along), dist = length(p - uRel);
          vA = uK * smoothstep(4., 9., off) * smoothstep(${(BOX / 2).toFixed(1)}, ${(BOX / 3).toFixed(1)}, length(p)); vX = position.x;
          vec3 q = p + dir * (position.y - .5) * length(uVel) * .026;
          vec3 side = normalize(cross(dir, q - uRel) + 1e-4);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(q + side * position.x * (.006 + dist * .0011), 1.);
        }`,
      fragmentShader: `uniform vec3 uSunE, uAmb; varying float vA, vX; void main(){ gl_FragColor = vec4(uAmb * .3 + uSunE * .12, vA * (1. - vX * vX)); ${OUT} }`,
    })); this.streaks.frustumCulled = false; this.streaks.renderOrder = 6; this.group.add(this.streaks);

    const vg = new BufferGeometry(), idx: number[] = []; vg.setAttribute('position', new BufferAttribute(this.vp, 3).setUsage(DynamicDrawUsage)); vg.setAttribute('color', new BufferAttribute(this.vc, 4).setUsage(DynamicDrawUsage));
    for (let t = 0; t < 2; t++) for (let i = 0; i < PTS - 1; i++) { const a = (t * PTS + i) * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); } vg.setIndex(idx);
    this.vapour = new Mesh(vg, new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide })); this.vapour.frustumCulled = false; this.vapour.renderOrder = 6; this.group.add(this.vapour);

    // Shock cone, wider towards the tail, feathered at both ends.
    const cg = new ConeGeometry(4.6, 3.6, 40, 6, true); cg.rotateX(-Math.PI / 2); cg.translate(0, 0.1, 2.3); const cp = cg.getAttribute('position'), cc = new Float32Array(cp.count * 4).fill(1);
    for (let i = 0; i < cp.count; i++) { const k = (cp.getZ(i) - 0.5) / 3.6; cc[i * 4 + 3] = Math.max(0, k - 0.12) ** 1.5 * (k > 0.98 ? 0 : 1); } cg.setAttribute('color', new BufferAttribute(cc, 4));
    this.coneMat = new MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0, depthWrite: false, side: DoubleSide }); this.cone = new Mesh(cg, this.coneMat); this.cone.renderOrder = 6; this.group.add(this.cone);
  }

  update(ac: Aircraft, eye: Vector3, dt: number, on: boolean) {
    this.group.visible = on; if (!on) return;
    // Everything is drawn relative to the aircraft, which keeps nearby geometry steady far from the map origin.
    this.group.position.copy(ac.pos); const wrap = (v: number) => ((v % BOX) + BOX) % BOX;
    this.su.uOff.value.set(wrap(ac.pos.x), wrap(ac.pos.y), wrap(ac.pos.z)); if (ac.airspeed > 1) this.su.uVel.value.copy(ac.vel); this.su.uRel.value.copy(eye).sub(ac.pos);
    const k = smooth(45, 230, ac.airspeed) * 0.5 + ac.boost * 0.12; this.su.uK.value = k; this.streaks.visible = k > 0.01;

    // Vapour: drop a point every few metres of flight while the wings are working hard.
    const strength = smooth(1.9, 3.4, ac.gLoad) * smooth(45, 80, ac.airspeed) * (ac.onGround ? 0 : 1), half = ac.spec.shadow[0][0], sweep = ac.spec.shadow[0][3];
    for (const p of this.trail) p.age += dt; this.gap -= dt;
    const tip = (o: Vector3, s: number) => o.set(s * half, -0.05, ac.spec.shadow[0][1] + half * 0.5 * sweep + 0.5).applyQuaternion(ac.quat).add(ac.pos);
    if (dt > 0 && this.gap <= 0) { this.gap = LIFE / (PTS - 2); this.head = (this.head + 1) % PTS; this.trail[this.head].age = 0; this.trail[this.head].a = strength; }
    const now = this.trail[this.head]; tip(now.l, -1); tip(now.r, 1); now.age = 0; let any = false;
    for (let i = 0; i < PTS; i++) {
      const p = this.trail[(this.head - i + PTS) % PTS], q = this.trail[(this.head - Math.min(i + 1, PTS - 1) + PTS) % PTS], a = p.a * Math.max(0, 1 - p.age / LIFE) * 0.8; if (a > 0.005) any = true;
      for (let t = 0; t < 2; t++) {
        const c = t ? p.r : p.l; this.d.copy(t ? q.r : q.l).sub(c); this.e.copy(c).sub(eye); this.s.copy(this.d).cross(this.e).normalize().multiplyScalar(0.07 + p.age * 0.4);
        const n = (t * PTS + i) * 2; for (let e = 0; e < 2; e++) { const w = e ? 1 : -1, o = (n + e) * 3; this.vp[o] = c.x - ac.pos.x + this.s.x * w; this.vp[o + 1] = c.y - ac.pos.y + this.s.y * w; this.vp[o + 2] = c.z - ac.pos.z + this.s.z * w; this.vc[(n + e) * 4 + 3] = a; }
      }
    }
    this.vapour.visible = any; if (any) { this.vapour.geometry.getAttribute('position').needsUpdate = true; this.vapour.geometry.getAttribute('color').needsUpdate = true; }
    const m = ac.mach; this.coneMat.opacity = 0.75 * smooth(0.95, 0.995, m) * (1 - smooth(1.0, 1.035, m)); this.cone.visible = this.coneMat.opacity > 0.01; this.cone.quaternion.copy(ac.quat);
  }
  /** Forget old trail points, after the aircraft has been moved. */
  reset() { for (const p of this.trail) { p.age = LIFE; p.a = 0; } }
}
