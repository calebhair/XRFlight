import type { XRDevice } from 'iwer';
import type { Object3D, PerspectiveCamera, WebGLRenderer } from 'three';
import { Euler, Quaternion, Vector3 } from 'three';
import type { Aircraft } from './sim/aircraft.ts';
import type { PilotInput } from './sim/controls.ts';
import type { Gunnery } from './sim/gunnery.ts';
import type { Traffic } from './sim/traffic.ts';
import { PLANES, type PlaneId } from './sim/planes.ts';

interface Ctx { ac: Aircraft; pilot: PilotInput; settings: { time: string; plane: PlaneId }; camera: PerspectiveCamera; renderer: WebGLRenderer; setTime(): void; guns: Gunnery; traffic: Traffic; setPlane(): void; start(): void; freeze(): void; setExternal(v: boolean): void }

const VIEWS = [
  'pose=1400,760,4200,338,2,0&freeze&look=0,-50&time=morning',
  'pose=-1500,300,2500,40,0,20&freeze&ext',
  'pose=9000,500,-6500,275,0,-15&freeze',
  'pose=2000,220,7500,350,3,0&freeze&time=sunset',
  'pose=0,60,1350,0,-3,0&freeze&time=midday',
  'pose=-3000,1750,-7000,60,-4,10&freeze&time=midday&stats',
];

/**
 * Development only: jump straight to a view for visual checks, e.g.
 * #pose=0,900,3000,350,-3,15&look=20,-10&time=sunset&freeze   (x, altitude, z, heading, pitch, bank)
 * Add &plane=trainer|racer|jet, &bots (planes close ahead), &boost, &fire, &mach=1, &g=5, &ext for the chase camera and &stats for a frame-cost readout. With any pose loaded, N steps through VIEWS.
 */
export function runDevPose(c: Ctx) {
  let i = 0; const first = location.hash.slice(1); if (!first) return;
  apply(c, first); addEventListener('keydown', (e) => { if (e.code === 'KeyN') apply(c, VIEWS[i++ % VIEWS.length]); });
}
function apply(c: Ctx, view: string) {
  const q = new URLSearchParams(view), nums = (k: string) => q.get(k)?.split(',').map(Number), D = Math.PI / 180;
  if (q.has('time') && q.get('time') !== c.settings.time) { c.settings.time = q.get('time')!; c.setTime(); }
  const pl = q.get('plane'); if (pl && pl in PLANES) { c.settings.plane = pl as PlaneId; c.setPlane(); }
  const p = nums('pose');
  if (p) {
    c.start(); c.ac.reset(p[0], p[1], p[2], p[3] ?? 0, c.ac.spec.cruise); c.ac.quat.setFromEuler(new Euler((p[4] ?? 0) * D, -(p[3] ?? 0) * D, -(p[5] ?? 0) * D, 'YXZ'));
    c.pilot.throttle = 0.6; c.pilot.flapNotch = 0; c.ac.rpm = 2200; c.ac.ias = c.ac.spec.cruise; c.ac.boost = q.has('boost') ? 1 : 0; c.ac.airspeed = c.ac.spec.cruise; c.ac.mach = Number(q.get('mach') ?? 0); c.ac.gLoad = Number(q.get('g') ?? 1);
    c.guns.reset(c.ac); c.traffic.reset(c.ac);
    if (q.has('bots')) c.traffic.bots.forEach((b, k) => { b.state = b.peaceful ? 'calm' : 'hostile'; b.hp = 40; b.p.set((k - 3) * 11, 3 + (k % 2) * 5, -45 - k * 9).applyQuaternion(c.ac.quat).add(c.ac.pos); b.quat.copy(c.ac.quat).multiply(new Quaternion().setFromEuler(new Euler(0.1, (k - 3) * 0.5, (k - 3) * 0.2))); b.fwd.set(0, 0, -1).applyQuaternion(b.quat); b.speed = c.ac.spec.cruise; b.v.copy(b.fwd).multiplyScalar(b.speed); });
    if (q.has('fire')) for (let k = 0; k < 60; k++) c.guns.update(1 / 72, c.ac, true); if (q.has('freeze')) c.freeze(); c.setExternal(q.has('ext'));
  }
  const l = nums('look') ?? [0, -7]; c.camera.rotation.set((l[1] ?? 0) * D, -l[0] * D, 0); if (q.has('fov')) { c.camera.fov = Number(q.get('fov')); c.camera.updateProjectionMatrix(); }
  if (q.has('stats') && !document.getElementById('stats')) {
    const d = document.createElement('pre'); d.id = 'stats'; d.style.cssText = 'position:fixed;top:0;left:0;margin:8px;padding:6px;background:#000a;font-size:12px'; document.body.append(d);
    let n = 0, t0 = performance.now(); const tick = () => { n++; const t = performance.now(); if (t - t0 > 1000) { const i = c.renderer.info.render; d.textContent = `${((n * 1000) / (t - t0)).toFixed(0)} fps  ${i.calls} calls  ${(i.triangles / 1000).toFixed(0)}k tris`; n = 0; t0 = t; } requestAnimationFrame(tick); }; tick();
  }
}

interface XrCtx { ac: Aircraft; pilot: PilotInput; seat: Object3D; camera: PerspectiveCamera; menuOpen(): boolean; getState(): string; settings: { time: string; start: string; panel: { page: string; mapNear: boolean } }; reach(i: number): Vector3 }
/** Development only: with ?emulate, press J in VR to drive emulated Quest controllers through every control and report. */
export function runXrTest(c: XrCtx) {
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  addEventListener('keydown', async (e) => {
    if (e.code !== 'KeyJ') return;
    const dev = (window as unknown as { xrDevice: XRDevice }).xrDevice, L = dev.controllers.left!, R = dev.controllers.right!, out: string[] = [];
    const ok = (n: string, v: boolean, i: unknown = '') => out.push(`${v ? 'ok  ' : 'FAIL'} ${n} ${typeof i === 'number' ? i.toFixed(2) : i}`);
    ok('VR session is running', !!dev.activeSession);
    const turn = (o: { quaternion: { set(x: number, y: number, z: number, w: number): unknown } }, x: number, y: number, z: number, a: number) => { const q = new Quaternion().setFromAxisAngle(new Vector3(x, y, z), a); o.quaternion.set(q.x, q.y, q.z, q.w); };
    const press = async (h: typeof L, b: string, ms = 90) => { h.updateButtonValue(b, 1); await wait(ms); h.updateButtonValue(b, 0); await wait(90); };
    dev.stereoEnabled = true; dev.position.set(0.4, 1.2, -0.3); turn(dev, 0, 1, 0, 0.6); await wait(200);
    await press(L, 'x-button'); const eye = c.camera.getWorldPosition(new Vector3()); c.seat.parent!.worldToLocal(eye);
    ok('recentre puts eyes at design point', eye.distanceTo(new Vector3(-0.0315, 0.79, 0.36)) < 0.02 /* camera reports the left eye */, eye.toArray().map((v) => v.toFixed(2)).join());
    const f = c.camera.getWorldDirection(new Vector3()).applyQuaternion(c.ac.quat.clone().invert()); ok('recentre faces the nose', f.z < -0.98, f.z);
    dev.position.set(0, 1.2, 0); dev.quaternion.set(0, 0, 0, 1); R.position.set(0.14, 0.72, -0.34); L.position.set(-0.3, 0.72, -0.3); await wait(150); await press(L, 'x-button');
    // Throttle: grab and slide forward.
    L.updateButtonValue('squeeze', 1); await wait(150); const t0 = c.pilot.throttle; L.position.set(-0.3, 0.72, -0.42); await wait(200); ok('left grip slides throttle', c.pilot.throttle - t0 > 0.5, c.pilot.throttle);
    L.position.set(-0.3, 0.72, -0.55); await wait(150); ok('throttle reaches full', c.pilot.throttle === 1, c.pilot.throttle); L.updateButtonValue('squeeze', 0); await wait(150); ok('throttle stays when released', c.pilot.throttle === 1);
    // Stick: grab anywhere, move, tilt, release.
    R.updateButtonValue('squeeze', 1); await wait(150); ok('grab does not jolt the stick', Math.abs(c.pilot.roll) + Math.abs(c.pilot.pitch) < 0.02, c.pilot.roll);
    R.position.set(0.22, 0.72, -0.34); await wait(200); ok('hand right rolls right', c.pilot.roll > 0.3, c.pilot.roll);
    R.position.set(0.14, 0.72, -0.26); await wait(200); ok('hand back pitches up', c.pilot.pitch > 0.3 && Math.abs(c.pilot.roll) < 0.1, c.pilot.pitch);
    R.position.set(0.14, 0.72, -0.34); turn(R, 0, 0, 1, -0.4); await wait(200); ok('wrist tilt rolls right', c.pilot.roll > 0.3, c.pilot.roll);
    R.quaternion.set(0, 0, 0, 1); R.updateButtonValue('squeeze', 0); await wait(500); ok('stick centres on release', Math.abs(c.pilot.roll) + Math.abs(c.pilot.pitch) < 0.03, c.pilot.roll);
    // Thumbsticks and buttons.
    R.updateAxis('thumbstick', 'x-axis', 1); L.updateAxis('thumbstick', 'x-axis', -1); await wait(150); ok('thumbsticks roll and rudder', c.pilot.roll > 0.9 && c.pilot.yaw < -0.9, `${c.pilot.roll.toFixed(2)} ${c.pilot.yaw.toFixed(2)}`); R.updateAxis('thumbstick', 'x-axis', 0); L.updateAxis('thumbstick', 'x-axis', 0);
    const f0 = c.pilot.flapNotch; await press(R, 'a-button'); const f1 = c.pilot.flapNotch; await press(R, 'b-button'); ok('A/B move flaps', f1 === Math.min(2, f0 + 1) && c.pilot.flapNotch === f1 - 1, `${f0} ${f1} ${c.pilot.flapNotch}`);
    L.updateButtonValue('trigger', 1); await wait(120); ok('left trigger brakes or boosts', c.pilot.brake + c.pilot.boost > 0.9, `brake ${c.pilot.brake} boost ${c.pilot.boost}`); L.updateButtonValue('trigger', 0);
    R.updateButtonValue('trigger', 1); await wait(120); ok('right trigger fires', c.pilot.fire > 0.9 && c.pilot.boost === 0, c.pilot.fire); R.updateButtonValue('trigger', 0); await wait(90);
    // Panel switches: point the right hand at the panel and push the fingertip onto a lever.
    const poke = async (i: number) => {
      R.position.set(0, 0.72, -0.62); R.quaternion.set(0, 0, 0, 1); await wait(350);
      for (let k = 0; k < 4; k++) { const d = c.reach(i); R.position.set(R.position.x + d.x, R.position.y + d.y, R.position.z + d.z + 0.05); await wait(90); }
      R.position.set(R.position.x, R.position.y, R.position.z - 0.055); await wait(200); R.position.set(R.position.x, R.position.y, R.position.z + 0.12); await wait(150);
    };
    c.settings.panel.page = 'auto'; await poke(3); ok('finger flips the NAV switch once', c.settings.panel.page === 'nav', c.settings.panel.page); const near = c.settings.panel.mapNear; await poke(5); ok('finger flips the MAP switch once', c.settings.panel.mapNear !== near && c.settings.panel.page === 'nav'); await poke(0); ok('AUTO switch goes back to automatic', c.settings.panel.page === 'auto', c.settings.panel.page);
    // Menu: open, point at the "Time of day" row, select, then resume.
    await press(L, 'y-button'); ok('Y pauses and opens the menu', c.menuOpen() && c.getState() === 'paused');
    const rows = 12, ROW = 0.088, h = ROW * (rows + 1.9), aim = (r: number) => { const y = 1.2 - 0.06 + h / 2 - ROW * (r + 1.65), o = [0.15, 0.95, -0.3], d = new Vector3(-0.1 - o[0], y - o[1], -1.3 - o[2]).normalize(); R.position.set(o[0], o[1], o[2]); const q = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), d); R.quaternion.set(q.x, q.y, q.z, q.w); };
    const t = c.settings.time; aim(3); await wait(200); await press(R, 'trigger'); await wait(900); ok('ray selects a menu row', c.settings.time !== t, c.settings.time);
    if (e.shiftKey) { aim(5); await wait(300); show(); return; }
    aim(0); await wait(200); await press(R, 'trigger'); ok('Resume closes the menu', !c.menuOpen() && c.getState() === 'flying');
    R.position.set(0.14, 0.72, -0.34); R.quaternion.set(0, 0, 0, 1); L.updateButtonValue('squeeze', 1); R.updateButtonValue('squeeze', 1); dev.position.set(-0.05, 0.98, -0.12); turn(dev, 1, 0, 0, -0.95); await wait(500); show();
    function show() { document.getElementById('xrtest')?.remove(); const d = document.createElement('pre'); d.id = 'xrtest'; d.style.cssText = 'position:fixed;top:0;left:0;margin:0;padding:6px;background:#000a;font-size:11px;z-index:99999'; d.textContent = out.join('\n'); document.body.append(d); }
  });
}
