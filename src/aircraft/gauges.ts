import { BoxGeometry, CanvasTexture, CircleGeometry, Color, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, ShaderMaterial, SRGBColorSpace, TorusGeometry, Vector2, Vector3, type IUniform } from 'three';
import type { Aircraft } from '../sim/aircraft.ts';
import type { PilotInput } from '../sim/controls.ts';
import { pageRows, type Page, type PanelState } from './panel.ts';
import { isFlying, isFoe, isLanded, type Traffic } from '../sim/traffic.ts';
import { PLANES, type PlaneSpec } from '../sim/planes.ts';
import { OUT } from '../world/atmosphere.ts';
import { MAP_SIZE } from '../world/layout.ts';

const KT = 1.94384, FT = 3.28084, C = 512, R = 0.049;
type G = CanvasRenderingContext2D;
const rad = (d: number) => (d * Math.PI) / 180;
const polar = (r: number, deg: number): [number, number] => [Math.sin(rad(deg)) * r, -Math.cos(rad(deg)) * r];

const asiDeg = (kt: number, a: PlaneSpec['asi']) => Math.max(0, Math.min(330, ((kt - a.min) * 330) / (a.max - a.min)));
const rpmDeg = (rpm: number) => -125 + (rpm / 3000) * 250;
const vsiDeg = (fpm: number) => -90 + Math.max(-165, Math.min(165, fpm * 0.0825));
const gDeg = (g: number) => -90 + (Math.max(-3, Math.min(7, g)) - 1) * 27;

function tick(g: G, deg: number, r0: number, r1: number, w: number, c = '#f4f4ee') { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.moveTo(...polar(r0, deg)); g.lineTo(...polar(r1, deg)); g.stroke(); }
function label(g: G, t: string, deg: number, r: number, size = 46) { g.font = `600 ${size}px "Arial Narrow", Arial, sans-serif`; g.fillStyle = '#f4f4ee'; const [x, y] = polar(r, deg); g.fillText(t, x, y + 2); }
function arc(g: G, a: number, b: number, r: number, w: number, c: string) { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(0, 0, r, rad(a - 90), rad(b - 90)); g.stroke(); }

/** All static dial faces on one atlas, so the panel costs no per-frame texture uploads. */
function drawFaces(cv: HTMLCanvasElement, spec: PlaneSpec) {
  const A = spec.asi, asi = (kt: number) => asiDeg(kt, A), jet = spec.engine.kind === 'jet';
  const g = cv.getContext('2d')!; g.setTransform(1, 0, 0, 1, 0, 0); g.textAlign = 'center'; g.textBaseline = 'middle';
  const draw: ((g: G) => void)[] = [
    (g) => { // airspeed
      arc(g, asi(A.white[0]), asi(A.white[1]), 204, 11, '#f4f4ee'); arc(g, asi(A.green[0]), asi(A.green[1]), 222, 15, '#3fae4a'); arc(g, asi(A.green[1]), asi(A.red), 222, 15, '#e3b81f');
      for (let k = Math.ceil((A.min + 1) / A.tick) * A.tick; k <= A.max; k += A.tick) tick(g, asi(k), 236, k % A.label ? 212 : 196, k % A.label ? 4 : 7);
      for (let k = Math.ceil((A.min + 1) / A.label) * A.label; k < A.max; k += A.label) label(g, `${k}`, asi(k), 158, A.max > 220 ? 42 : 45);
      tick(g, asi(A.red), 240, 188, 11, '#e0322a'); g.font = '600 30px Arial'; g.fillText('AIRSPEED', 0, -56); g.fillText('KNOTS', 0, 70);
    },
    () => {},
    (g) => { // altimeter
      for (let k = 0; k < 50; k++) tick(g, k * 7.2, 238, k % 5 ? 218 : 196, k % 5 ? 3 : 7);
      for (let k = 0; k < 10; k++) label(g, `${k}`, k * 36, 160, 62); g.font = '600 30px Arial'; g.fillText('ALT', 0, -70); g.fillText('FEET', 0, 74);
    },
    (g) => { // engine speed: rpm, or percent for a turbine (100% = 2700 on the shared scale)
      if (jet) {
        arc(g, rpmDeg(27 * 55), rpmDeg(2700), 224, 15, '#3fae4a'); tick(g, rpmDeg(2700), 240, 188, 11, '#e0322a');
        for (let k = 0; k <= 110; k += 5) tick(g, rpmDeg(k * 27), 236, k % 20 ? 212 : 196, k % 20 ? 4 : 7);
        for (let k = 0; k <= 100; k += 20) label(g, `${k}`, rpmDeg(k * 27), 158, 44); g.font = '600 32px Arial'; g.fillText('ENGINE', 0, 92); g.fillText('%', 0, 128); return;
      }
      arc(g, rpmDeg(1800), rpmDeg(2700), 224, 15, '#3fae4a'); tick(g, rpmDeg(2700), 240, 188, 11, '#e0322a');
      for (let k = 0; k <= 30; k++) tick(g, rpmDeg(k * 100), 236, k % 5 ? 216 : 196, k % 5 ? 4 : 7);
      for (let k = 0; k <= 30; k += 5) label(g, `${k}`, rpmDeg(k * 100), 158, 48); g.font = '600 32px Arial'; g.fillText('RPM', 0, 92); g.fillText('x100', 0, 128);
    },
    (g) => { // turn coordinator
      for (const s of [-1, 1]) { tick(g, s * 90, 236, 196, 10); tick(g, s * 110, 236, 196, 10); }
      g.font = '600 34px Arial'; g.fillText('L', -168, 74 + 34); g.fillText('R', 168, 74 + 34); g.fillText('2 MIN TURN', 0, 210);
      g.fillStyle = '#d8d8cc'; g.beginPath(); g.roundRect(-110, 118, 220, 50, 25); g.fill(); g.fillStyle = '#16181a'; g.fillRect(-32, 116, 5, 54); g.fillRect(27, 116, 5, 54);
    },
    (g) => { // heading card
      for (let k = 0; k < 72; k++) tick(g, k * 5, 226, k % 2 ? 210 : 196, k % 2 ? 3 : 5);
      for (let k = 0; k < 12; k++) { g.save(); g.rotate(rad(k * 30)); g.font = `700 ${k % 3 ? 44 : 60}px Arial`; g.fillStyle = k % 3 ? '#f4f4ee' : '#ffcf4a'; g.fillText(k % 3 ? `${k * 3}` : 'NESW'[k / 3], 0, -158); g.restore(); }
    },
    (g) => { // vertical speed
      for (let k = -20; k <= 20; k++) tick(g, vsiDeg(k * 100), 236, k % 5 ? 216 : 194, k % 5 ? 4 : 7);
      for (const k of [-20, -15, -10, -5, 0, 5, 10, 15, 20]) label(g, `${Math.abs(k)}`, vsiDeg(k * 100), 158, 44);
      g.font = '600 28px Arial'; g.fillText('VERTICAL SPEED', 20, -52); g.fillText('100 FT/MIN', 20, 62);
    },
    (g) => { // accelerometer
      arc(g, gDeg(-3), gDeg(-2), 224, 13, '#e3b81f'); arc(g, gDeg(-2), gDeg(5), 224, 13, '#3fae4a'); arc(g, gDeg(5), gDeg(6), 224, 13, '#e3b81f'); tick(g, gDeg(6), 240, 188, 11, '#e0322a');
      for (let k = -3; k <= 7; k++) { tick(g, gDeg(k), 236, 196, 7); label(g, `${k}`, gDeg(k), 156, 52); } g.font = '600 38px Arial'; g.fillText('G', 0, 84);
    },
  ];
  draw.forEach((f, i) => {
    g.save(); g.translate((i % 4) * C + C / 2, ((i / 4) | 0) * C + C / 2);
    g.fillStyle = '#0c0d0f'; g.fillRect(-C / 2, -C / 2, C, C); g.fillStyle = '#f4f4ee'; f(g); g.restore();
  });
}

function disc(cell: number, r = R) {
  const g = new CircleGeometry(r, 40), uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * 0.97 + 0.015 + (cell % 4)) / 4, (uv.getY(i) * 0.97 + 0.015 + (cell < 4 ? 1 : 0)) / 2);
  return g;
}

export class Gauges {
  readonly group = new Group();
  private readonly n: Record<string, Mesh> = {};
  private readonly ai: ShaderMaterial;
  private readonly map: ShaderMaterial;
  private readonly cv = document.createElement('canvas');
  private readonly tex: CanvasTexture;
  private readonly warn: Mesh;
  private next = 0; private lit: MeshStandardMaterial[] = [];
  private readonly faceCv = document.createElement('canvas'); private readonly face: CanvasTexture; private spec: PlaneSpec = PLANES.trainer;
  private readonly smooth = { vsi: 0, turn: 0 };

  constructor(surf: IUniform, mat: IUniform) {
    this.faceCv.width = C * 4; this.faceCv.height = C * 2; const face = (this.face = new CanvasTexture(this.faceCv)); face.colorSpace = SRGBColorSpace; face.anisotropy = 8;
    const fm = new MeshStandardMaterial({ map: face, emissiveMap: face, emissive: 0xffffff, emissiveIntensity: 0.55, roughness: 0.35, envMapIntensity: 0.3 });
    const white = new MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.7, roughness: 0.6 }), orange = new MeshStandardMaterial({ color: 0xff6a1a, emissive: 0xff5a10, emissiveIntensity: 0.9 });
    this.lit = [fm, white];
    const dark = new MeshStandardMaterial({ color: 0x101113, roughness: 0.45, metalness: 0.3 });
    const at = (i: number) => new Vector2(((i % 4) - 1.5) * 0.108, i < 4 ? 0.056 : -0.056);
    const needle = (name: string, i: number, len: number, w: number, m = white, z = 0.005) => {
      const b = new BoxGeometry(w, len, 0.0012); b.translate(0, len * 0.36, 0); const p = b.getAttribute('position');
      for (let k = 0; k < p.count; k++) if (p.getY(k) > 0) p.setX(k, p.getX(k) * 0.3);
      const e = new Mesh(b, m), a = at(i); e.position.set(a.x, a.y, z); this.group.add(e); this.n[name] = e;
      const hub = new Mesh(new CircleGeometry(w * 1.5, 14), dark); hub.position.set(a.x, a.y, z + 0.0015); this.group.add(hub);
    };
    this.ai = new ShaderMaterial({
      uniforms: { uA: { value: new Vector2() } }, vertexShader: 'varying vec2 vU; void main(){ vU = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: /* glsl */ `
        varying vec2 vU; uniform vec2 uA; // pitch, bank
        float line(float d, float w, float aa){ return smoothstep(w + aa, w - aa, abs(d)); }
        void main(){
          float aa = fwidth(vU.x) + .004, r = length(vU), c = cos(uA.y), s = sin(uA.y);
          vec2 p = vec2(vU.x * c - vU.y * s, vU.x * s + vU.y * c); vec2 q = p; p.y += uA.x * 1.55;
          vec3 col = mix(vec3(.17, .085, .03), vec3(.05, .24, .62), smoothstep(-aa, aa, p.y)) * (1.2 - .35 * r);
          col = mix(col, vec3(1.), line(p.y, .013, aa));
          float deg = p.y / 1.55 * 57.2958, k = floor(deg / 5. + .5), w = mod(k, 2.) < .5 ? .3 : .15;
          if (abs(k) > .5 && abs(k) < 13.) col = mix(col, vec3(1.), line((deg - k * 5.) * .02705, .008, aa) * smoothstep(w + aa, w, abs(p.x)));
          if (r > .8) { col = mix(q.y > 0. ? vec3(.04, .17, .46) : vec3(.12, .06, .025), col, smoothstep(.8 + aa, .8, r)); float a = atan(q.x, q.y) * 57.2958, m = 1.; 
            float t = min(min(abs(abs(a) - 60.), abs(abs(a) - 30.)), min(min(abs(abs(a) - 10.), abs(abs(a) - 20.)) + (r > .9 ? 9. : 0.), abs(a))); col = mix(col, vec3(1.), smoothstep(1.6, .8, t) * m); }
          vec2 u = vU; float tri = max(abs(u.x) * 1.7 + (u.y - .8) , -(u.y - .66)); 
          float sym = max(line(u.y, .022, aa) * step(.2, abs(u.x)) * step(abs(u.x), .56), max(line(u.x, .03, aa) * line(u.y, .03, aa), line(abs(u.x) - .2, .022, aa) * step(-.09, u.y) * step(u.y, .02)));
          sym = max(sym, smoothstep(aa, -aa, tri)); col = mix(col, vec3(1., .42, .03), sym);
          gl_FragColor = vec4(col * 1.15, 1.);
          ${OUT}
        }`,
    });
    for (let i = 0; i < 8; i++) {
      const a = at(i), d = new Mesh(i === 1 ? new CircleGeometry(R, 40) : disc(i), i === 1 ? this.ai : fm); d.position.set(a.x, a.y, 0.002); d.receiveShadow = i !== 1; this.group.add(d);
      if (i === 5) this.n.card = d;
      const rim = new Mesh(new TorusGeometry(R + 0.0015, 0.0032, 8, 40), dark); rim.position.set(a.x, a.y, 0.0045); this.group.add(rim);
    }
    needle('asi', 0, 0.05, 0.0045); needle('altS', 2, 0.032, 0.0075, white, 0.004); needle('altL', 2, 0.054, 0.0045, white, 0.007); needle('rpm', 3, 0.05, 0.0045); needle('vsi', 6, 0.05, 0.0045); needle('g', 7, 0.05, 0.0045);
    // Turn coordinator aeroplane and ball.
    const pl = new BoxGeometry(0.062, 0.0035, 0.001), tc = new Mesh(pl, white), a4 = at(4); tc.position.set(a4.x, a4.y + 0.004, 0.006); this.group.add(tc); this.n.tc = tc;
    const tb = new Mesh(new CircleGeometry(0.0055, 16), white); tb.position.z = 0.0006; tc.add(tb); const fin = new Mesh(new BoxGeometry(0.003, 0.012, 0.001), white); fin.position.y = 0.007; tc.add(fin);
    const ball = new Mesh(new CircleGeometry(0.0046, 18), new MeshBasicMaterial({ color: 0x060606 })); ball.position.set(a4.x, a4.y - 0.0276, 0.004); this.group.add(ball); this.n.ball = ball;
    // Heading lubber: fixed aircraft symbol.
    const a5 = at(5); for (const [w, h, y] of [[0.004, 0.034, 0], [0.026, 0.004, 0.003], [0.012, 0.003, -0.013], [0.003, 0.009, 0.044]]) { const b = new Mesh(new BoxGeometry(w, h, 0.001), orange); b.position.set(a5.x, a5.y + y, 0.0055); this.group.add(b); }

    // Left: digital readout. Right: moving map.
    this.cv.width = this.cv.height = 384; this.tex = new CanvasTexture(this.cv); this.tex.colorSpace = SRGBColorSpace; this.tex.generateMipmaps = true; this.tex.anisotropy = 4;
    const W = 0.15, H = 0.205;
    const scr = (x: number, m: ShaderMaterial | MeshBasicMaterial) => {
      const bez = new Mesh(new BoxGeometry(W + 0.018, H + 0.018, 0.012), dark); bez.position.set(x, 0, 0); this.group.add(bez);
      const s = new Mesh(new PlaneGeometry(W, H), m); s.position.set(x, 0, 0.0068); this.group.add(s);
    };
    scr(-0.302, new MeshBasicMaterial({ map: this.tex, color: new Color(1.5, 1.5, 1.5) }));
    this.map = new ShaderMaterial({
      uniforms: { uSurf: surf, uMat: mat, uPose: { value: new Vector2() }, uHdg: { value: 0 }, uAlt: { value: 0 }, uScale: { value: 14000 }, uBlip: { value: Array.from({ length: 7 }, () => new Vector3()) } },
      vertexShader: 'varying vec2 vU; void main(){ vU = (uv - vec2(.5, .36)) * vec2(1., 1.367); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: /* glsl */ `
        uniform sampler2D uSurf, uMat; uniform vec2 uPose; uniform float uHdg, uAlt, uScale; uniform vec3 uBlip[7]; varying vec2 vU;
        void main(){
          float c = cos(uHdg), s = sin(uHdg), aa = fwidth(vU.x);
          vec2 w = uPose + vec2(vU.x * c + vU.y * s, vU.x * s - vU.y * c) * uScale;
          vec2 uv = w / ${MAP_SIZE.toFixed(1)} + .5; bool in1 = all(lessThan(abs(uv - .5), vec2(.499)));
          vec4 S = in1 ? texture2D(uSurf, uv) : vec4(.5, .5, 1., 0.), M = in1 ? texture2D(uMat, uv) : vec4(0.);
          vec2 n = S.rg * 2. - 1.; float sh = 1. - dot(n, vec2(.7, .9)), steep = length(n);
          vec3 col = S.a < .502 ? vec3(.01, .05, .16) : mix(mix(vec3(.05, .13, .04), vec3(.13, .15, .05), M.a), mix(vec3(.02, .08, .03), vec3(.25, .2, .14), smoothstep(.2, .7, steep)), smoothstep(.12, .5, steep + M.b * .4)) * sh;
          vec2 r = abs(w); if (r.x < 90. && r.y < 900.) col = vec3(1.);
          float d = length(vU); col = mix(col, vec3(.0, .8, .9), .55 * smoothstep(.0035 + aa, .0035, abs(d - .3)));
          for (int i = 0; i < 7; i++) { // other aircraft: 1 peaceful, 2 angry, 3 hostile
            vec3 b = uBlip[i]; if (b.z < .5) continue; vec2 q = vU - b.xy; float e = length(q);
            col = mix(col, vec3(0.), smoothstep(.026 + aa, .026, e)); col = mix(col, b.z < 1.5 ? vec3(.75, .95, 1.) : b.z < 2.5 ? vec3(1., .5, 0.) : vec3(1., .04, .03), smoothstep(.019 + aa, .019, e)); }
          vec2 t = vU; float ac = max(abs(t.x) * 2.4 + t.y - .055, -t.y - .035 + abs(t.x) * -.5); if (ac < 0.) col = vec3(1., .85, .1);
          gl_FragColor = vec4(col * 2.2, 1.);
          ${OUT}
        }`,
    });
    scr(0.302, this.map);
    this.warn = new Mesh(new BoxGeometry(0.075, 0.016, 0.004), new MeshStandardMaterial({ color: 0x300505, emissive: 0xff1505, emissiveIntensity: 0 })); this.warn.position.set(0, 0.121, 0.002); this.group.add(this.warn);
  }

  /** Repaints the dials for this aircraft's speed range and engine. */
  setPlane(spec: PlaneSpec) { this.spec = spec; drawFaces(this.faceCv, spec); this.face.needsUpdate = true; }

  update(ac: Aircraft, p: PilotInput, assist: boolean, parked: boolean, dt: number, now: number, score: number, traffic: Traffic, panel: PanelState, auto: Page, agl: number) {
    const a = ac.attitude(), SC = panel.mapNear ? 5000 : 14000, kt = ac.ias * KT, ft = Math.max(0, ac.pos.y) * FT, n = this.n, z = (k: string, d: number) => { n[k].rotation.z = -rad(d); };
    const f = Math.min(1, dt * 2.5); this.smooth.vsi += (ac.vel.y * FT * 60 - this.smooth.vsi) * f; this.smooth.turn += (-ac.omega.y * Math.cos(a.bank) + ac.omega.x * Math.sin(a.bank) - this.smooth.turn) * f;
    z('asi', asiDeg(kt, this.spec.asi)); z('altL', ((ft % 1000) / 1000) * 360); z('altS', (ft / 10000) * 360); z('rpm', rpmDeg(ac.rpm)); z('vsi', vsiDeg(this.smooth.vsi)); z('g', gDeg(ac.gLoad));
    z('tc', Math.max(-45, Math.min(45, (this.smooth.turn / 0.0524) * 20))); n.card.rotation.z = a.heading;
    n.ball.position.x = -1.5 * 0.108 + Math.max(-0.014, Math.min(0.014, -ac.slip * 0.09));
    this.ai.uniforms.uA.value.set(-a.pitch, a.bank);
    this.map.uniforms.uPose.value.set(ac.pos.x, ac.pos.z); this.map.uniforms.uHdg.value = a.heading; this.map.uniforms.uScale.value = SC; this.lit[0].emissiveIntensity = panel.light ? 1.5 : 0.55; this.lit[1].emissiveIntensity = panel.light ? 1.6 : 0.7;
    const ch = Math.cos(a.heading), sh = Math.sin(a.heading);
    traffic.bots.forEach((b, i) => {
      // World to map, inverting the shader's transform. Anything off the edge is pinned to the range ring.
      const x = (b.p.x - ac.pos.x) / SC, y = (b.p.z - ac.pos.z) / SC, u = this.map.uniforms.uBlip.value[i] as Vector3; u.set(x * ch + y * sh, x * sh - y * ch, isFlying(b) ? (b.state === 'hostile' ? 3 : isFoe(b) ? 2 : 1) : 0);
      const l = Math.hypot(u.x, u.y); if (l > 0.3) { u.x *= 0.3 / l; u.y *= 0.3 / l; }
    });
    const st = ac.stall > 0.3, hull = Math.ceil(traffic.hull); (this.warn.material as MeshStandardMaterial).emissiveIntensity = st && now % 0.3 < 0.18 ? 6 : 0;
    if (now < this.next) return; this.next = now + 0.16;
    const g = this.cv.getContext('2d')!; g.save(); g.scale(384 / 150, 384 / 205); g.fillStyle = '#04080c'; g.fillRect(0, 0, 150, 205);
    const page = panel.page === 'auto' ? auto : panel.page; let y = 13;
    g.textAlign = 'left'; g.font = '700 10px Arial'; g.fillStyle = '#ffc46a'; g.fillText(page.toUpperCase(), 7, y); if (panel.page === 'auto') { g.textAlign = 'right'; g.fillStyle = '#6fc3d6'; g.fillText('AUTO', 143, y); }
    for (const r of pageRows(page, ac, p, assist, traffic, score, agl)) {
      y += r.big ? 25 : 16; g.textAlign = 'left'; g.font = '600 10.5px Arial'; g.fillStyle = '#6fc3d6'; g.fillText(r.k, 7, y); const kw = g.measureText(r.k).width; g.textAlign = 'right'; g.font = `700 ${r.big ? 24 : 14}px Arial`; g.fillStyle = r.c ?? '#eafcff'; g.fillText(r.v, 143, y + 1, 130 - kw);
    }
    const msg = st ? ['STALL', '#c81e12'] : parked ? ['PARK BRAKE', '#a36a00'] : hull < 100 ? (isLanded(ac) ? [`REPAIR ${hull}%`, '#1f7a3a'] : [`HULL ${hull}%`, '#c81e12']) : traffic.threat ? ['BANDITS', '#c81e12'] : ac.mach > 1 ? [`MACH ${ac.mach.toFixed(2)}`, '#6b3fc4'] : ac.boost > 0.05 ? ['BOOST', '#d2500f'] : ac.gear < 1 && ac.gear > 0 ? ['GEAR', '#a36a00'] : assist ? ['ASSIST ON', '#0b4a56'] : ['DIRECT', '#33383c'];
    g.fillStyle = msg[1]; g.fillRect(7, 168, 136, 28); g.fillStyle = '#fff'; g.textAlign = 'center'; g.font = '700 17px Arial'; g.fillText(msg[0], 75, 188); g.restore();
    this.tex.needsUpdate = true;
  }
}
