import { ClampToEdgeWrapping, Color, DataTexture, DataUtils, HalfFloatType, LinearFilter, RGBAFormat, Texture, Vector2, Vector3 } from 'three';

/**
 * Single-scattering Rayleigh/Mie/ozone sky integrated once on the CPU into a small lookup texture.
 * Every world shader samples it for sky, haze and reflections, so they always agree and stay cheap.
 */
export interface TimeOfDay { name: string; elevation: number; azimuth: number; haze: number; exposure: number }
export const TIMES: Record<string, TimeOfDay> = {
  morning: { name: 'Morning', elevation: 21, azimuth: 105, haze: 3.0e-5, exposure: 0.92 },
  midday: { name: 'Midday', elevation: 52, azimuth: 160, haze: 2.1e-5, exposure: 0.72 },
  sunset: { name: 'Sunset', elevation: 6.5, azimuth: 292, haze: 3.4e-5, exposure: 1.5 },
};

const W = 96, H = 80, E0 = 10;
const Rg = 6360e3, Rt = 6460e3;
const BR = [5.802e-6, 13.558e-6, 33.1e-6], BM = 5e-6, BO = [0.65e-6, 1.881e-6, 0.085e-6];
const SUN_TINT = [1, 0.98, 0.94];

/** Uniform objects shared by reference across every world material. */
export const U = {
  uSky: { value: null as Texture | null },
  uSunDir: { value: new Vector3(0, 1, 0) },
  uSunE: { value: new Color(1, 1, 1) },
  uAmb: { value: new Color(1, 1, 1) },
  uHaze: { value: 2.5e-5 },
  uInCloud: { value: 0 },
  uTime: { value: 0 },
  uCloudTex: { value: null as Texture | null },
  uCloudOff: { value: new Vector2() },
  uEye: { value: new Vector3() },
};

function depthTo(px: number, py: number, dx: number, dy: number, dz: number, steps: number, od: number[]) {
  const b = px * dx + py * dy, c = px * px + py * py - Rt * Rt;
  const L = -b + Math.sqrt(Math.max(0, b * b - c)), ds = L / steps;
  od[0] = od[1] = od[2] = 0;
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) * ds, x = px + dx * t, y = py + dy * t, z = dz * t;
    const h = Math.hypot(x, y, z) - Rg;
    if (h < 0) { od[0] = 1e12; return; }
    od[0] += Math.exp(-h / 8000) * ds; od[1] += Math.exp(-h / 1200) * ds;
    od[2] += Math.max(0, 1 - Math.abs(h - 25000) / 15000) * ds;
  }
}
const trans = (od: number[], c: number) => Math.exp(-(BR[c] * od[0] + BM * 1.1 * od[1] + BO[c] * od[2]));

export function applyTimeOfDay(t: TimeOfDay) {
  const el = (t.elevation * Math.PI) / 180, az = (t.azimuth * Math.PI) / 180;
  const sy = Math.sin(el), sh = Math.cos(el);
  U.uSunDir.value.set(Math.sin(az) * sh, sy, -Math.cos(az) * sh);
  U.uHaze.value = t.haze;
  const py = Rg + 400, od = [0, 0, 0], od2 = [0, 0, 0];
  const data = new Uint16Array(W * H * 4), amb = [0, 0, 0];
  const g = 0.78;
  for (let j = 0; j < H; j++) {
    const v = (j / (H - 1)) * 2 - 1;
    // Below the horizon simply mirrors the horizon band: terrain or sea always covers it.
    const e = Math.max(0.004, v * Math.abs(v)) * (Math.PI / 2), dy = Math.sin(e), dh = Math.cos(e);
    for (let i = 0; i < W; i++) {
      const phi = (i / (W - 1)) * Math.PI, dx = dh * Math.cos(phi), dz = dh * Math.sin(phi);
      const mu = dx * sh + dy * sy;
      const pr = (3 / (16 * Math.PI)) * (1 + mu * mu);
      const pm = (3 / (8 * Math.PI)) * ((1 - g * g) * (1 + mu * mu)) / ((2 + g * g) * Math.pow(1 + g * g - 2 * g * mu, 1.5));
      const b = py * dy, L = -b + Math.sqrt(b * b - py * py + Rt * Rt);
      const N = 22, acc = [0, 0, 0]; const seg = [0, 0, 0]; let prev = 0;
      for (let k = 0; k < N; k++) {
        const t1 = L * Math.pow((k + 1) / N, 2), ds = t1 - prev, tm = (prev + t1) / 2; prev = t1;
        const x = dx * tm, y = py + dy * tm, z = dz * tm, r = Math.hypot(x, y, z), h = Math.max(0, r - Rg);
        const a = Math.exp(-h / 8000) * ds, m = Math.exp(-h / 1200) * ds, o = Math.max(0, 1 - Math.abs(h - 25000) / 15000) * ds;
        // Light path from the sample, in the plane containing the local vertical and the sun.
        const cosS = (x * sh + y * sy) / r;
        depthTo(0, r, Math.sqrt(Math.max(0, 1 - cosS * cosS)), cosS, 0, 6, od2);
        for (let c = 0; c < 3; c++) {
          const T = Math.exp(-(BR[c] * (seg[0] + a / 2) + BM * 1.1 * (seg[1] + m / 2) + BO[c] * (seg[2] + o / 2)));
          const S = trans(od2, c), ms = 0.055 * (0.35 * S + 0.65 * Math.max(0, sy + 0.12)) ;
          acc[c] += T * ((BR[c] * a * pr + BM * m * pm) * S + (BR[c] * a + BM * m) * ms);
        }
        seg[0] += a; seg[1] += m; seg[2] += o;
      }
      const q = (j * W + i) * 4;
      for (let c = 0; c < 3; c++) {
        const val = acc[c] * E0 * SUN_TINT[c];
        data[q + c] = DataUtils.toHalfFloat(Math.min(val, 60));
        if (v > 0) amb[c] += val * dy * dh * (2 * v * (Math.PI / 2)) * (2 / H) * ((2 * Math.PI) / W);
      }
      data[q + 3] = DataUtils.toHalfFloat(1);
    }
  }
  depthTo(0, py, sh, sy, 0, 24, od);
  U.uSunE.value.setRGB(...([0, 1, 2].map((c) => trans(od, c) * E0 * SUN_TINT[c]) as [number, number, number]));
  U.uAmb.value.setRGB(amb[0], amb[1], amb[2]);
  U.uSky.value?.dispose();
  const tex = new DataTexture(data, W, H, RGBAFormat, HalfFloatType);
  tex.minFilter = tex.magFilter = LinearFilter; tex.wrapS = tex.wrapT = ClampToEdgeWrapping; tex.needsUpdate = true;
  U.uSky.value = tex;
}

export const CLOUD_TILE = 36000, CLOUD_BASE = 1450;

/** GLSL shared by world shaders: sky lookup, aerial perspective and cloud shadows. */
export const ATMO = /* glsl */ `
uniform sampler2D uSky, uCloudTex;
uniform vec3 uSunDir, uSunE, uAmb, uEye;
uniform vec2 uCloudOff;
uniform float uHaze, uInCloud, uTime;
vec3 skyLut(vec3 d){
  float e = asin(clamp(d.y, -1., 1.)) / 1.5707963;
  float h = max(1e-4, length(d.xz) * length(uSunDir.xz));
  float a = acos(clamp(dot(d.xz, uSunDir.xz) / h, -1., 1.)) / 3.14159265;
  vec2 uv = vec2(a, .5 + .5 * sign(e) * sqrt(abs(e))), s = vec2(${W}., ${H}.);
  return textureLod(uSky, (uv * (s - 1.) + .5) / s, 0.).rgb; // samples sit on the edges, so there is no seam
}
/** rgb = in-scattered haze, a = transmittance. */
vec4 haze(vec3 p){
  vec3 v = p - uEye; float d = length(v); vec3 dir = v / max(d, 1e-3);
  float k = v.y / 1500.;
  float od = uHaze * exp(-max(uEye.y, 0.) / 1500.) * d * (abs(k) > 1e-3 ? (1. - exp(-k)) / k : 1.);
  float T = exp(-od);
  vec3 c = skyLut(normalize(vec3(dir.x, max(dir.y, 0.) + .035, dir.z)));
  float w = exp(-d * .035 * uInCloud);
  return vec4(mix(uAmb * .3 + uSunE * .05, c * (1. - T), w), T * w);
}
vec3 aerial(vec3 col, vec3 p){
  vec4 h = haze(p);
  vec3 T = pow(vec3(h.a), vec3(.8, 1., 1.25)); // blue is scattered out of the view path first
  return col * T + h.rgb;
}
float cloudShadow(vec3 p){
  vec2 q = p.xz + uSunDir.xz / max(uSunDir.y, .12) * max(0., ${CLOUD_BASE.toFixed(1)} - p.y);
  return 1. - .8 * textureLod(uCloudTex, (q - uCloudOff) / ${CLOUD_TILE.toFixed(1)}, 0.).r;
}
`;
export const OUT = /* glsl */ `
#include <tonemapping_fragment>
#include <colorspace_fragment>
`;
