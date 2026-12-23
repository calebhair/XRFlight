import {
  BoxGeometry, BufferAttribute, BufferGeometry, CapsuleGeometry, CatmullRomCurve3, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group, Mesh,
  MeshPhysicalMaterial, MeshStandardMaterial, Object3D, Shape, SphereGeometry, TubeGeometry, Vector3, type IUniform, type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Aircraft } from '../sim/aircraft.ts';
import type { PilotInput } from '../sim/controls.ts';
import type { PlaneSpec } from '../sim/planes.ts';
import { at, buildExterior, loft, section, shade, type Exterior, type Ring } from './exterior.ts';
import { Gauges } from './gauges.ts';

export const EYE = new Vector3(0, 0.79, 0.36);
export const STICK_PIVOT = new Vector3(0, -0.2, -0.02);
export const STICK_LEN = 0.42;
export const STICK_TILT = 0.29;
export const THROTTLE_POS = new Vector3(-0.335, 0.3, 0.06);
export const THROTTLE_TRAVEL = 0.18;

/** The player's aircraft: one fully modelled cockpit shared by every plane, plus a swappable exterior. Body axes match the flight model. */
export class AircraftModel {
  readonly group = new Group();
  readonly gauges: Gauges;
  readonly stick = new Group();
  readonly throttle = new Group();
  /** Hand anchor frames, used to snap the VR hands onto the controls. */
  readonly stickGrip = new Object3D();
  readonly throttleGrip = new Object3D();
  private readonly exteriors = new Map<string, Exterior>();
  private exterior: Exterior | null = null;
  private readonly mats;
  private readonly glass: Mesh;
  private readonly interior: MeshStandardMaterial[] = [];

  constructor(noise: Texture, surf: IUniform, mat: IUniform) {
    const paint = new MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, clearcoat: 0.8, clearcoatRoughness: 0.08, side: DoubleSide, envMapIntensity: 0.85 });
    const trim = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, bumpMap: noise, bumpScale: 0.35, envMapIntensity: 1.15 });
    const shell = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: DoubleSide, envMapIntensity: 1 });
    const metal = new MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.85, envMapIntensity: 0.7 });
    this.interior.push(trim, shell, metal);
    const add = (g: BufferGeometry, m: MeshStandardMaterial, parent: Object3D = this.group) => { const e = new Mesh(g, m); e.castShadow = e.receiveShadow = true; parent.add(e); return e; };

    this.mats = { paint, shell, metal };
    const sill = 0.4, q = Math.PI;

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

  /** Swaps the airframe and airspeed dial, keeping the cockpit and everything attached to it. */
  setPlane(spec: PlaneSpec) {
    let e = this.exteriors.get(spec.id); if (!e) this.exteriors.set(spec.id, (e = buildExterior(spec.id, this.mats)));
    if (this.exterior) this.group.remove(this.exterior.group); this.exterior = e; this.group.add(e.group); this.gauges.setPlane(spec);
  }
  setExternal(on: boolean) { this.glass.visible = on; }

  update(ac: Aircraft, p: PilotInput, dt: number, now: number) {
    this.exterior?.update(ac, dt, now);
    this.stick.rotation.set(p.pitch * STICK_TILT, 0, -p.roll * STICK_TILT);
    this.throttle.position.z = THROTTLE_POS.z - p.throttle * THROTTLE_TRAVEL;
  }
}
