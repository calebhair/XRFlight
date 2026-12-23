import {
  BufferAttribute, CanvasTexture, DataTexture, FloatType, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter,
  LinearMipmapLinearFilter, Mesh, NearestFilter, RedFormat, RepeatWrapping, RGBAFormat, ShaderMaterial, Texture, Vector3, Vector4, Matrix3,
} from 'three';
import { ATMO, OUT, U } from './atmosphere.ts';
import { MAP_CELL, MAP_N as N, MAP_SIZE, MAT_N, RUNWAY } from './layout.ts';
import type { TerrainData } from './terrainData.ts';

const GRID = 32, LEAF = GRID * MAP_CELL, LEVELS = 9, MAX_PATCH = 700;

/** Tiling noise: r = fbm height, gb = its normal, a = independent blotchy noise. */
export function makeNoiseTexture(): DataTexture {
  const S = 512, rand = (x: number, y: number, s: number) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
  const layer = (seed: number, base: number, oct: number, gain: number) => {
    const o = new Float32Array(S * S);
    let amp = 1, tot = 0;
    for (let k = 0, f = base; k < oct; k++, f *= 2, amp *= gain) {
      tot += amp;
      const lat = new Float32Array(f * f); for (let i = 0; i < f * f; i++) lat[i] = rand(i % f, (i / f) | 0, seed + k);
      for (let y = 0; y < S; y++) { const fy = (y / S) * f, y0 = fy | 0, ty = fy - y0, sy = ty * ty * (3 - 2 * ty), a = y0 * f, b = ((y0 + 1) % f) * f;
        for (let x = 0; x < S; x++) { const fx = (x / S) * f, x0 = fx | 0, tx = fx - x0, sx = tx * tx * (3 - 2 * tx), x1 = (x0 + 1) % f;
          const p = lat[a + x0] + (lat[a + x1] - lat[a + x0]) * sx, q = lat[b + x0] + (lat[b + x1] - lat[b + x0]) * sx;
          o[y * S + x] += (p + (q - p) * sy) * amp; } }
    }
    let lo = 1e9, hi = -1e9; for (const v of o) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    for (let i = 0; i < o.length; i++) o[i] = (o[i] - lo) / (hi - lo);
    return o;
  };
  const a = layer(1, 8, 6, 0.6), b = layer(91, 16, 5, 0.75), d = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const k = y * S + x, dx = a[y * S + ((x + 1) % S)] - a[y * S + ((x + S - 1) % S)], dy = a[((y + 1) % S) * S + x] - a[((y + S - 1) % S) * S + x];
    d[k * 4] = a[k] * 255; d[k * 4 + 1] = Math.max(0, Math.min(255, 128 - dx * 900)); d[k * 4 + 2] = Math.max(0, Math.min(255, 128 - dy * 900)); d[k * 4 + 3] = b[k] * 255;
  }
  const t = new DataTexture(d, S, S, RGBAFormat);
  t.wrapS = t.wrapT = RepeatWrapping; t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

function runwayNumbers(): Texture {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 512;
  const g = c.getContext('2d')!; g.scale(4, 4); g.fillStyle = '#000'; g.fillRect(0, 0, 256, 128); g.fillStyle = '#fff';
  g.font = 'bold 128px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('36', 64, 70, 116); g.fillText('18', 192, 70, 116);
  const t = new CanvasTexture(c); t.anisotropy = 8; return t;
}

export class Terrain {
  readonly mesh: Mesh;
  readonly uniforms;
  private readonly data: TerrainData;
  private readonly surface = new Uint8Array(N * N * 4);
  private readonly surfTex: DataTexture;
  private readonly inst: InstancedBufferAttribute;
  private readonly geo: InstancedBufferGeometry;
  private readonly bounds: Float32Array[] = [];
  private count = 0;
  private readonly range: number;

  /** `range` sets how far each detail level reaches, in patch widths (at least 2). */
  constructor(data: TerrainData, noise: Texture, range: number) {
    this.data = data; this.range = range;
    const hTex = new DataTexture(data.h, N, N, RedFormat, FloatType);
    hTex.minFilter = hTex.magFilter = NearestFilter; hTex.needsUpdate = true;
    const tex = (d: Uint8Array, n: number) => {
      const t = new DataTexture(d as Uint8Array<ArrayBuffer>, n, n, RGBAFormat); t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; return t;
    };
    this.surfTex = tex(this.surface, N);
    const mTex = tex(data.mat, MAT_N); mTex.needsUpdate = true;

    // Per-node max heights for culling.
    let prev: Float32Array | null = null;
    for (let l = 0, n = N / GRID; n >= 1; l++, n >>= 1) {
      const b = new Float32Array(n * n);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        let m = 0;
        if (!prev) { for (let y = 0; y <= GRID; y += 2) for (let x = 0; x <= GRID; x += 2) m = Math.max(m, data.h[Math.min(N - 1, j * GRID + y) * N + Math.min(N - 1, i * GRID + x)]); }
        else { const w = n * 2; m = Math.max(prev[2 * j * w + 2 * i], prev[2 * j * w + 2 * i + 1], prev[(2 * j + 1) * w + 2 * i], prev[(2 * j + 1) * w + 2 * i + 1]); }
        b[j * n + i] = m;
      }
      this.bounds.push(b); prev = b;
    }

    const geo = (this.geo = new InstancedBufferGeometry());
    const pos = new Float32Array((GRID + 1) ** 2 * 3), idx: number[] = [];
    for (let j = 0, k = 0; j <= GRID; j++) for (let i = 0; i <= GRID; i++) { pos[k++] = i; pos[k++] = 0; pos[k++] = j; }
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) { const a = j * (GRID + 1) + i, b = a + 1, c = a + GRID + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    geo.setAttribute('position', new BufferAttribute(pos, 3)); geo.setIndex(idx);
    this.inst = new InstancedBufferAttribute(new Float32Array(MAX_PATCH * 4), 4); this.inst.setUsage(35048);
    geo.setAttribute('patchData', this.inst);

    this.uniforms = {
      ...U, uH: { value: hTex }, uSurf: { value: this.surfTex }, uMat: { value: mTex }, uNoise: { value: noise }, uNum: { value: runwayNumbers() },
      uAcPos: { value: new Vector3() }, uAcInv: { value: new Matrix3() }, uAcLow: { value: 0 }, uAcWing: { value: new Vector4(3.8, 0.15, 0.68, 0) }, uAcBody: { value: new Vector4(0.95, 3.15, 3.8, 1.35) },
    };
    const mat = new ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG });
    this.mesh = new Mesh(geo, mat);
    this.mesh.frustumCulled = false;
  }

  /** Bakes normals and soft sun shadows for the current sun. */
  relight() {
    const { x, y, z } = U.uSunDir.value, sv = this.data.shadowVolume(x, y, z), h = this.data.h, s = this.surface;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i, e = Math.max(0, h[k]);
      const dx = Math.max(0, h[j * N + Math.min(N - 1, i + 1)]) - Math.max(0, h[j * N + Math.max(0, i - 1)]);
      const dz = Math.max(0, h[Math.min(N - 1, j + 1) * N + i]) - Math.max(0, h[Math.max(0, j - 1) * N + i]);
      const l = 1 / Math.hypot(dx, dz, 2 * MAP_CELL), q = k * 4;
      s[q] = 127.5 - dx * l * 127.5; s[q + 1] = 127.5 - dz * l * 127.5;
      s[q + 2] = 255 * Math.max(0, 1 - Math.max(0, sv[k] - e - 1) / 14);
      s[q + 3] = Math.max(0, Math.min(255, 128 + h[k] * 4));
    }
    this.surfTex.needsUpdate = true;
  }

  /** Fraction of direct sun reaching a point (0..1). */
  sunAt(x: number, y: number, z: number) {
    const i = Math.floor(x / MAP_CELL + N / 2), j = Math.floor(z / MAP_CELL + N / 2);
    if (i < 0 || j < 0 || i >= N || j >= N || y > this.data.height(x, z) + 60) return 1;
    return this.surface[(j * N + i) * 4 + 2] / 255;
  }

  private maxHeight(level: number, x: number, z: number) {
    const b = this.bounds[level]; if (!b) return 3000;
    const n = N / GRID >> level, size = LEAF * 2 ** level, i = Math.floor((x + MAP_SIZE / 2) / size), j = Math.floor((z + MAP_SIZE / 2) / size);
    return i < 0 || j < 0 || i >= n || j >= n ? 0 : b[j * n + i];
  }

  /** Quadtree LOD selection with cone culling around the view direction. */
  update(eye: Vector3, fwd: Vector3, halfAngle: number) {
    const a = this.inst.array as Float32Array, cs = Math.cos(halfAngle), sn = Math.sin(halfAngle);
    let n = 0;
    const visit = (x: number, z: number, l: number) => {
      const size = LEAF * 2 ** l, top = this.maxHeight(l, x + 1, z + 1), hy = top / 2;
      const cx = x + size / 2 - eye.x, cy = hy - eye.y, cz = z + size / 2 - eye.z, r = Math.hypot(size * 0.7072, hy + 5);
      const d = Math.hypot(cx, cy, cz);
      if (d > r) {
        const along = cx * fwd.x + cy * fwd.y + cz * fwd.z, off = Math.sqrt(Math.max(0, d * d - along * along));
        if (off * cs - along * sn > r) return;
      }
      const dx = Math.max(x - eye.x, 0, eye.x - x - size), dz = Math.max(z - eye.z, 0, eye.z - z - size);
      if (l > 0 && Math.hypot(dx, dz) < LEAF * 2 ** (l - 1) * this.range) {
        const h = size / 2; visit(x, z, l - 1); visit(x + h, z, l - 1); visit(x, z + h, l - 1); visit(x + h, z + h, l - 1);
      } else if (n < MAX_PATCH) { a[n * 4] = x; a[n * 4 + 1] = z; a[n * 4 + 2] = size / GRID; a[n * 4 + 3] = size * this.range; n++; }
    };
    const top = LEAF * 2 ** (LEVELS - 1); visit(-top / 2, -top / 2, LEVELS - 1);
    this.inst.clearUpdateRanges(); this.inst.addUpdateRange(0, n * 4); this.inst.needsUpdate = true;
    this.geo.instanceCount = this.count = n;
  }
  get patches() { return this.count; }
}

const VERT = /* glsl */ `
precision highp sampler2D;
attribute vec4 patchData;
uniform sampler2D uH;
uniform vec3 uEye;
varying vec3 vP;
float hAt(vec2 xz){
  vec2 f = clamp(xz / ${MAP_CELL.toFixed(1)} + ${(N / 2).toFixed(1)}, 0., ${(N - 1.001).toFixed(3)});
  ivec2 i = ivec2(f); vec2 t = f - vec2(i);
  float a = texelFetch(uH, i, 0).r, b = texelFetch(uH, i + ivec2(1,0), 0).r, c = texelFetch(uH, i + ivec2(0,1), 0).r, d = texelFetch(uH, i + ivec2(1,1), 0).r;
  return mix(mix(a, b, t.x), mix(c, d, t.x), t.y);
}
void main(){
  vec2 g = position.xz;
  vec2 xz = patchData.xy + g * patchData.z;
  float k = smoothstep(.72, .97, distance(xz, uEye.xz) / patchData.w);
  xz -= fract(g * .5) * 2. * patchData.z * k; // slide odd vertices onto the parent grid
  vP = vec3(xz.x, max(0., hAt(xz)), xz.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.);
}`;

const FRAG = /* glsl */ `
${ATMO}
uniform sampler2D uSurf, uMat, uNoise, uNum;
uniform vec3 uAcPos; uniform mat3 uAcInv; uniform float uAcLow; uniform vec4 uAcWing, uAcBody;
varying vec3 vP;
#define PI 3.14159265
float hash(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float box(vec2 p, vec2 c, vec2 h, float aa){ vec2 d = h - abs(p - c); return clamp(min(d.x, d.y) / aa + .5, 0., 1.); }

/** Patchwork of fields: jittered grid with a hedge line between neighbours. */
vec3 fields(vec2 p, float px, out float hedge){
  p = mat2(.94, .34, -.34, .94) * p; vec2 o = p; p += (textureLod(uNoise, p / 5200., 3.).ra - .5) * 190.;
  vec2 s = vec2(310., 210.); float row = floor(p.y / s.y); p.x += hash(vec2(row, 7.)) * s.x;
  vec2 id = floor(p / s), f = p - id * s;
  float split = step(.55, hash(id + 3.)); if (split > .5) { id.x += step(s.x * .5, f.x) * .37; f.x = mod(f.x, s.x * .5); s.x *= .5; }
  float r = hash(id + 11.); vec2 e = min(f, s - f); hedge = 1. - smoothstep(3., 6. + px, min(e.x, e.y));
  vec3 c = r < .3 ? vec3(.075, .125, .028) : r < .52 ? vec3(.11, .15, .04) : r < .7 ? vec3(.27, .22, .085) : r < .85 ? vec3(.17, .165, .06) : vec3(.125, .085, .05);
  float rows = sin((r < .6 ? o.x : o.y) * 1.6); c *= 1. + .09 * rows * smoothstep(.8, .2, px);
  return c * (.85 + .3 * hash(id + 5.));
}

/** Airfield paving; returns coverage in a. */
vec4 airfield(vec2 p, float px, vec4 n1, vec4 n2){
  float L = ${RUNWAY.halfLen.toFixed(1)}, W = ${RUNWAY.halfWidth.toFixed(1)}, aa = px + .02;
  float rw = box(p, vec2(0.), vec2(W, L + 40.), aa), pave = rw;
  float twy = max(box(p, vec2(84., 0.), vec2(7.5, L), aa), max(box(p, vec2(48., L - 25.), vec2(40., 9.), aa), max(box(p, vec2(48., 25. - L), vec2(40., 9.), aa), box(p, vec2(48., 60.), vec2(40., 9.), aa))));
  float apron = box(p, vec2(150., 30.), vec2(62., 150.), aa);
  pave = max(pave, max(twy, apron));
  if (pave < .003) return vec4(0.);
  vec3 c = mix(vec3(.17, .168, .16), vec3(.075, .076, .08), rw);
  c *= .78 + .3 * n1.r + .22 * n2.a;
  float joints = max(1. - smoothstep(.04, .05 + px, abs(mod(p.x, 6.) - 3.)), 1. - smoothstep(.04, .05 + px, abs(mod(p.y, 6.) - 3.)));
  c *= 1. - .3 * joints * (1. - rw) / (1. + px * 6.);
  vec2 q = vec2(abs(p.x), L - abs(p.y));                       // distance in from the near threshold
  c *= 1. - .45 * rw * exp(-pow((q.x - 2.) / 4.5, 2.)) * smoothstep(60., 170., q.y) * smoothstep(620., 260., q.y) * (.6 + .6 * n1.a); // tyre rubber
  float paint = box(vec2(q.x, mod(p.y, 50.)), vec2(0., 25.), vec2(.45, 15.), aa) * step(95., q.y);
  paint = max(paint, box(q, vec2(W - 1.2, L), vec2(.45, L), aa));
  paint = max(paint, box(vec2(mod(q.x - 1.2, 2.9), q.y), vec2(1.45, 22.), vec2(.85, 15.), aa) * step(q.x, 15.7) * step(1.2, q.x));
  paint = max(paint, box(q, vec2(8., 330.), vec2(3., 22.), aa));
  paint = max(paint, box(vec2(q.x, mod(q.y - 150., 150.)), vec2(8.5, 15.), vec2(1.2, 11.), aa) * step(150., q.y) * step(q.y, 640.) * step(60., abs(q.y - 330.)));
  if (q.x < 7. && q.y > 48. && q.y < 72.) {
    float s = p.y > 0. ? 1. : -1.; vec2 uv = vec2(p.x * s / 14. + .5, (q.y - 48.) / 24.);
    paint = max(paint, texture2D(uNum, vec2(uv.x * .5 + (s > 0. ? 0. : .5), uv.y)).r);
  }
  c = mix(c, vec3(.72, .72, .69) * (.75 + .3 * n1.a), paint * rw * (.72 + .28 * n2.r));
  float yl = max(box(p, vec2(84., 0.), vec2(.16, L - 25.), aa), max(box(vec2(p.x, abs(p.y)), vec2(50., L - 25.), vec2(34., .16), aa), max(box(p, vec2(50., 60.), vec2(34., .16), aa), box(p, vec2(118., 30.), vec2(.16, 130.), aa))));
  c = mix(c, vec3(.62, .4, .03), yl * (1. - rw) * .9);
  return vec4(c, pave);
}

/** Soft contact shadow of the player's aircraft, projected along the sun. */
float aircraftShadow(vec3 p){
  if (uAcLow <= 0.) return 1.;
  vec3 o = uAcInv * (p - uAcPos), d = uAcInv * uSunDir;
  if (abs(d.y) < .08) return 1.;
  float t = -(o.y + .2) / d.y; if (t < -.6) return 1.;
  vec2 q = (o + d * t).xz; float s = .05 + max(t, 0.) * .012;
  float wing = max(abs(q.x) - uAcWing.x, abs(q.y - uAcWing.y - (abs(q.x) - uAcWing.x * .5) * uAcWing.w) - uAcWing.z + abs(q.x) * .04), body = max(abs(q.x) - mix(.46, .1, smoothstep(.8, 4., q.y)), abs(q.y - uAcBody.x) - uAcBody.y), tail = max(abs(q.x) - uAcBody.w, abs(q.y - uAcBody.z) - .38);
  return 1. - .92 * uAcLow * smoothstep(s, -s, min(wing, min(body, tail)));
}

void main(){
  vec2 p = vP.xz, uv = (p / ${MAP_CELL.toFixed(1)} + ${(N / 2 + 0.5).toFixed(1)}) / ${N.toFixed(1)};
  float dist = distance(vP, uEye), px = max(length(dFdx(p)), length(dFdy(p)));
  bool inside = all(lessThan(abs(uv - .5), vec2(.499)));
  vec4 S = inside ? texture2D(uSurf, uv) : vec4(.5, .5, 1., 0.);
  vec4 M = inside ? texture2D(uMat, (p / 40. + ${(MAT_N / 2 + 0.5).toFixed(1)}) / ${MAT_N.toFixed(1)}) : vec4(0., 1., 0., 0.);
  float depth = (S.a - .50196) * 63.75; // metres above the sea, valid close to the shoreline
  vec4 nA = texture2D(uNoise, p / 1370.), nB = texture2D(uNoise, p / 173.), nC = texture2D(uNoise, p / 19.);
  float cs = cloudShadow(vP), sun = S.b * cs;
  vec3 V = normalize(uEye - vP), col;

  float shore = depth + (nB.r - .5) * 1.6 * step(abs(depth), 6.);
  float swash = sin(uTime * .55 + nA.r * 9.) * .12;
  if (shore < swash) {
    // Sea: three drifting normal scales that flatten with distance, sky reflection, sun glitter, shallows.
    vec2 w = vec2(uTime * 1.6, uTime * .9);
    vec2 n = (texture2D(uNoise, (p + w * 2.) / 310.).gb + texture2D(uNoise, (p.yx - w * 1.7) / 131.).bg - 1.) * .11;
    float near = exp(-dist / 1100.);
    n += (texture2D(uNoise, (p + w) / 37.).gb + texture2D(uNoise, (p.yx * vec2(1., -1.) + w * .8) / 13.).gb - 1.) * .16 * near;
    vec3 N = normalize(vec3(n.x, 1., n.y));
    float ndv = max(dot(N, V), .02), F = .02 + .98 * pow(1. - ndv, 5.) * .82;
    vec3 R = reflect(-V, N); R.y = abs(R.y) + .02;
    float d = clamp(-shore, 0., 32.);
    vec3 E = uSunE * sun * max(uSunDir.y, 0.) + uAmb;
    vec3 body = mix(vec3(.20, .17, .11), vec3(.022, .11, .105), 1. - exp(-d * .42)); body = mix(body, vec3(.0035, .018, .03), 1. - exp(-d * .085));
    col = body * E / PI * (1. - F) + skyLut(normalize(R)) * F * mix(.75, 1., cs);
    float a = mix(.16, .075, near); vec3 Hv = normalize(V + uSunDir); float nh = max(dot(N, Hv), 0.), a2 = a * a, k = nh * nh * (a2 * a2 - 1.) + 1.;
    col += uSunE * sun * min(a2 * a2 / (PI * k * k), 60.) * (.02 + .98 * pow(1. - max(dot(V, Hv), 0.), 5.)) * .25 / max(ndv, .12) * step(0., uSunDir.y);
    float foam = smoothstep(1.5, 0., d) * smoothstep(.45, .75, nC.a + .35 * sin(d * 5. + uTime * 1.1 + nB.a * 7.)) + smoothstep(.62, .8, nC.a * nC.r * 1.6) * smoothstep(.55, .8, nB.a) * .16 * near;
    col = mix(col, vec3(.8) * E / PI, clamp(foam, 0., .85));
  } else {
    vec3 N; N.xz = S.rg * 2. - 1.; N.y = sqrt(max(.02, 1. - dot(N.xz, N.xz)));
    float slope = 1. - N.y, h = vP.y, hn = h + (nA.r - .5) * 260. + (nB.r - .5) * 90.;
    float nearD = exp(-dist / 260.), midD = exp(-dist / 5000.);

    vec3 grass = mix(vec3(.062, .098, .024), vec3(.135, .132, .05), smoothstep(.3, .75, nA.a * .6 + nB.r * .5));
    grass = mix(grass, vec3(.145, .125, .062), smoothstep(500., 1300., hn));            // alpine turf
    grass *= .72 + .56 * nB.a; grass *= mix(1., .55 + .9 * nC.r, .35 + .5 * nearD);
    float hedge = 0.; if (M.a > .02) { vec3 fc = fields(p, px, hedge) * (.8 + .4 * nB.r) * mix(1., .7 + .6 * nC.a, .6); grass = mix(grass, fc, smoothstep(.3, .6, M.a)); hedge *= smoothstep(.3, .6, M.a); }

    float strata = texture2D(uNoise, vec2(h / 210. + nA.r * .5, nA.a * .4)).r;
    vec3 rock = mix(vec3(.105, .098, .092), vec3(.235, .215, .19), strata * .6 + nB.r * .5) * (.62 + .7 * nC.r);
    vec3 scree = vec3(.205, .19, .168) * (.7 + .55 * nC.a);
    float rk = smoothstep(.13, .27, slope + (nB.r - .5) * .16 + smoothstep(900., 2100., hn) * .09);
    vec3 alb = mix(grass, rock, rk);
    alb = mix(alb, scree, smoothstep(.52, .85, M.r + (nB.a - .5) * .25) * smoothstep(350., 900., hn) * (1. - rk) * .8);

    float canopy = max(smoothstep(.22, .55, M.b + (nB.a - .5) * .55), hedge * .8) * (1. - smoothstep(.3, .45, slope));
    vec3 leaf = mix(vec3(.018, .038, .012), vec3(.05, .075, .02), nB.r * .6 + nA.a * .4) * mix(1., .35 + 1.3 * nC.a, midD);
    alb = mix(alb, leaf, canopy * mix(.93, .78, nearD));

    float beach = smoothstep(4.2, 1.6, shore + nB.a * 1.5) * (1. - rk);
    alb = mix(alb, mix(vec3(.34, .285, .2), vec3(.17, .135, .09), smoothstep(.7, .1, shore)) * (.85 + .3 * nC.r), beach);
    float snow = smoothstep(1330., 1720., hn + N.z * -190.) * smoothstep(.42, .26, slope + (nB.r - .5) * .12);
    alb = mix(alb, vec3(.78, .81, .86), snow);

    // Relief below mesh resolution.
    vec2 dn = (nB.gb - .5) * mix(.35, 1.5, rk) * (1. - snow * .6) + (nC.gb - .5) * mix(.5, 1.1, max(rk, canopy)) * exp(-dist / 1800.);
    float near2 = 0.;
    if (dist < 160.) { near2 = 1. - dist / 160.; vec4 nD = texture2D(uNoise, p / 2.3); alb *= mix(1., .55 + .9 * nD.r, near2 * .8 * (1. - snow)); dn += (nD.gb - .5) * .7 * near2; }

    float wet = 0.;
    if (abs(p.x) < 230. && abs(p.y) < 860.) {
      vec4 a = airfield(p, px, nB, nC); alb = mix(alb, a.rgb, a.a); dn *= 1. - .9 * a.a; canopy *= 1. - a.a; wet = a.a;
      float mow = step(abs(p.x), 60.) * (1. - a.a); alb *= 1. + mow * .1 * sign(sin(p.x * .35)) * smoothstep(6., 1., px);
    }
    N = normalize(N + vec3(dn.x, 0., dn.y));
    float ndl = max(dot(N, uSunDir), 0.), ao = M.g * (1. - canopy * .25 * nC.r);
    if (dist < 900.) sun *= aircraftShadow(vP);
    vec3 E = uSunE * sun * ndl + uAmb * ao * (.55 + .45 * N.y) + uSunE * max(uSunDir.y, 0.) * .035 * ao;
    E += uSunE * sun * canopy * .1 * pow(max(dot(-V, uSunDir), 0.), 3.);                  // light through leaves
    col = alb * E / PI;
    if (wet > .1) { float f = pow(1. - max(V.y, 0.), 5.); col += skyLut(reflect(-V, vec3(0., 1., 0.))) * f * .22 * wet; }
  }
  gl_FragColor = vec4(aerial(col, vP), 1.);
  ${OUT}
}`;
