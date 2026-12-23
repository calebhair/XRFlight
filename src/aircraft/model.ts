import {
  BoxGeometry, BufferAttribute, BufferGeometry, CapsuleGeometry, CatmullRomCurve3, RingGeometry, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group, Mesh,
  MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, Shape, SphereGeometry, TorusGeometry, TubeGeometry, Vector3, type IUniform, type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Aircraft } from '../sim/aircraft.ts';
import type { PilotInput } from '../sim/controls.ts';
import { Gauges } from './gauges.ts';

export const EYE = new Vector3(0, 0.79, 0.36);
export const STICK_PIVOT = new Vector3(0, -0.2, -0.02);
export const STICK_LEN = 0.42;
export const STICK_TILT = 0.29;
export const THROTTLE_POS = new Vector3(-0.335, 0.3, 0.06);
export const THROTTLE_TRAVEL = 0.18;

const WHITE = new Color(0xeceae4), RED = new Color(0xa31712), NAVY = new Color(0x14243f);
type Ring = Vector3[];

/** Skins consecutive rings of points into a smooth surface. */
function loft(rings: Ring[], close: boolean, color: (p: Vector3, r: number) => Color, caps: boolean | 'front' = false, inward = false) {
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
const section = (z: number, w: number, top: number, bot: number, e: number, a0 = 0, a1 = Math.PI * 2, n = 32): Ring => {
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
const shade = (g: BufferGeometry, c: number) => { const k = new Color(c), n = g.getAttribute('position').count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) a.set([k.r, k.g, k.b], i * 3); g.setAttribute('color', new BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; };
const at = (g: BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => { g.rotateX(rx); g.rotateY(ry); g.rotateZ(rz); g.translate(x, y, z); return g; };
const lerpF = (a: Foil, b: Foil, t: number): Foil => ({ p: a.p.clone().lerp(b.p, t), chord: a.chord + (b.chord - a.chord) * t });

/** Procedural sport aircraft with a fully modelled cockpit. Body axes match the flight model. */
export class AircraftModel {
  readonly group = new Group();
  readonly gauges: Gauges;
  readonly stick = new Group();
  readonly throttle = new Group();
  /** Hand anchor frames, used to snap the VR hands onto the controls. */
  readonly stickGrip = new Object3D();
  readonly throttleGrip = new Object3D();
  private readonly hinges: { g: Object3D; axis: Vector3; get: (a: Aircraft) => number }[] = [];
  private readonly prop = new Group();
  private readonly blades = new Group();
  private readonly discMat: MeshBasicMaterial;
  private readonly glass: Mesh;
  private readonly interior: MeshStandardMaterial[] = [];

  constructor(noise: Texture, surf: IUniform, mat: IUniform) {
    const paint = new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, clearcoat: 0.8, clearcoatRoughness: 0.08, side: DoubleSide, envMapIntensity: 0.85 });
    const trim = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, bumpMap: noise, bumpScale: 0.35, envMapIntensity: 1.15 });
    const shell = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: DoubleSide, envMapIntensity: 1 });
    const metal = new MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.85, envMapIntensity: 0.7 });
    this.interior.push(trim, shell, metal);
    const add = (g: BufferGeometry, m: MeshStandardMaterial, parent: Object3D = this.group) => { const e = new Mesh(g, m); e.castShadow = e.receiveShadow = true; parent.add(e); return e; };

    // ---- fuselage
    const stripe = (p: Vector3) => { const y = p.y - 0.02 - p.z * 0.035; return Math.abs(y) < 0.075 ? RED : y < -0.075 ? NAVY : WHITE; };
    const sill = 0.4, q = Math.PI;
    add(loft([section(-2.12, 0.27, 0.3, -0.24, 2.2), section(-2.08, 0.37, 0.34, -0.32, 2.4), section(-1.8, 0.43, 0.385, -0.41, 2.7), section(-1.3, 0.455, 0.42, -0.47, 2.9), section(-0.75, 0.47, 0.455, -0.5, 3), section(-0.42, 0.475, 0.475, -0.5, 3)], true, stripe, 'front'), paint);
    const lower: Ring[] = [[-0.42, 0.475, -0.5], [0.2, 0.475, -0.49], [0.8, 0.46, -0.46], [1.3, 0.42, -0.4]].map(([z, w, b]) => section(z, w, sill + 0.32, b, 3, q * 0.985, q * 2.015, 26));
    add(loft(lower, false, stripe), paint);
    add(loft([section(1.3, 0.42, 0.66, -0.4, 2.6), section(1.9, 0.33, 0.56, -0.3, 2.4), section(2.7, 0.21, 0.42, -0.14, 2.2), section(3.5, 0.11, 0.33, 0.0, 2), section(4.15, 0.035, 0.27, 0.08, 2)], true, stripe, true), paint);
    // Cowl intakes and exhaust.
    const cowl: BufferGeometry[] = []; for (const s of [-1, 1]) { const c = new CylinderGeometry(0.075, 0.075, 0.03, 20); c.scale(1.35, 1, 1); cowl.push(shade(at(c, s * 0.235, 0.05, -2.115, Math.PI / 2), 0x050505)); cowl.push(shade(at(new CylinderGeometry(0.028, 0.028, 0.3, 10), s * 0.16, -0.5, -1.35, 1.2), 0x4a4038)); }
    add(mergeGeometries(cowl), shell);

    // ---- wings with hinged surfaces
    const hinge = (rings: Ring[], a: Vector3, b: Vector3, get: (a: Aircraft) => number, c: (p: Vector3) => Color) => {
      const g = loft(rings, true, c, true); g.translate(-a.x, -a.y, -a.z); const o = new Group(); o.position.copy(a); add(g, paint, o); this.group.add(o); this.hinges.push({ g: o, axis: b.clone().sub(a).normalize(), get });
    };
    const up = new Vector3(0, 1, 0), side = new Vector3(1, 0, 0);
    for (const s of [-1, 1]) {
      const root: Foil = { p: new Vector3(s * 0.4, -0.3, -0.62), chord: 1.56 }, tip: Foil = { p: new Vector3(s * 3.78, -0.04, -0.42), chord: 1.14 };
      const wc = (p: Vector3) => (Math.abs(p.x) > 3.3 ? RED : Math.abs(p.x) > 3.18 ? NAVY : WHITE), st = [0, 0.25, 0.5, 0.75, 0.82, 0.821, 0.857, 0.858, 0.95, 1];
      const rings = st.map((t) => foil(lerpF(root, tip, t), up, 0, 0.77)); rings.push(foil({ p: new Vector3(s * 3.86, -0.03, -0.24), chord: 0.95 }, up, 0, 0.77, 0.05));
      add(loft(rings, true, wc, true), paint);
      const part = (t0: number, t1: number, get: (a: Aircraft) => number) => {
        const f = [t0, (t0 + t1) / 2, t1].map((t) => lerpF(root, tip, t)), h = (k: Foil) => k.p.clone().add(new Vector3(0, 0.015, k.chord * 0.775));
        const o = f.map((k) => foil(k, up, 0.785, 1)); s < 0 ? hinge(o, h(f[0]), h(f[2]).setX(h(f[2]).x), get, wc) : hinge(o, h(f[0]), h(f[2]), get, wc);
      };
      // Axis runs root to tip, so its sign flips with the side.
      part(0.06, 0.53, (a) => -s * a.surf.flaps * 0.6);
      part(0.545, 0.97, (a) => a.surf.aileron * 0.35);
      const hr: Foil = { p: new Vector3(s * 0.05, 0.17, 3.45), chord: 0.82 }, ht: Foil = { p: new Vector3(s * 1.35, 0.17, 3.62), chord: 0.58 };
      add(loft([hr, ht].map((f) => foil(f, up, 0, 0.6, 0.09)), true, () => WHITE, true), paint);
      hinge([hr, ht].map((f) => foil(f, up, 0.61, 1, 0.09)), hr.p.clone().add(new Vector3(0, 0, hr.chord * 0.6)), ht.p.clone().add(new Vector3(0, 0, ht.chord * 0.6)), (a) => s * a.surf.elevator * 0.42, () => RED);
    }
    const fr: Foil = { p: new Vector3(0, 0.22, 3.25), chord: 1.05 }, ft: Foil = { p: new Vector3(0, 1.33, 3.85), chord: 0.55 };
    add(loft([fr, ft].map((f) => foil(f, side, 0, 0.6, 0.09)), true, () => WHITE, true), paint);
    hinge([fr, ft].map((f) => foil(f, side, 0.61, 1, 0.09)), fr.p.clone().add(new Vector3(0, 0, fr.chord * 0.6)), ft.p.clone().add(new Vector3(0, 0, ft.chord * 0.6)), (a) => a.surf.rudder * 0.42, () => RED);

    // ---- undercarriage
    const gear: BufferGeometry[] = [], tyre = (x: number, z: number, r: number) => { gear.push(shade(at(new TorusGeometry(r * 0.68, r * 0.34, 12, 22), x, -1.12 + r + 0.03, z, 0, Math.PI / 2), 0x121212)); const sp = new CapsuleGeometry(r * 0.62, r * 2.1, 6, 14); sp.scale(0.8, 1, 1); gear.push(shade(at(sp, x, -1.12 + r * 1.62, z + 0.06, Math.PI / 2), 0xdedcd6)); };
    tyre(-1.1, 0.32, 0.19); tyre(1.1, 0.32, 0.19); tyre(0, -1.3, 0.16);
    for (const s of [-1, 1]) gear.push(shade(new TubeGeometry(new CatmullRomCurve3([new Vector3(s * 0.35, -0.42, 0.25), new Vector3(s * 0.8, -0.62, 0.28), new Vector3(s * 1.06, -0.9, 0.32)]), 10, 0.028, 8), 0xdedcd6));
    gear.push(shade(new TubeGeometry(new CatmullRomCurve3([new Vector3(0, -0.4, -1.6), new Vector3(0, -0.65, -1.45), new Vector3(0, -0.9, -1.3)]), 8, 0.028, 8), 0xdedcd6)); add(mergeGeometries(gear), shell);

    // ---- propeller
    this.prop.position.set(0, 0.03, -2.2); this.group.add(this.prop); this.prop.add(this.blades);
    const spin = new SphereGeometry(0.2, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2); spin.scale(1, 1.7, 1); add(shade(at(spin, 0, 0, 0.08, -Math.PI / 2), 0xa31712), metal, this.prop);
    for (let i = 0; i < 3; i++) { const b = new SphereGeometry(1, 10, 14); b.scale(0.068, 0.45, 0.014); const g = at(b, 0, 0.47, 0, 0, 0.45); g.rotateZ((i * Math.PI * 2) / 3); add(shade(g, 0x1a1a1a), shell, this.blades).castShadow = false; }
    // Blur disc: denser at the hub, feathered out at the tips.
    this.discMat = new MeshBasicMaterial({ transparent: true, opacity: 0.07, side: DoubleSide, depthWrite: false, vertexColors: true });
    const dg = new RingGeometry(0.12, 0.95, 48, 8), dp = dg.getAttribute('position'), dc = new Float32Array(dp.count * 4);
    for (let i = 0; i < dp.count; i++) { const r = Math.hypot(dp.getX(i), dp.getY(i)) / 0.95, k = r > 0.8 && r < 0.92 ? 0.12 : 0.015; dc.set([k, k * 0.85, k * 0.4, (1.4 - r * 0.8) * Math.min(1, (1 - r) * 4)], i * 4); }
    dg.setAttribute('color', new BufferAttribute(dc, 4)); const pd = new Mesh(dg, this.discMat); pd.renderOrder = 8; this.prop.add(pd);

    // ---- cockpit tub
    const tub = [[-1.12, 0.43, -0.44], [-0.41, 0.445, -0.46], [0.2, 0.445, -0.45], [0.8, 0.43, -0.42], [1.28, 0.39, -0.36]].map(([z, w, b]) => section(z, w, sill + 0.32, b, 3.4, q * 0.985, q * 2.015, 22));
    add(loft(tub, false, (p) => new Color(p.y < -0.36 ? 0x2a2c2e : 0x565b5e), false, true), shell);
    add(shade(at(new BoxGeometry(0.7, 0.62, 0.02), 0, -0.05, -1.1), 0x2a2c2e), shell); // firewall
    const T: BufferGeometry[] = [], M: BufferGeometry[] = [], B = (w: number, h: number, d: number, x: number, y: number, z: number, c: number, rx = 0, ry = 0, rz = 0) => T.push(shade(at(new BoxGeometry(w, h, d), x, y, z, rx, ry, rz), c));
    const cyl = (r: number, h: number, x: number, y: number, z: number, c: number, rx = 0, rz = 0) => M.push(shade(at(new CylinderGeometry(r, r, h, 14), x, y, z, rx, 0, rz), c));
    // Canopy rails, side consoles.
    for (const s of [-1, 1]) {
      const rail = new TubeGeometry(new CatmullRomCurve3([new Vector3(s * 0.455, 0.425, -0.42), new Vector3(s * 0.462, 0.425, 0.2), new Vector3(s * 0.45, 0.425, 0.8), new Vector3(s * 0.4, 0.425, 1.32)]), 20, 0.022, 8); T.push(shade(rail, 0x232527));
      B(0.11, 0.5, 1.1, s * 0.375, -0.04, 0.12, 0x484d50); B(0.115, 0.012, 1.1, s * 0.375, 0.215, 0.12, 0x2e3133);
      for (const z of [0.42, 0.52]) cyl(0.012, 0.016, s * 0.37, 0.228, z, 0x999999);
    }
    // Instrument panel with a curved glareshield.
    const ps = new Shape(); ps.moveTo(-0.43, -0.2); ps.lineTo(0.43, -0.2); ps.lineTo(0.44, 0.1); ps.quadraticCurveTo(0.42, 0.18, 0.3, 0.192); ps.lineTo(-0.3, 0.192); ps.quadraticCurveTo(-0.42, 0.18, -0.44, 0.1); ps.closePath();
    const pg = new ExtrudeGeometry(ps, { depth: 0.02, bevelEnabled: false }); T.push(shade(at(pg, 0, 0.285, -0.425, -0.13), 0x24272a));
    const hood: Ring[] = [[-0.62, 0.0], [-0.42, 0.012], [-0.325, 0.004], [-0.318, -0.012]].map(([z, dy]) => { const r: Ring = []; for (let i = 0; i <= 20; i++) { const u = (i / 20) * 2 - 1; r.push(new Vector3(u * 0.455, 0.478 + dy - Math.abs(u) ** 5 * 0.07, z)); } return r; });
    const hg = loft(hood, false, () => new Color(0x17191a)); if (hg.getAttribute('normal').getY(31) < 0) { const ix = hg.index!.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = t; } hg.computeVertexNormals(); } hg.setAttribute('uv', new BufferAttribute(new Float32Array(hg.getAttribute('position').count * 2), 2)); add(hg, shell);
    this.gauges = new Gauges(surf, mat); this.gauges.group.position.set(0, 0.305, -0.403); this.gauges.group.rotation.x = -0.13; this.group.add(this.gauges.group);
    // Switch row, knobs, screws.
    for (let i = 0; i < 9; i++) { const x = -0.2 + i * 0.05; cyl(0.0075, 0.008, x, 0.167, -0.383, 0x9a9a9a, Math.PI / 2 - 0.13); cyl(0.0032, 0.024, x, 0.172 + (i % 3 ? 0.004 : -0.004), -0.372, 0xc8c8c8, Math.PI / 2 - (i % 3 ? 0.7 : -0.5)); }
    for (const x of [-0.36, -0.3, 0.3, 0.36]) cyl(0.013, 0.022, x, 0.165, -0.374, 0x17181a, Math.PI / 2 - 0.13);
    for (const x of [-0.41, -0.215, 0.215, 0.41]) for (const y of [0.41, 0.19]) cyl(0.004, 0.004, x, y, -0.4 - (y - 0.3) * 0.13, 0xaaaaaa, Math.PI / 2 - 0.13);
    // Seat behind and below the pilot, rudder pedals, centre tunnel, gaiter.
    B(0.5, 0.1, 0.52, 0, -0.27, 0.5, 0x3a2418, 0.12); B(0.5, 0.92, 0.1, 0, 0.14, 0.83, 0x3a2418, 0.22); B(0.24, 0.2, 0.08, 0, 0.7, 0.97, 0x3a2418, 0.22);
    for (const s of [-1, 1]) { B(0.055, 0.96, 0.012, s * 0.12, 0.16, 0.768, 0x2c4a2e, 0.22); B(0.1, 0.13, 0.03, s * 0.16, -0.3, -0.95, 0x55585a, -0.4); cyl(0.012, 0.4, s * 0.16, -0.18, -0.8, 0x777777, 1.1); }
    B(0.13, 0.12, 0.6, 0, -0.4, -0.35, 0x232628);
    const boot = new CylinderGeometry(0.03, 0.085, 0.13, 16); T.push(shade(at(boot, 0, -0.28, -0.02), 0x111111));
    // Canopy bows and spine.
    const bow = (z0: number, z1: number, h: number, w: number, r: number) => { const pts: Vector3[] = []; for (let i = 0; i <= 28; i++) { const a = Math.PI * (i / 28), s = Math.sin(a) ** 0.8; pts.push(new Vector3(Math.cos(a) * w * (1 + 0.05 * s), 0.42 + s * h, z0 + (z1 - z0) * s)); } T.push(shade(new TubeGeometry(new CatmullRomCurve3(pts), 72, r, 10), 0x2a2c2e)); };
    bow(-0.4, -0.12, 0.66, 0.452, 0.0115); bow(1.0, 1.05, 0.68, 0.43, 0.02);
    // Magnetic compass on the glareshield.
    T.push(shade(at(new CylinderGeometry(0.026, 0.03, 0.04, 16), 0, 0.51, -0.47), 0x0c0c0c));
    // Throttle quadrant.
    B(0.07, 0.05, 0.32, THROTTLE_POS.x, 0.236, THROTTLE_POS.z - THROTTLE_TRAVEL / 2, 0x17191b); B(0.014, 0.004, 0.24, THROTTLE_POS.x, 0.2625, THROTTLE_POS.z - THROTTLE_TRAVEL / 2, 0x000000);
    for (const g of T) if (!g.getAttribute('uv')) { const p = g.getAttribute('position'), u = new Float32Array(p.count * 2); for (let i = 0; i < p.count; i++) { u[i * 2] = (p.getX(i) + p.getZ(i)) * 2.5; u[i * 2 + 1] = (p.getY(i) + p.getZ(i) * 0.5) * 2.5; } g.setAttribute('uv', new BufferAttribute(u, 2)); }
    add(mergeGeometries(T), trim); add(mergeGeometries(M), metal);

    const lev = (r: number, h: number, c: number) => shade(new CylinderGeometry(r, r, h, 10), c);
    const tl = lev(0.006, 0.07, 0xb0b0b0); tl.translate(0, -0.035, 0); add(tl, metal, this.throttle);
    const knob = new CapsuleGeometry(0.019, 0.045, 6, 16); knob.rotateZ(Math.PI / 2); add(shade(knob, 0x111111), shell, this.throttle);
    this.throttle.position.copy(THROTTLE_POS); this.group.add(this.throttle); this.throttle.add(this.throttleGrip);
    // Control stick with a shaped grip.
    this.stick.position.copy(STICK_PIVOT); this.group.add(this.stick);
    const rod = lev(0.012, STICK_LEN - 0.05, 0x909498); rod.translate(0, (STICK_LEN - 0.05) / 2, 0); add(rod, metal, this.stick);
    const gp = new CylinderGeometry(0.021, 0.0185, 0.12, 18, 6), pv = gp.getAttribute('position'); for (let i = 0; i < pv.count; i++) { const y = pv.getY(i); pv.setZ(i, pv.getZ(i) * 1.25 + Math.sin(y * 26) * 0.004 - y * 0.12); pv.setX(i, pv.getX(i) * (1 + 0.08 * Math.cos(y * 110))); }
    gp.computeVertexNormals(); gp.translate(0, STICK_LEN, 0); const head = new SphereGeometry(0.026, 18, 12); head.scale(1, 0.75, 1.25); head.translate(0, STICK_LEN + 0.066, -0.006);
    const btn = new CylinderGeometry(0.006, 0.006, 0.008, 12); btn.rotateX(0.6); btn.translate(-0.008, STICK_LEN + 0.084, 0.004);
    add(mergeGeometries([shade(gp, 0x121314), shade(head, 0x121314), shade(btn, 0xb31a12)]), shell, this.stick); this.stickGrip.position.set(0, STICK_LEN, 0); this.stick.add(this.stickGrip);

    // Canopy glass, only drawn from outside: a full-screen transparent layer is costly in a headset.
    const gg = new SphereGeometry(1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2); gg.scale(0.46, 0.68, 1.0); gg.translate(0, 0.42, 0.42);
    this.glass = new Mesh(gg, new MeshPhysicalMaterial({ color: 0x9fb4bd, transparent: true, opacity: 0.22, roughness: 0.03, metalness: 0, envMapIntensity: 1.5, depthWrite: false })); this.glass.renderOrder = 9; this.group.add(this.glass);
  }

  setExternal(on: boolean) { this.glass.visible = on; }

  update(ac: Aircraft, p: PilotInput, dt: number) {
    for (const h of this.hinges) h.g.quaternion.setFromAxisAngle(h.axis, h.get(ac));
    this.stick.rotation.set(p.pitch * STICK_TILT, 0, -p.roll * STICK_TILT);
    this.throttle.position.z = THROTTLE_POS.z - p.throttle * THROTTLE_TRAVEL;
    // Real blade rate aliases badly at headset frame rates, so slow it and fade in a blur disc.
    const blur = Math.min(1, Math.max(0, (ac.rpm - 500) / 900));
    this.blades.rotation.z -= Math.min(ac.rpm * 0.1047, 34) * dt; this.blades.visible = ac.rpm < 1150; this.discMat.opacity = 0.045 + blur * 0.05;
  }
}
