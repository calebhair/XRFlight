import { BoxGeometry, CapsuleGeometry, Group, Mesh, MeshStandardMaterial, Object3D, Quaternion, SphereGeometry, Vector3, type WebGLRenderer } from 'three';
import { STICK_LEN, STICK_TILT, THROTTLE_TRAVEL, type AircraftModel } from '../aircraft/model.ts';
import { curve, type Actions } from '../input/desktop.ts';
import type { PilotInput } from '../sim/controls.ts';

const clamp = (v: number, a = -1, b = 1) => Math.min(b, Math.max(a, v));

/** WebXR grip space has -z running from little finger to thumb (along a held rod); the glove is modelled with that as +y. */
const GRIP_TO_GLOVE = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);

/** Flight glove built from capsules; fingers curl with grip and trigger. Modelled for the right hand. */
class Glove {
  readonly root = new Group();
  private readonly fingers: { a: Object3D; b: Object3D; i: number }[] = [];
  private readonly thumb = new Group();
  private curl = [0.25, 0.25];
  constructor(left: boolean) {
    const m = new MeshStandardMaterial({ color: 0x4a5340, roughness: 0.82, envMapIntensity: 1 }), l = new MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.75, envMapIntensity: 1 });
    const inner = new Group(); if (left) inner.scale.x = -1; this.root.add(inner);
    const cap = (r: number, h: number, mat = m) => { const g = new CapsuleGeometry(r, h, 5, 12); g.rotateX(Math.PI / 2); g.translate(0, 0, -h / 2); const e = new Mesh(g, mat); e.castShadow = e.receiveShadow = true; return e; };
    // Glove axes: -z runs from the forearm out through the knuckles, +y from little finger to thumb, palm faces -x (right hand).
    const palm = new Mesh(new SphereGeometry(1, 18, 14), m); palm.scale.set(0.021, 0.046, 0.05); palm.position.set(0.03, 0, 0.012); palm.castShadow = true; inner.add(palm);
    const pad = new Mesh(new BoxGeometry(0.008, 0.06, 0.05), l); pad.position.set(0.049, 0, 0.01); inner.add(pad);
    const cuff = cap(0.033, 0.07); cuff.position.set(0.034, 0, 0.125); inner.add(cuff); const band = cap(0.036, 0.012, l); band.position.set(0.034, 0, 0.082); inner.add(band);
    for (let i = 0; i < 4; i++) {
      const a = new Group(), b = new Group(), len = [0.036, 0.041, 0.038, 0.03][i]; a.position.set(0.03, 0.031 - i * 0.0205, -0.03); a.add(cap(0.0098 - i * 0.0004, len)); b.position.z = -len; b.add(cap(0.0091 - i * 0.0004, len * 0.95, i === 0 ? l : m)); a.add(b); inner.add(a); this.fingers.push({ a, b, i });
    }
    this.thumb.position.set(0.018, 0.034, 0.016); this.thumb.add(cap(0.0108, 0.045)); inner.add(this.thumb);
  }
  /** Index fingertip, in the space of the glove's parent. */
  fingertip(out: Vector3) { this.root.updateWorldMatrix(true, true); this.fingers[0].b.localToWorld(out.set(0, 0, -0.044)); return this.root.parent!.worldToLocal(out); }
  update(grip: number, trigger: number, dt: number, point = false) {
    const k = Math.min(1, dt * 16); this.curl[0] += (0.25 + 0.75 * Math.max(grip, trigger) - this.curl[0]) * k; if (point) this.curl[0] += (0.02 - this.curl[0]) * k; if (point) this.curl[1] += (0.85 - this.curl[1]) * k; else this.curl[1] += (0.25 + 0.75 * grip - this.curl[1]) * k;
    for (const f of this.fingers) { const c = f.i === 0 ? this.curl[0] : this.curl[1]; f.a.rotation.y = c * 1.35; f.b.rotation.y = c * 1.75; }
    this.thumb.rotation.set(0.25, 0.35 + this.curl[1] * 0.75, 0);
  }
}

interface Hand { left: boolean; grip: Group; ray: Group; glove: Glove; source: XRInputSource | null; prev: boolean[]; held: boolean; poked: boolean; p0: Vector3; q0: Quaternion; v0: number; roll0: number }

/**
 * VR flying. Hold either grip to take hold of that hand's control wherever your hand happens to rest:
 * right = stick, left = throttle. Thumbsticks always work as an alternative.
 */
export class XRControls {
  readonly hands: Hand[] = [];
  private readonly renderer: WebGLRenderer; private readonly model: AircraftModel; private readonly act: Actions;
  private readonly seat: Object3D;
  private readonly p = new Vector3(); private readonly q = new Quaternion(); private readonly d = new Vector3();
  private stick = { pitch: 0, roll: 0 };

  constructor(renderer: WebGLRenderer, seat: Object3D, model: AircraftModel, act: Actions) {
    this.renderer = renderer; this.model = model; this.act = act; this.seat = seat;
    for (let i = 0; i < 2; i++) {
      const grip = renderer.xr.getControllerGrip(i), ray = renderer.xr.getController(i); seat.add(grip, ray);
      ray.addEventListener('connected', (e) => {
        const src = e.data; if (!src.gamepad || src.handedness === 'none') return;
        const old = this.hands.findIndex((h) => h.grip === grip); if (old >= 0) this.drop(old);
        const left = src.handedness === 'left', glove = new Glove(left); this.model.group.add(glove.root);
        this.hands.push({ left, grip, ray, glove, source: src, prev: [], held: false, poked: false, p0: new Vector3(), q0: new Quaternion(), v0: 0, roll0: 0 });
      });
      ray.addEventListener('disconnected', () => { const k = this.hands.findIndex((h) => h.grip === grip); if (k >= 0) this.drop(k); });
    }
  }
  private drop(i: number) { this.hands[i].glove.root.removeFromParent(); this.hands.splice(i, 1); }

  pulse(strength: number, ms: number, which?: 'left' | 'right') {
    for (const h of this.hands) if (!which || (which === 'left') === h.left) void h.source?.gamepad?.hapticActuators?.[0]?.pulse(clamp(strength, 0, 1), ms);
  }
  /** Pose of a controller grip in aircraft axes. */
  private pose(h: Hand) { this.p.copy(h.grip.position).applyQuaternion(this.seat.quaternion).add(this.seat.position); this.q.copy(this.seat.quaternion).multiply(h.grip.quaternion); }

  update(dt: number, pi: PilotInput, paused: boolean) {
    if (!this.renderer.xr.isPresenting) return;
    let stickHeld = false;
    for (const h of this.hands) {
      const gp = h.source?.gamepad; if (!gp) continue;
      const btn = gp.buttons.map((b) => b.pressed), hit = (i: number) => !!btn[i] && h.prev[i] === false; const ax = gp.axes[2] ?? 0, ay = gp.axes[3] ?? 0;
      const squeeze = gp.buttons[1]?.value ?? 0, trig = gp.buttons[0]?.value ?? 0; this.pose(h);
      if (hit(5)) h.left ? this.act.menu() : this.act.flaps(-1);
      if (hit(4)) h.left ? this.act.recenter() : this.act.flaps(1);
      h.prev = btn;
      // Hysteresis on the grip so a slightly relaxed hand never drops the stick.
      const want = !paused && (h.held ? squeeze > 0.25 : squeeze > 0.55);
      if (want && !h.held) { h.held = true; h.p0.copy(this.p); h.q0.copy(this.q); h.v0 = pi.throttle; this.pulse(0.5, 45, h.left ? 'left' : 'right'); }
      else if (!want && h.held) { h.held = false; this.pulse(0.2, 25, h.left ? 'left' : 'right'); }

      const glove = h.glove.root;
      if (h.held) {
        this.d.copy(this.p).sub(h.p0);
        if (h.left) {
          const before = pi.throttle; pi.throttle = clamp(h.v0 - this.d.z / THROTTLE_TRAVEL, 0, 1);
          if ((pi.throttle === 0 || pi.throttle === 1) && before !== pi.throttle) this.pulse(0.6, 35, 'left'); // end stops
        } else {
          stickHeld = true;
          // Hand travel and wrist tilt both deflect the stick: push it around or just roll the wrist.
          const rel = this.q.clone().multiply(h.q0.clone().invert()), s = rel.w < 0 ? -2 : 2, reach = STICK_LEN * Math.sin(STICK_TILT);
          const pitch = clamp(this.d.z / reach + (rel.x * s) / 0.62), roll = clamp(this.d.x / reach - (rel.z * s) / 0.62), k = Math.min(1, dt * 22);
          this.stick.pitch += (curve(pitch, 0.05, 0.35) - this.stick.pitch) * k; this.stick.roll += (curve(roll, 0.05, 0.35) - this.stick.roll) * k;
        }
        const anchor = h.left ? this.model.throttleGrip : this.model.stickGrip; anchor.updateWorldMatrix(true, false);
        // Snap the glove to the control; the anchor chain is only one level below the aircraft.
        const par = anchor.parent!; glove.position.copy(anchor.position).applyQuaternion(par.quaternion).add(par.position); glove.quaternion.copy(par.quaternion);
        glove.quaternion.multiply(this.q.setFromAxisAngle(this.d.set(1, 0, 0), h.left ? 0.15 : 0.1));
        if (h.left) { glove.quaternion.multiply(this.q.setFromAxisAngle(this.d.set(0, 0, 1), -1.45)); glove.position.y += 0.006; }
      } else { glove.position.copy(this.p); glove.quaternion.copy(this.q).multiply(GRIP_TO_GLOVE); }
      // A free hand near the switches points its index finger; touching a lever flips it once.
      const point = !h.held && !paused && this.model.switches.near(this.p); h.glove.update(h.held ? 0.92 : squeeze * 0.8, h.held ? 0.8 : trig, dt, point);
      if (paused) continue;
      if (point) {
        const tip = h.glove.fingertip(this.d), k = this.model.switches.touched(tip);
        if (h.poked) h.poked = !this.model.switches.clear(tip); else if (k >= 0) { h.poked = true; this.act.flip(k); this.pulse(0.7, 35, h.left ? 'left' : 'right'); }
      } else h.poked = false;

      if (h.left) { pi.yaw += curve(ax, 0.15); if (!h.held) pi.throttle -= curve(ay, 0.2) * dt * 0.7; }
      else if (h.held) pi.trim += curve(ay, 0.4) * dt * 0.25;
      else { pi.roll += curve(ax, 0.1); pi.pitch += curve(ay, 0.1); }
      if (h.left) pi.trigger = Math.max(pi.trigger, trig > 0.1 ? trig : 0); else pi.fire = Math.max(pi.fire, trig);
    }
    if (!stickHeld) { const k = Math.min(1, dt * 10); this.stick.pitch -= this.stick.pitch * k; this.stick.roll -= this.stick.roll * k; }
    pi.pitch += this.stick.pitch; pi.roll += this.stick.roll;
  }
}
