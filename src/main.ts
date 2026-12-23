import {
  ACESFilmicToneMapping, BackSide, DirectionalLight, Group, Matrix4, Mesh, PCFShadowMap, PerspectiveCamera, PMREMGenerator, Quaternion, Scene, ShaderMaterial,
  SphereGeometry, Vector3, WebGLRenderer, type WebGLRenderTarget,
} from 'three';
import { AutoPage, flip, newPanel, switchOn } from './aircraft/panel.ts';
import { AircraftModel, EYE } from './aircraft/model.ts';
import { FlightAudio } from './audio.ts';
import { DesktopInput, type Actions } from './input/desktop.ts';
import { Aircraft } from './sim/aircraft.ts';
import { ControlSystem, newPilotInput, resolveTrigger, STEERING, trimForSpeed, type SteeringId } from './sim/controls.ts';
import { Gunnery } from './sim/gunnery.ts';
import { Traffic } from './sim/traffic.ts';
import { TrafficView } from './world/trafficView.ts';
import { PLANE_IDS, PLANES, type PlaneId } from './sim/planes.ts';
import { applyTimeOfDay, TIMES, U } from './world/atmosphere.ts';
import { Clouds } from './world/clouds.ts';
import { GunneryView } from './world/gunneryView.ts';
import { SpeedFx } from './world/speedFx.ts';
import { RUNWAY } from './world/layout.ts';
import { Structures, Trees } from './world/scenery.ts';
import { makeSky } from './world/sky.ts';
import { makeNoiseTexture, Terrain } from './world/terrain.ts';
import { TerrainData } from './world/terrainData.ts';
import { XRControls } from './xr/xrControls.ts';
import { XRMenu, type MenuItem } from './xr/menu.ts';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);

const settings = { plane: 'trainer' as PlaneId, time: 'morning', start: 'runway', assist: true, steering: 'normal' as SteeringId, hostiles: false, panel: newPanel(), effects: true, comfort: true, sound: true };
try { Object.assign(settings, JSON.parse(localStorage.getItem('xrflight') ?? '{}')); } catch { /* storage unavailable or corrupt */ }
if (!(settings.time in TIMES)) settings.time = 'morning';
if (!PLANE_IDS.includes(settings.plane)) settings.plane = 'trainer';
settings.panel = { ...newPanel(), ...settings.panel };
if (!(settings.steering in STEERING)) settings.steering = 'normal';
const save = () => { try { localStorage.setItem('xrflight', JSON.stringify(settings)); } catch { /* private mode */ } };

async function main() {
  if (import.meta.env.DEV && params.has('emulate')) {
    const { XRDevice, metaQuest3 } = await import('iwer');
    const dev = new XRDevice(metaQuest3); dev.installRuntime({ forceInstall: true }); Object.assign(window, { xrDevice: dev });
  }
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = ACESFilmicToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = PCFShadowMap;
  renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType('local'); renderer.xr.setFoveation(0.8);
  document.body.prepend(renderer.domElement);

  // Standalone headsets have a mobile GPU, so thin out the vertex- and blend-heavy layers there.
  const standalone = params.has('lite') || /OculusBrowser|Quest|Pico|Android/i.test(navigator.userAgent);
  const data = await TerrainData.load(`${import.meta.env.BASE_URL}terrain.bin`);
  const scene = new Scene(), noise = makeNoiseTexture();
  const terrain = new Terrain(data, noise, standalone ? 2.1 : 2.6), trees = new Trees(data, terrain.uniforms.uSurf, noise, standalone ? 0.7 : 1), structures = new Structures(data), clouds = new Clouds(standalone ? 60 : 95), sky = makeSky(noise);
  scene.add(terrain.mesh, trees.group, structures.group, sky, clouds.mesh);

  const ac = new Aircraft(data), ctl = new ControlSystem(), pilot = newPilotInput(), audio = new FlightAudio();
  const guns = new Gunnery(data), gunView = new GunneryView(), fx = new SpeedFx(), traffic = new Traffic(data, guns), trafficView = new TrafficView(); scene.add(gunView.group, fx.group, trafficView.group); traffic.hostiles = settings.hostiles; ctl.steering = STEERING[settings.steering];
  ac.wind.set(1.6, 0, 2.6);
  const model = new AircraftModel(noise, terrain.uniforms.uSurf, terrain.uniforms.uMat); scene.add(model.group);
  const setPlane = () => { const s = (ac.spec = PLANES[settings.plane]), u = terrain.uniforms; model.setPlane(s); u.uAcWing.value.fromArray(s.shadow[0]); u.uAcBody.value.fromArray(s.shadow[1]); }; setPlane();
  const seat = new Group(); model.group.add(seat);
  const camera = new PerspectiveCamera(72, innerWidth / innerHeight, 0.06, 120000); camera.rotation.order = 'YXZ'; seat.add(camera);
  const chase = new PerspectiveCamera(55, innerWidth / innerHeight, 0.3, 120000); scene.add(chase);

  // Sunlight on the aircraft only: the world shades itself from the baked shadow map.
  const sun = new DirectionalLight(0xffffff, 1); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.008; sun.shadow.radius = 2;
  Object.assign(sun.shadow.camera, { left: -1.5, right: 1.5, top: 1.5, bottom: -1.5, near: 0.5, far: 14 }); scene.add(sun, sun.target);

  // Comfort vignette and fade share one head-centred sphere. The cockpit sits inside it, so only the outside world dims.
  const veil = new Mesh(new SphereGeometry(6, 32, 16), new ShaderMaterial({
    side: BackSide, transparent: true, depthWrite: false, uniforms: { uV: { value: 0 }, uF: { value: 0 }, uHurt: { value: 0 }, uDir: { value: new Vector3(0, 0, -1) } },
    vertexShader: 'varying vec3 vD; void main(){ vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'varying vec3 vD; uniform float uV, uF, uHurt; uniform vec3 uDir; void main(){ float a = acos(clamp(dot(normalize(vD), uDir), -1., 1.)); float e = mix(1.25, .5, uV); float k = max(smoothstep(e, e + .22, a) * min(1., uV * 4.) * .94, uF), h = uHurt * smoothstep(.35, 1., a) * .6 * (1. - uF); gl_FragColor = vec4(mix(vec3(.004), vec3(.55, .01, .0), h / max(.001, max(h, k))), max(h, k)); }',
  })); veil.frustumCulled = false; veil.renderOrder = 50; scene.add(veil);
  const vu = (veil.material as ShaderMaterial).uniforms;

  // ---- lighting presets
  const pmrem = new PMREMGenerator(renderer); let env: WebGLRenderTarget | null = null; const envScene = new Scene(); envScene.add(makeSky(noise, true));
  const setTime = () => {
    const t = TIMES[settings.time]; applyTimeOfDay(t); renderer.toneMappingExposure = t.exposure * 0.8; terrain.relight();
    U.uInCloud.value = 0; const e = pmrem.fromScene(envScene, 0, 0.1, 100); env?.dispose(); env = e; scene.environment = e.texture;
  };

  // ---- flight state
  let state: 'title' | 'flying' | 'paused' | 'crashed' = 'title', parked = true, crashT = 0, now = 0, external = false, hintUntil = 0, wasSuper = false, hurt = 0;
  const hint = (t: string, s = 4) => { $('hint').textContent = t; $('hint').hidden = false; hintUntil = now + s; };
  const seedTrim = () => { pilot.trim = trimForSpeed(Math.max(ac.spec.slow, ac.ias), ac.spec); };
  const reset = () => {
    Object.assign(pilot, newPilotInput()); ctl.assist = settings.assist; ctl.reset(); Object.assign(ac.surf, { elevator: 0, aileron: 0, rudder: 0, flaps: 0 }); ac.omega.set(0, 0, 0);
    if (settings.start === 'runway') { ac.reset(0, RUNWAY.elev + 1.075, RUNWAY.halfLen - 45, 0, 0); ac.power = 0; ac.rpm = 700; parked = true; pilot.flapNotch = 1; ac.surf.flaps = 0.5; }
    else { ac.reset(1400, 760, 4200, 338, ac.spec.cruise); ac.ias = ac.spec.cruise; pilot.throttle = 0.6; ac.power = 0.6; ac.rpm = 2200; parked = false; seedTrim(); ctl.reset(pilot.trim * 0.5, true); }
    crashT = 0; wasSuper = false; guns.reset(ac); traffic.reset(ac); fx.reset(); hurt = 0;
  };

  // ---- options, shared by the page and the in-headset menu
  const cycle = <T,>(l: T[], v: T) => l[(l.indexOf(v) + 1) % l.length], onOff = (b: boolean) => (b ? 'On' : 'Off');
  const setAssist = (v: boolean) => { settings.assist = ctl.assist = v; if (!v) seedTrim(); save(); };
  const opts: MenuItem[] = [
    { label: 'Aircraft', value: () => ac.spec.name, run: () => { settings.plane = cycle(PLANE_IDS, settings.plane); setPlane(); save(); reset(); } },
    { label: 'Time of day', value: () => TIMES[settings.time].name, run: () => { settings.time = cycle(Object.keys(TIMES), settings.time); setTime(); save(); } },
    { label: 'Start from', value: () => (settings.start === 'runway' ? 'Runway' : 'In the air'), run: () => { settings.start = cycle(['runway', 'air'], settings.start); save(); reset(); } },
    { label: 'Stability assist', value: () => onOff(settings.assist), run: () => setAssist(!settings.assist) },
    { label: 'Hostile squads', value: () => onOff(settings.hostiles), run: () => { settings.hostiles = !settings.hostiles; traffic.setHostiles(settings.hostiles); save(); } },
    { label: 'Steering', value: () => STEERING[settings.steering].name, run: () => { settings.steering = cycle(Object.keys(STEERING) as SteeringId[], settings.steering); ctl.steering = STEERING[settings.steering]; save(); } },
    { label: 'Speed effects', value: () => onOff(settings.effects), run: () => { settings.effects = !settings.effects; save(); } },
    { label: 'Comfort vignette (VR)', value: () => onOff(settings.comfort), run: () => { settings.comfort = !settings.comfort; save(); } },
    { label: 'Sound', value: () => onOff(settings.sound), run: () => { settings.sound = !settings.sound; audio.muted = !settings.sound; save(); } },
  ];
  audio.muted = !settings.sound;
  const drawOpts = () => { const box = $('opts'), f = document.activeElement?.getAttribute('data-i'); box.replaceChildren(...opts.map((o, i) => { const b = document.createElement('button'); b.dataset.i = `${i}`; const v = document.createElement('b'); v.textContent = o.value!(); b.append(o.label, v); b.onclick = () => { o.run(); drawOpts(); }; return b; })); if (f) box.querySelector<HTMLElement>(`[data-i="${f}"]`)?.focus(); };

  const setPaused = (on: boolean) => {
    if (on && state !== 'flying') return; if (!on && state === 'crashed') return;
    state = on ? 'paused' : 'flying'; const xr = renderer.xr.isPresenting;
    menu.show(on && xr); $('ui').hidden = !on || xr; $('menuKey').hidden = on || xr; $('fly').textContent = 'Resume'; $('status').textContent = 'Paused'; drawOpts();
  };
  let recenter = 0;
  const actions: Actions = {
    menu: () => setPaused(state === 'flying'), recenter: () => { recenter = 1; if (!renderer.xr.isPresenting) camera.rotation.set(LOOK, 0, 0); },
    restart: () => { if (state !== 'title') { reset(); if (state === 'crashed') state = 'flying'; } }, camera: () => { external = !external; },
    flaps: (d) => { if (state !== 'flying') return; pilot.flapNotch = Math.max(0, Math.min(2, pilot.flapNotch + d)); xr.pulse(0.3, 30, 'right'); if (!renderer.xr.isPresenting) hint(`Flaps ${['up', 'half', 'full'][pilot.flapNotch]}`, 2); },
    flip: (i) => { if (state !== 'flying') return; const t = i === 7 ? (setAssist(!settings.assist), `Stability assist ${settings.assist ? 'on' : 'off'}`) : flip(settings.panel, i); audio.click(); save(); if (!renderer.xr.isPresenting) hint(t, 1.8); },
    assist: () => { setAssist(!settings.assist); hint(`Stability assist ${settings.assist ? 'on' : 'off'}`, 2); },
  };
  const desk = new DesktopInput(actions), xr = new XRControls(renderer, seat, model, actions);
  const menu = new XRMenu([{ label: 'Resume', run: () => setPaused(false) }, { label: 'Restart flight', run: () => { reset(); setPaused(false); } }, ...opts, { label: 'Exit VR', run: () => void renderer.xr.getSession()?.end() }], model.group, EYE);

  // ---- desktop view
  const LOOK = -0.12, home = () => { camera.position.set(0, 0, 0); camera.rotation.set(LOOK, 0, 0); camera.fov = 72; camera.updateProjectionMatrix(); seat.position.copy(EYE); seat.rotation.set(0, 0, 0); };
  home(); let drag = false, cy = 0, cp = 0.16;
  renderer.domElement.addEventListener('pointerdown', (e) => { drag = true; renderer.domElement.setPointerCapture(e.pointerId); });
  renderer.domElement.addEventListener('pointerup', () => { drag = false; }); renderer.domElement.addEventListener('pointercancel', () => { drag = false; });
  renderer.domElement.addEventListener('pointermove', (e) => { if (!drag) return; const k = 0.0035; if (external) { cy -= e.movementX * k; cp = Math.max(-0.3, Math.min(1.3, cp + e.movementY * k)); } else { camera.rotation.y = Math.max(-2.6, Math.min(2.6, camera.rotation.y + e.movementX * k)); camera.rotation.x = Math.max(-1.3, Math.min(1.4, camera.rotation.x + e.movementY * k)); } });
  // Panel switches can be clicked on screen. A press that turns into a drag is a look around instead.
  const at = new Vector3(); let downX = 0, downY = 0;
  const switchAt = (x: number, y: number) => {
    if (external || state !== 'flying' || renderer.xr.isPresenting) return -1; let best = -1, d = 30;
    for (let i = 0; i < 9; i++) { model.group.localToWorld(model.switches.tip(i, at)).project(camera); if (at.z > 1) continue; const l = Math.hypot(((at.x + 1) / 2) * innerWidth - x, ((1 - at.y) / 2) * innerHeight - y); if (l < d) { d = l; best = i; } } return best;
  };
  renderer.domElement.addEventListener('pointerdown', (e) => { downX = e.clientX; downY = e.clientY; });
  renderer.domElement.addEventListener('pointerup', (e) => { if (Math.hypot(e.clientX - downX, e.clientY - downY) < 6) { const i = switchAt(e.clientX, e.clientY); if (i >= 0) actions.flip(i); } });
  renderer.domElement.addEventListener('pointermove', (e) => { if (!drag) renderer.domElement.style.cursor = switchAt(e.clientX, e.clientY) >= 0 ? 'pointer' : ''; });
  addEventListener('resize', () => { if (renderer.xr.isPresenting) return; renderer.setSize(innerWidth, innerHeight); for (const c of [camera, chase]) { c.aspect = innerWidth / innerHeight; c.updateProjectionMatrix(); } });
  addEventListener('visibilitychange', () => { if (document.hidden && !renderer.xr.isPresenting) setPaused(true); });

  const begin = () => { audio.start(); if (state === 'title') reset(); state = 'flying'; $('ui').hidden = true; menu.show(false); };
  $('fly').onclick = () => { begin(); $('menuKey').hidden = false; ($('fly') as HTMLElement).blur(); hint(settings.start === 'runway' ? `Hold Shift for full throttle, then pull back gently (Down or S) at ${ac.spec.rotate} knots${ac.spec.engine.boost ? '. X for boost' : ''}. Space to shoot` : `You have control. Arrows or WASD to fly${ac.spec.engine.boost ? ', Shift for throttle, X for boost' : ''}, Space to shoot`, 8); };
  $('menuKey').onclick = () => actions.menu();
  $('vr').onclick = async () => {
    try {
      const s = await navigator.xr!.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'layers'] }); external = false; begin(); $('menuKey').hidden = true; $('hint').hidden = true;
      await renderer.xr.setSession(s); recenter = 1;
      const rates = s.supportedFrameRates; if (rates?.length && s.updateTargetFrameRate) void s.updateTargetFrameRate(rates.includes(72) ? 72 : rates[0]).catch(() => {});
      s.addEventListener('visibilitychange', () => { if (s.visibilityState !== 'visible') setPaused(true); });
      s.addEventListener('end', () => { home(); if (state === 'crashed') { reset(); state = 'flying'; } menu.show(false); state = 'paused'; $('ui').hidden = false; $('fly').textContent = 'Resume'; $('status').textContent = 'Paused'; drawOpts(); dispatchEvent(new Event('resize')); });
    } catch (e) { $('status').textContent = `Could not start VR: ${(e as Error).message}`; }
  };

  // ---- frame loop
  const autoPage = new AutoPage(); const eye = new Vector3(), fwd = new Vector3(), hq = new Quaternion(), m4 = new Matrix4(), lastV = new Vector3(), tmp = new Vector3(); let last = 0, lit = 1, vig = 0, buzz = 0;
  const ref = () => renderer.xr.getReferenceSpace();
  let hookedRef: XRReferenceSpace | null = null;

  const frame = (time: number, xf?: XRFrame) => {
    const dt = Math.min(0.05, Math.max(0.001, (time - last) / 1000)); last = time; now += dt;
    const presenting = renderer.xr.isPresenting;
    if (presenting && xf) {
      const r = ref(); if (r && r !== hookedRef) { hookedRef = r; r.addEventListener('reset', () => { recenter = 1; }); }
      const vp = r && xf.getViewerPose(r);
      if (vp) {
        const { position: p, orientation: o } = vp.transform; hq.set(o.x, o.y, o.z, o.w);
        if (recenter && !vp.emulatedPosition) {
          // Put the pilot's eyes at the design eye point, facing the nose, wherever they sit in the room.
          fwd.set(0, 0, -1).applyQuaternion(hq); const yaw = Math.atan2(-fwd.x, -fwd.z); seat.rotation.set(0, -yaw, 0);
          seat.position.set(p.x, p.y, p.z).applyQuaternion(seat.quaternion).negate().add(EYE); recenter = 0;
        }
        eye.set(p.x, p.y, p.z).applyQuaternion(seat.quaternion).add(seat.position); fwd.set(0, 0, -1).applyQuaternion(hq).applyQuaternion(seat.quaternion);
      }
    }

    // Input
    pilot.pitch = pilot.roll = pilot.yaw = pilot.brake = pilot.trigger = pilot.boost = pilot.fire = 0; const thr = pilot.throttle;
    if (state === 'flying' || state === 'crashed') desk.update(dt, pilot);
    xr.update(dt, pilot, state !== 'flying'); menu.update(xr);
    const c = (v: number, a = -1) => Math.max(a, Math.min(1, v)); pilot.pitch = c(pilot.pitch); pilot.roll = c(pilot.roll); pilot.yaw = c(pilot.yaw); pilot.throttle = c(pilot.throttle, 0); pilot.trim = c(pilot.trim);
    if (state !== 'flying') pilot.throttle = thr;
    resolveTrigger(pilot, ac.spec);
    if (pilot.throttle > 0.25) parked = false; if (parked) pilot.brake = 1;

    // Simulation
    if (state === 'flying') {
      ctl.update(dt, ac, pilot); ac.update(dt); guns.update(dt, ac, pilot.fire > 0.4); traffic.update(dt, ac); hurt = Math.max(0, hurt - dt * 2.2);
      const say = (t: string, s: number) => { if (!presenting) hint(t, s); };
      for (const e of guns.events) {
        const near = Math.max(0, 1 - e.p.distanceTo(ac.pos) / 1600);
        if (e.kind === 'shot') { if (e.mine) { audio.shot(); xr.pulse(0.4, 25, 'right'); } else if (near > 0.3) audio.shot(near * near * 0.5); }
        else if (e.kind === 'pop') { if (e.mine) { audio.pop(); xr.pulse(0.8, 70); say(`Hit! ${guns.score}`, 1.2); } else if (near > 0.2) audio.pop(near * 0.5); }
        else if (e.kind === 'hit') { audio.tick(); xr.pulse(0.6, 35, 'right'); }
        else if (e.kind === 'hurt') { hurt = 1; audio.clang(); xr.pulse(0.9, 110); }
        else if (e.kind === 'boom') { if (near > 0.05 || e.mine) audio.explode(Math.max(0.25, near)); if (e.mine) { xr.pulse(1, 160); say(e.color ? `Shot down! ${guns.score}` : 'You shot down a peaceful plane', 2); } }
        else if (e.kind === 'angry') { audio.alert(); say('Now they are shooting back!', 2.5); }
        else if (e.kind === 'squad') { audio.alert(); xr.pulse(0.6, 200); say('Hostile squad behind you!', 3); }
      }
      if (ac.mach > 1.005 && !wasSuper) { wasSuper = true; audio.boom(); xr.pulse(1, 220); if (!presenting) hint('Supersonic!', 2.5); } else if (ac.mach < 0.97) wasSuper = false;
      if (ac.touchdown > 0.3) { audio.thump(ac.touchdown); xr.pulse(Math.min(1, 0.3 + ac.touchdown * 0.35), 90); }
      buzz -= dt; if (buzz <= 0) { const b = ac.stall > 0.25 ? 0.5 * ac.stall + 0.15 : ac.onGround && ac.groundSpeed > 4 ? Math.min(0.18, ac.groundSpeed * 0.006) : ac.boost * 0.22; if (b) xr.pulse(b, 55, 'right'); buzz = 0.06; }
      if (ac.crashed) { state = 'crashed'; crashT = 0; audio.thump(3); xr.pulse(1, 250); if (!presenting) hint(`${ac.crashed}. Restarting…`, 2.6); }
    } else if (state === 'crashed') { crashT += dt; if (crashT > 2.4) { reset(); state = 'flying'; } }
    audio.update(ac, state === 'flying');

    // Aircraft and cameras
    model.group.position.copy(ac.pos); model.group.quaternion.copy(ac.quat); model.update(ac, pilot, dt, now); { const agl = ac.pos.y - data.height(ac.pos.x, ac.pos.z), auto = autoPage.update(ac, pilot, traffic, agl, state === 'flying' ? dt : 0); model.switches.update((i) => switchOn(settings.panel, settings.assist, i), settings.panel.light); model.gauges.update(ac, pilot, ctl.assist, parked, dt, now, guns.score, traffic, settings.panel, auto, agl); }
    const title = state === 'title', out = !presenting && (external || title); model.setExternal(out); let cam = camera;
    if (out) {
      cam = chase; const a = ac.attitude(), h = title ? now * 0.05 + 2.4 : -a.heading + cy, d = (title ? 9.5 : 11 + ac.boost * 1.5) * ac.spec.size, p = title ? 0.11 : cp;
      chase.position.set(Math.sin(h) * Math.cos(p) * d, Math.sin(p) * d + 0.8, Math.cos(h) * Math.cos(p) * d).add(ac.pos); chase.position.y = Math.max(chase.position.y, data.height(chase.position.x, chase.position.z) + 0.6); tmp.copy(ac.pos);
      if (title) { tmp.x -= Math.cos(h) * 2.6; tmp.z += Math.sin(h) * 2.6; tmp.y += 0.5; } chase.lookAt(tmp); chase.updateMatrixWorld(); eye.copy(chase.position); chase.getWorldDirection(fwd);
    } else {
      // On screen, speed widens the view a little. Never in a headset, where the view must match the real one.
      if (!presenting && state === 'flying') { const f = 72 + Math.min(10, (ac.airspeed / 330) * 10) + ac.boost * 6; if (Math.abs(f - camera.fov) > 0.05) { camera.fov += (f - camera.fov) * Math.min(1, dt * 3); camera.updateProjectionMatrix(); } }
      if (!presenting) { eye.copy(camera.position).add(seat.position); fwd.set(0, 0, -1).applyQuaternion(camera.quaternion); }
      veil.position.copy(eye); vu.uDir.value.copy(fwd); eye.applyQuaternion(ac.quat).add(ac.pos); veil.position.copy(eye); fwd.applyQuaternion(ac.quat); vu.uDir.value.copy(fwd);
    }

    const hud = settings.panel.sight && (state === 'flying' || state === 'paused'); trafficView.update(traffic, guns, ac, eye, state === 'flying' ? dt : 0, hud); gunView.update(guns, ac, eye, state === 'flying' ? dt : 0, hud); fx.update(ac, eye, state === 'flying' ? dt : 0, settings.effects && !title);

    // Vignette follows felt rotation, quick to close and slow to open.
    const rot = Math.hypot(ac.omega.x * 1.1, ac.omega.y, ac.omega.z * 0.75), wantV = presenting && settings.comfort && state === 'flying' ? Math.min(1, Math.max(0, (rot - 0.22) / 1.1)) : 0;
    vig += (wantV - vig) * Math.min(1, dt * (wantV > vig ? 5 : 1.6)); vu.uV.value = vig; const fade = state === 'crashed' ? Math.min(1, crashT * 1.6) : Math.max(0, vu.uF.value - dt * 1.5); vu.uF.value = fade; vu.uHurt.value = hurt; veil.visible = vig > 0.01 || fade > 0.01 || hurt > 0.01; (veil.material as ShaderMaterial).depthTest = fade <= 0.01;

    // World
    U.uTime.value = now; U.uEye.value.copy(eye); structures.update(eye, ac.wind, now); trees.update(eye, title ? 12 : 3); clouds.update(eye, state === 'paused' ? 0 : dt);
    terrain.update(eye, fwd, presenting ? 1.15 : Math.atan(Math.tan((cam.fov * Math.PI) / 360) * Math.hypot(1, cam.aspect)) + 0.05);
    terrain.uniforms.uAcPos.value.copy(ac.pos); terrain.uniforms.uAcInv.value.setFromMatrix4(m4.makeRotationFromQuaternion(hq.copy(ac.quat).conjugate())); const agl = ac.pos.y - data.height(ac.pos.x, ac.pos.z); terrain.uniforms.uAcLow.value = Math.max(0, 1 - agl / 220);
    lit += (terrain.sunAt(ac.pos.x, ac.pos.y, ac.pos.z) * (1 - U.uInCloud.value * 0.9) - lit) * Math.min(1, dt * 3);
    const E = U.uSunE.value, I = Math.max(E.r, E.g, E.b); sun.color.setRGB(E.r / I, E.g / I, E.b / I); sun.intensity = I * lit;
    const s = out ? 4.6 * ac.spec.size : 1.5, sc = sun.shadow.camera; if (sc.right !== s) { sc.left = sc.bottom = -s; sc.right = sc.top = s; sc.updateProjectionMatrix(); sun.shadow.normalBias = out ? 0.03 : 0.012; }
    sun.target.position.set(0, 0.3, out ? 0.6 : 0.1).applyQuaternion(ac.quat).add(ac.pos); sun.position.copy(U.uSunDir.value).multiplyScalar(7).add(sun.target.position);
    if (!$('hint').hidden && now > hintUntil) $('hint').hidden = true;
    lastV.copy(ac.vel); renderer.render(scene, cam);
  };

  setTime(); reset(); drawOpts();
  const vrOk = (await navigator.xr?.isSessionSupported('immersive-vr').catch(() => false)) ?? false;
  $<HTMLButtonElement>('vr').disabled = !vrOk; $<HTMLButtonElement>('fly').disabled = false;
  $('status').textContent = vrOk ? 'A light aircraft, a mountainous island, and a runway to come back to.' : window.isSecureContext ? 'No VR headset found, so this will run on screen. Open the page in your headset browser to fly in VR.' : 'VR needs an https address or localhost. You can still fly on screen.';
  renderer.setAnimationLoop(frame);
  if (import.meta.env.DEV) { const { runDevPose, runXrTest } = await import('./dev.ts'); if (params.has('emulate')) runXrTest({ ac, pilot, seat, camera, menuOpen: () => menu.open, getState: () => state, settings, reach: (i) => { const h = xr.hands.find((x) => !x.left)!; return model.switches.tip(i, new Vector3()).sub(h.glove.fingertip(new Vector3())); } }); runDevPose({ ac, pilot, settings, camera, renderer, setTime, setPlane, guns, traffic, start: () => { begin(); }, freeze: () => { state = 'paused'; }, setExternal: (v) => { external = v; } }); }
  if (import.meta.env.DEV) Object.assign(window, { sim: { ac, ctl, pilot, settings, renderer, camera, seat, model, menu, setTime, reset, clouds, terrain, data, get state() { return state; }, hold: (v: boolean) => { state = v ? 'paused' : 'flying'; } } });
}

main().catch((e: Error) => { console.error(e); $('status').textContent = `Could not start: ${e.message}`; });
