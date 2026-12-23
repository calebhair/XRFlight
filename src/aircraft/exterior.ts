import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CapsuleGeometry, CatmullRomCurve3, Color, ConeGeometry, CylinderGeometry, DoubleSide, Group, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, Object3D, RingGeometry, SphereGeometry, TorusGeometry, TubeGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Aircraft } from '../sim/aircraft.ts';
import { PLANES, type PlaneId } from '../sim/planes.ts';

export type Ring = Vector3[];

/** Skins consecutive rings of points into a smooth surface. */
export function loft(rings: Ring[], close: boolean, color: (p: Vector3, r: number) => Color, caps: boolean | 'front' = false, inward = false) {
  const n = rings[0].length, pos: number[] = [], col: number[] = [], idx: number[] = [];
  rings.forEach((r, k) => r.forEach((p) => { pos.push(p.x, p.y, p.z); const c = color(p, k); col.push(c.r, c.g, c.b); }));
  const m = close ? n : n - 1;
  for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < m; i++) { const a = r * n + i, b = r * n + ((i + 1) % n), c = a + n, d = b + n; idx.push(a, c, b, b, c, d); }
  // Winding must face outwards: shadow normal-bias relies on it. Compare a face normal with the ring centre.
  {
    const r0 = Math.min(1, rings.length - 2), A = rings[r0], B = rings[r0 + 1], mid = A.reduce((s, p) => s.add(p), new Vector3()).divideScalar(n); let s = 0;
    for (let i = 0; i < m; i++) { const e = B[i].clone().sub(A[i]).cross(A[(i + 1) % n].clone().sub(A[i])); s += e.dot(A[i].clone().sub(mid)); }
    if (s < 0 !== inward) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
  }
  if (caps) for (const r of caps === 'front' ? [0] : [0, rings.length - 1]) { const o = pos.length / 3; rings[r].forEach((p) => { pos.push(p.x, p.y, p.z); const c = color(p, r); col.push(c.r, c.g, c.b); }); for (let i = 1; i < n - 1; i++) r ? idx.push(o, o + i + 1, o + i) : idx.push(o, o + i, o + i + 1); }
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('color', new BufferAttribute(new Float32Array(col), 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
/** Fuselage cross-section: superellipse between bottom and top. a0..a1 trims it for the cockpit opening. */
export const section = (z: number, w: number, top: number, bot: number, e: number, a0 = 0, a1 = Math.PI * 2, n = 32): Ring => {
  const mid = bot + (top - bot) * 0.55, r: Ring = [], closed = a1 - a0 > 6.28;
  for (let i = 0; i < n; i++) { const a = a0 + ((a1 - a0) * i) / (closed ? n : n - 1), c = Math.cos(a), s = Math.sin(a); r.push(new Vector3(w * Math.sign(c) * Math.abs(c) ** (2 / e), mid + (s > 0 ? top - mid : mid - bot) * Math.sign(s) * Math.abs(s) ** (2 / e), z)); }
  return r;
};
const naca = (x: number, t: number) => 5 * t * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1036 * x ** 4);
interface Foil { p: Vector3; chord: number }
/** Aerofoil ring from chord fraction x0 to x1; `up` is the thickness direction. */
const foil = (f: Foil, up: Vector3, x0: number, x1: number, t = 0.135): Ring => {
  const r: Ring = [], n = 9, at = (x: number, s: number) => new Vector3(f.p.x, f.p.y, f.p.z + x * f.chord).addScaledVector(up, s * naca(x, t) * f.chord + (up.y ? 0.02 * f.chord * Math.sin(Math.PI * x) : 0));
  for (let i = 0; i <= n; i++) { const u = i / n; r.push(at(x1 + (x0 - x1) * (x0 === 0 ? Math.sin((u * Math.PI) / 2) : u), 1)); }
  for (let i = 1; i <= n; i++) { const u = i / n; r.push(at(x0 + (x1 - x0) * (x0 === 0 ? 1 - Math.cos((u * Math.PI) / 2) : u), -1)); }
  return r;
};
export const shade = (g: BufferGeometry, c: number) => { const k = new Color(c), n = g.getAttribute('position').count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set([k.r, k.g, k.b], i * 3); g.setAttribute('color', new BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; };
export const at = (g: BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => { g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x, y, z); return g; };
const lerpF = (a: Foil, b: Foil, t: number): Foil => ({ p: a.p.clone().lerp(b.p, t), chord: a.chord + (b.chord - a.chord) * t });

type P5 = [z: number, w: number, top: number, bot: number, e: number];
type F4 = [x: number, y: number, z: number, chord: number];
/** Shape and paint of one aircraft. All share the cockpit, so the fuselage between z = -0.42 and 1.3 stays the same width. */
interface Look {
  nose: P5[]; rear: P5[]; body: (p: Vector3) => Color;
  root: F4; tip: F4; cap: F4; wing: (p: Vector3) => Color; stations: number[]; thick: number; flap: [number, number]; aileron: [number, number];
  stab: [F4, F4]; fin: [F4, F4]; tail: Color; accent: Color; spats: boolean;
  prop?: { z: number; r: number; blades: number; spinner: number; spinnerR: number };
}
const C = (h: number) => new Color(h);
const WHITE = C(0xeceae4), RED = C(0xa31712), NAVY = C(0x14243f), YELLOW = C(0xe0a008), BLACK = C(0x15171a), GREY = C(0x7d878e), DARK = C(0x3b444b), ORANGE = C(0xd2500f);

const LOOKS: Record<PlaneId, Look> = {
  trainer: {
    nose: [[-2.12, 0.27, 0.3, -0.24, 2.2], [-2.08, 0.37, 0.34, -0.32, 2.4], [-1.8, 0.43, 0.385, -0.41, 2.7], [-1.3, 0.455, 0.42, -0.47, 2.9]],
    rear: [[1.9, 0.33, 0.56, -0.3, 2.4], [2.7, 0.21, 0.42, -0.14, 2.2], [3.5, 0.11, 0.33, 0, 2], [4.15, 0.035, 0.27, 0.08, 2]],
    body: (p) => { const y = p.y - 0.02 - p.z * 0.035; return Math.abs(y) < 0.075 ? RED : y < -0.075 ? NAVY : WHITE; },
    root: [0.4, -0.3, -0.62, 1.56], tip: [3.78, -0.04, -0.42, 1.14], cap: [3.86, -0.03, -0.24, 0.95], thick: 0.135,
    wing: (p) => (Math.abs(p.x) > 3.3 ? RED : Math.abs(p.x) > 3.18 ? NAVY : WHITE), stations: [0, 0.25, 0.5, 0.75, 0.82, 0.821, 0.857, 0.858, 0.95, 1],
    flap: [0.06, 0.53], aileron: [0.545, 0.97], stab: [[0.05, 0.17, 3.45, 0.82], [1.35, 0.17, 3.62, 0.58]], fin: [[0, 0.22, 3.25, 1.05], [0, 1.33, 3.85, 0.55]],
    tail: WHITE, accent: RED, spats: true, prop: { z: -2.2, r: 0.95, blades: 3, spinner: 0xa31712, spinnerR: 0.2 },
  },
  racer: {
    nose: [[-2.62, 0.29, 0.31, -0.27, 2], [-2.5, 0.36, 0.345, -0.34, 2.2], [-2, 0.42, 0.39, -0.44, 2.4], [-1.3, 0.455, 0.42, -0.49, 2.7]],
    rear: [[1.9, 0.35, 0.72, -0.32, 2.3], [2.7, 0.23, 0.55, -0.16, 2.1], [3.5, 0.12, 0.36, 0, 2], [4.2, 0.035, 0.27, 0.08, 2]],
    body: (p) => { const k = p.z * 0.09; return p.z < -1.75 ? BLACK : p.y < -0.12 + k ? BLACK : p.y < -0.05 + k ? WHITE : YELLOW; },
    root: [0.4, -0.31, -0.75, 1.8], tip: [3.52, -0.06, -0.36, 1.02], cap: [3.64, -0.05, -0.12, 0.7], thick: 0.115,
    wing: (p) => { const x = Math.abs(p.x); return x > 2.75 ? BLACK : x > 2.62 ? WHITE : YELLOW; }, stations: [0, 0.35, 0.711, 0.712, 0.753, 0.754, 0.9, 1],
    flap: [0.06, 0.5], aileron: [0.515, 0.97], stab: [[0.05, 0.17, 3.4, 0.9], [1.4, 0.2, 3.66, 0.52]], fin: [[0, 0.25, 3.05, 1.25], [0, 1.42, 3.8, 0.6]],
    tail: YELLOW, accent: BLACK, spats: false, prop: { z: -2.68, r: 1.0, blades: 4, spinner: 0xe0a008, spinnerR: 0.27 },
  },
  jet: {
    nose: [[-3.9, 0.015, 0.015, -0.015, 2], [-3.75, 0.08, 0.075, -0.09, 2], [-3.3, 0.19, 0.17, -0.2, 2], [-2.5, 0.32, 0.29, -0.32, 2.2], [-1.6, 0.42, 0.39, -0.42, 2.5], [-1.2, 0.453, 0.42, -0.46, 2.8]],
    rear: [[2, 0.43, 0.64, -0.41, 2.6], [3, 0.43, 0.57, -0.38, 2.4], [4, 0.38, 0.5, -0.27, 2.2], [4.85, 0.3, 0.42, -0.14, 2]],
    body: (p) => (p.z < -3.3 ? BLACK : p.z > 0.62 && p.z < 0.85 ? ORANGE : p.y < -0.2 ? GREY : p.y > 0.36 && p.z < -0.4 ? BLACK : DARK),
    root: [0.4, -0.16, 0.05, 2.5], tip: [3.95, -0.12, 1.75, 0.95], cap: [4.08, -0.12, 2.05, 0.6], thick: 0.06,
    wing: (p) => (Math.abs(p.x) > 3.4 ? ORANGE : DARK), stations: [0, 0.3, 0.6, 0.845, 0.846, 1],
    flap: [0.1, 0.52], aileron: [0.54, 0.95], stab: [[0.25, 0.12, 3.75, 1.2], [1.7, 0.08, 4.5, 0.6]], fin: [[0, 0.42, 3.0, 1.9], [0, 1.85, 4.25, 0.8]],
    tail: DARK, accent: ORANGE, spats: false,
  },
};

export interface Exterior { group: Group; update(ac: Aircraft, dt: number, now: number): void }
interface Mats { paint: MeshStandardMaterial; shell: MeshStandardMaterial; metal: MeshStandardMaterial }

/** Everything outside the cockpit: airframe, moving surfaces, undercarriage and engine. */
export function buildExterior(id: PlaneId, { paint, shell, metal }: Mats): Exterior {
  const look = LOOKS[id], spec = PLANES[id], group = new Group(), hinges: { g: Object3D; axis: Vector3; get: (a: Aircraft) => number }[] = [];
  const add = (g: BufferGeometry, m: MeshStandardMaterial, parent: Object3D = group) => { const e = new Mesh(g, m); e.castShadow = e.receiveShadow = true; parent.add(e); return e; };
  const sec = (l: P5[]) => l.map((s) => section(...s)), fo = (f: F4, s = 1): Foil => ({ p: new Vector3(f[0] * s, f[1], f[2]), chord: f[3] });

  // ---- fuselage. The part beside the cockpit is open at the top.
  const sill = 0.4, q = Math.PI, body = look.body;
  add(loft([...sec(look.nose), ...sec([[-0.75, 0.47, 0.455, -0.5, 3], [-0.42, 0.475, 0.475, -0.5, 3]])], true, body, 'front'), paint);
  const lower: Ring[] = [[-0.42, 0.475, -0.5], [0.2, 0.475, -0.49], [0.8, 0.46, -0.46], [1.3, 0.42, -0.4]].map(([z, w, b]) => section(z, w, sill + 0.32, b, 3, q * 0.985, q * 2.015, 26));
  add(loft(lower, false, body), paint);
  add(loft(sec([[1.3, 0.42, 0.66, -0.4, 2.6], ...look.rear]), true, body, true), paint);

  // ---- wings and tail with hinged surfaces
  const hinge = (rings: Ring[], a: Vector3, b: Vector3, get: (a: Aircraft) => number, c: (p: Vector3) => Color) => {
    const g = loft(rings, true, c, true); g.translate(-a.x, -a.y, -a.z); const o = new Group(); o.position.copy(a); add(g, paint, o); group.add(o); hinges.push({ g: o, axis: b.clone().sub(a).normalize(), get });
  };
  const up = new Vector3(0, 1, 0), side = new Vector3(1, 0, 0), tt = Math.min(0.09, look.thick), aft = (f: Foil) => f.p.clone().add(new Vector3(0, 0, f.chord * 0.6));
  for (const s of [-1, 1]) {
    const root = fo(look.root, s), tip = fo(look.tip, s), rings = look.stations.map((t) => foil(lerpF(root, tip, t), up, 0, 0.77, look.thick));
    rings.push(foil(fo(look.cap, s), up, 0, 0.77, 0.05)); add(loft(rings, true, look.wing, true), paint);
    const part = ([t0, t1]: [number, number], get: (a: Aircraft) => number) => {
      const f = [t0, (t0 + t1) / 2, t1].map((t) => lerpF(root, tip, t)), h = (k: Foil) => k.p.clone().add(new Vector3(0, 0.015, k.chord * 0.775));
      hinge(f.map((k) => foil(k, up, 0.785, 1, look.thick)), h(f[0]), h(f[2]), get, look.wing);
    };
    // Axis runs root to tip, so its sign flips with the side.
    part(look.flap, (a) => -s * a.surf.flaps * 0.6);
    part(look.aileron, (a) => a.surf.aileron * 0.35);
    const hr = fo(look.stab[0], s), ht = fo(look.stab[1], s);
    add(loft([hr, ht].map((f) => foil(f, up, 0, 0.6, tt)), true, () => look.tail, true), paint);
    hinge([hr, ht].map((f) => foil(f, up, 0.61, 1, tt)), aft(hr), aft(ht), (a) => s * a.surf.elevator * 0.42, () => look.accent);
  }
  const fr = fo(look.fin[0]), ft = fo(look.fin[1]);
  add(loft([fr, ft].map((f) => foil(f, side, 0, 0.6, tt)), true, () => look.tail, true), paint);
  hinge([fr, ft].map((f) => foil(f, side, 0.61, 1, tt)), aft(fr), aft(ft), (a) => a.surf.rudder * 0.42, () => look.accent);

  // ---- undercarriage. Its group is anchored in the wing and folds up into it.
  const gear: BufferGeometry[] = [], legs = new Group(), [main, , nose] = spec.wheels.map((w) => w.pos), mx = Math.abs(main.x), mz = main.z, nz = nose.z, FOLD = -0.28;
  const tyre = (x: number, z: number, r: number) => { gear.push(shade(at(new TorusGeometry(r * 0.68, r * 0.34, 12, 22), x, -1.12 + r + 0.03, z, 0, Math.PI / 2), 0x121212)); if (look.spats) { const sp = new CapsuleGeometry(r * 0.62, r * 2.1, 6, 14); sp.scale(0.8, 1, 1); gear.push(shade(at(sp, x, -1.12 + r * 1.62, z + 0.06, Math.PI / 2), 0xdedcd6)); } else gear.push(shade(at(new CylinderGeometry(r * 0.5, r * 0.5, 0.05, 14), x, -1.12 + r + 0.03, z, 0, 0, Math.PI / 2), 0xb8bcc0)); };
  const leg = (r: number, ...p: [number, number, number][]) => gear.push(shade(new TubeGeometry(new CatmullRomCurve3(p.map((v) => new Vector3(...v))), 10, r, 8), 0xdedcd6));
  tyre(-mx, mz, 0.19); tyre(mx, mz, 0.19); tyre(0, nz, 0.16);
  if (look.spats) { for (const s of [-1, 1]) leg(0.028, [s * 0.35, -0.42, 0.25], [s * 0.8, -0.62, 0.28], [s * 1.06, -0.9, 0.32]); leg(0.028, [0, -0.4, -1.6], [0, -0.65, -1.45], [0, -0.9, -1.3]); }
  else { for (const s of [-1, 1]) leg(0.036, [s * (mx - 0.1), -0.2, mz], [s * (mx - 0.1), -0.6, mz], [s * (mx - 0.06), -0.9, mz]); leg(0.03, [0.06, -0.3, nz], [0.06, -0.6, nz], [0.05, -0.93, nz]); }
  const gg = mergeGeometries(gear); gg.translate(0, -FOLD, 0); legs.position.y = FOLD; legs.name = 'gear'; add(gg, shell, legs); group.add(legs);

  // ---- engine
  const spinner = new Group(), blades = new Group(); let discMat: MeshBasicMaterial | null = null; const flames: Mesh[] = [];
  const bits: BufferGeometry[] = [];
  if (look.prop) {
    const { z, r, blades: n, spinner: sc, spinnerR } = look.prop, k = r / 0.95, front = look.nose[0][0], w = look.nose[0][1];
    for (const s of [-1, 1]) {
      const c = new CylinderGeometry(0.075, 0.075, 0.03, 20); c.scale(1.35, 1, 1); if (id === 'trainer') { bits.push(shade(at(c, s * 0.235, 0.05, -2.115, Math.PI / 2), 0x050505)); bits.push(shade(at(new CylinderGeometry(0.028, 0.028, 0.3, 10), s * 0.16, -0.5, -1.35, 1.2), 0x4a4038)); }
      else { c.scale(0.8, 0.9, 1); bits.push(shade(at(c, s * w * 0.55, -0.18, front - 0.004, Math.PI / 2), 0x050505)); for (let i = 0; i < 6; i++) bits.push(shade(at(new CylinderGeometry(0.024, 0.024, 0.16, 8), s * 0.445, 0.13, -2.15 + i * 0.15, 1.15, s * 0.45), 0x5a4a3c)); }
    }
    spinner.position.set(0, 0.03, z); group.add(spinner); spinner.add(blades); blades.name = 'blades';
    const spin = new SphereGeometry(spinnerR, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2); spin.scale(1, 1.7, 1); add(shade(at(spin, 0, 0, 0.08, -Math.PI / 2), sc), metal, spinner);
    for (let i = 0; i < n; i++) { const b = new SphereGeometry(1, 10, 14); b.scale(0.068, 0.45 * k, 0.014); const g = at(b, 0, 0.47 * k, 0, 0, 0.45); g.rotateZ((i * Math.PI * 2) / n); add(shade(g, 0x1a1a1a), shell, blades).castShadow = false; }
    // Blur disc: denser at the hub, feathered out at the tips.
    discMat = new MeshBasicMaterial({ transparent: true, opacity: 0.07, side: DoubleSide, depthWrite: false, vertexColors: true });
    const dg = new RingGeometry(0.12, r, 48, 8), dp = dg.getAttribute('position'), dc = new Float32Array(dp.count * 4);
    for (let i = 0; i < dp.count; i++) { const u = Math.hypot(dp.getX(i), dp.getY(i)) / r, c = u > 0.8 && u < 0.92 ? 0.12 : 0.015; dc.set([c, c * 0.85, c * 0.4, (1.4 - u * 0.8) * Math.min(1, (1 - u) * 4)], i * 4); }
    dg.setAttribute('color', new BufferAttribute(dc, 4)); const pd = new Mesh(dg, discMat); pd.renderOrder = 8; spinner.add(pd);
  } else {
    // Side intakes behind the pilot, blended into the rear fuselage, then the nozzle and afterburner.
    for (const s of [-1, 1]) {
      const duct = ([[0.85, 0.53, 0.13, 0.27], [1.1, 0.53, 0.155, 0.3], [2, 0.47, 0.17, 0.31], [3.2, 0.35, 0.12, 0.25]] as const).map(([z, x, w, h]) => section(z, w, h, -h, 3).map((p) => p.setX(p.x + s * x).setY(p.y + 0.03)));
      add(loft(duct, true, (p) => (p.z < 0.9 ? ORANGE : DARK), 'front'), paint);
      bits.push(shade(at(new BoxGeometry(0.2, 0.46, 0.02), s * 0.53, 0.03, 0.845), 0x040404));
    }
    bits.push(shade(at(new CylinderGeometry(0.3, 0.25, 0.42, 28, 1, true), 0, 0.14, 4.98, -Math.PI / 2), 0x4a4038)); bits.push(shade(at(new CylinderGeometry(0.27, 0.27, 0.02, 24), 0, 0.14, 4.88, Math.PI / 2), 0x0a0808));
    for (const [r, l, c, o] of [[0.24, 2.6, 0xff5a14, 0.35], [0.17, 1.8, 0xffa040, 0.55], [0.1, 1.1, 0xbfd8ff, 0.9]] as const) {
      const g = new ConeGeometry(r, l, 20, 1, true); g.rotateX(Math.PI / 2); g.translate(0, 0, l / 2);
      const f = new Mesh(g, new MeshBasicMaterial({ color: new Color(c).multiplyScalar(2.5), transparent: true, opacity: o, blending: AdditiveBlending, depthWrite: false, side: DoubleSide })); f.position.set(0, 0.14, 4.95); f.renderOrder = 8; f.visible = false; group.add(f); flames.push(f);
    }
  }
  add(mergeGeometries(bits), shell);

  return {
    group,
    update(ac, dt, now) {
      for (const h of hinges) h.g.quaternion.setFromAxisAngle(h.axis, h.get(ac));
      legs.visible = ac.gear > 0.02; legs.scale.y = Math.max(0.02, ac.gear);
      // Real blade rate aliases badly at headset frame rates, so slow it and fade in a blur disc.
      const blur = Math.min(1, Math.max(0, (ac.rpm - 500) / 900));
      blades.rotation.z -= Math.min(ac.rpm * 0.1047, 34) * dt; blades.visible = ac.rpm < 1150; if (discMat) discMat.opacity = 0.045 + blur * 0.05;
      flames.forEach((f, i) => { f.visible = ac.boost > 0.03; const w = 0.85 + 0.35 * ac.boost; f.scale.set(w, w, ac.boost * (1 + 0.08 * Math.sin(now * 61 + i * 2) + 0.05 * Math.sin(now * 97 + i))); });
    },
  };
}
