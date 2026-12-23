/** Bakes public/terrain.bin: an eroded island heightmap plus a material map. Run with `npm run bake`. */
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { MAP_N as N, MAP_CELL, MAT_N as M, H_MIN, H_RANGE, RUNWAY, TOWNS } from '../src/world/layout.ts';

let seed = 1337;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const perm = new Uint8Array(512);
{
  const p = [...Array(256).keys()];
  for (let i = 255; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [p[i], p[j]] = [p[j], p[i]]; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
}
const GX = new Float64Array(256), GY = new Float64Array(256);
for (let i = 0; i < 256; i++) { GX[i] = Math.cos((i / 256) * Math.PI * 2); GY[i] = Math.sin((i / 256) * Math.PI * 2); }
function noise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const X = xi & 255, Y = yi & 255;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10), v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const g = (a: number, dx: number, dy: number) => GX[a] * dx + GY[a] * dy;
  const a = g(perm[perm[X] + Y], fx, fy), b = g(perm[perm[X + 1] + Y], fx - 1, fy);
  const c = g(perm[perm[X] + Y + 1], fx, fy - 1), d = g(perm[perm[X + 1] + Y + 1], fx - 1, fy - 1);
  return (a + (b - a) * u + (c + (d - c) * u - (a + (b - a) * u)) * v) * 1.5;
}
const fbm = (x: number, y: number, o: number) => {
  let s = 0, a = 0.5;
  for (let i = 0; i < o; i++) { s += a * noise(x, y); x = x * 2.03 + 17.1; y = y * 2.03 + 9.7; a *= 0.5; }
  return s;
};
const ridged = (x: number, y: number, o: number) => {
  let s = 0, a = 0.5, w = 1;
  for (let i = 0; i < o; i++) {
    let n = 1 - Math.abs(noise(x, y)); n *= n;
    s += a * n * w; w = Math.min(1, n * 1.6);
    x = x * 2.07 + 5.3; y = y * 2.07 + 31.7; a *= 0.48;
  }
  return s;
};
const ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const segDist = (px: number, py: number, pts: number[][]) => {
  let best = 1e9;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
    const dx = bx - ax, dy = by - ay;
    const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(px - ax - dx * t, py - ay - dy * t));
  }
  return best;
};

const FJORD = [[22, -7], [15, -5.5], [11, -8], [7.5, -7], [5.5, -9.5], [3, -10.2]];
console.time('base');
const h = new Float32Array(N * N);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = ((i - N / 2) * MAP_CELL) / 1000, z = ((j - N / 2) * MAP_CELL) / 1000;
  const wx = x + fbm(x * 0.17 + 40, z * 0.17, 4) * 3.2, wz = z + fbm(x * 0.17, z * 0.17 + 80, 4) * 3.2;
  const r = Math.hypot(wx, wz * 1.05);
  let land = ss(18.5, 14, r);
  land *= ss(4.2, 6.6, Math.hypot(wx - 2.5, (wz - 12) * 0.85)); // southern bay
  const plain = ss(1, 2.3, Math.hypot(x / 2.3, z / 3.1));
  const mtn = Math.max(ss(3.5, 11, -wz), ss(7, 13, -wx) * 0.7, ss(8.5, 14, wx) * 0.55) * plain;
  const hills = 40 + 70 * (fbm(wx * 0.45, wz * 0.45, 6) + 0.35) + 190 * ss(0.1, 0.9, ridged(wx * 0.22 + 9, wz * 0.22, 6)) * plain;
  const peaks = Math.pow(ridged(wx * 0.13 + 3.1, wz * 0.13 + 7.7, 9), 1.55) * 3300;
  let e = mix(RUNWAY.elev + 6 * fbm(x * 0.8, z * 0.8, 3), hills, plain) + mtn * peaks;
  e = mix(-130 + 40 * fbm(x * 0.3, z * 0.3, 3), e, land);
  const f = segDist(wx * 0.6 + x * 0.4, wz * 0.6 + z * 0.4, FJORD);
  e = mix(Math.min(e, -45), e, ss(0.35, 2.4, f));
  h[j * N + i] = e;
}
console.timeEnd('base');

console.time('erosion');
const flow = new Float32Array(N * N);
{
  for (let i = 0; i < h.length; i++) h[i] /= MAP_CELL;
  const R = 3, off: number[] = [], wt: number[] = [];
  let sum = 0;
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
    const d = Math.hypot(x, y);
    if (d < R) { off.push(y * N + x); wt.push(1 - d / R); sum += 1 - d / R; }
  }
  for (let i = 0; i < wt.length; i++) wt[i] /= sum;
  const DROPS = 2_600_000;
  for (let n = 0; n < DROPS; n++) {
    let x = 5 + rnd() * (N - 11), y = 5 + rnd() * (N - 11), dx = 0, dy = 0, sp = 1, water = 1, sed = 0;
    for (let life = 0; life < 80; life++) {
      const ix = x | 0, iy = y | 0, u = x - ix, v = y - iy, k = iy * N + ix;
      const a = h[k], b = h[k + 1], c = h[k + N], d = h[k + N + 1];
      const gx = (b - a) * (1 - v) + (d - c) * v, gy = (c - a) * (1 - u) + (d - b) * u;
      const h0 = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
      if (h0 < -0.3) break;
      dx = dx * 0.08 - gx * 0.92; dy = dy * 0.08 - gy * 0.92;
      const l = Math.hypot(dx, dy); if (l < 1e-6) break;
      dx /= l; dy /= l; x += dx; y += dy;
      if (x < 4 || y < 4 || x > N - 6 || y > N - 6) break;
      flow[k] += water;
      const jx = x | 0, jy = y | 0, p = x - jx, q = y - jy, m = jy * N + jx;
      const h1 = h[m] * (1 - p) * (1 - q) + h[m + 1] * p * (1 - q) + h[m + N] * (1 - p) * q + h[m + N + 1] * p * q;
      const dh = h1 - h0, cap = Math.max(-dh * sp * water * 3, 0.004);
      if (sed > cap || dh > 0) {
        const dep = dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.25;
        sed -= dep;
        h[k] += dep * (1 - u) * (1 - v); h[k + 1] += dep * u * (1 - v);
        h[k + N] += dep * (1 - u) * v; h[k + N + 1] += dep * u * v;
      } else {
        const er = Math.min((cap - sed) * 0.22, -dh);
        for (let i = 0; i < off.length; i++) h[k + off[i]] -= er * wt[i];
        sed += er;
      }
      sp = Math.sqrt(Math.max(0.01, sp * sp - dh * 2)); if (sp > 5) sp = 5;
      water *= 0.985;
    }
  }
  for (let i = 0; i < h.length; i++) h[i] *= MAP_CELL;
}
console.timeEnd('erosion');

// Level the airfield and ease the town sites.
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = (i - N / 2) * MAP_CELL, z = (j - N / 2) * MAP_CELL, k = j * N + i;
  const d = Math.hypot(Math.max(0, Math.abs(x) - 320), Math.max(0, Math.abs(z) - 1050));
  h[k] = mix(RUNWAY.elev, h[k], ss(0, 900, d));
  for (const t of TOWNS) {
    const w = 1 - ss(t.r * 0.5, t.r * 1.5, Math.hypot(x - t.x, z - t.z));
    if (w > 0) h[k] = mix(h[k], 45 + (h[k] - 45) * 0.35, w);
  }
}

const blur = (src: Float32Array, n: number, r: number) => {
  let a = src;
  for (let pass = 0; pass < 2; pass++) {
    const t = new Float32Array(n * n), o = new Float32Array(n * n), w = 2 * r + 1, cl = (v: number) => Math.min(n - 1, Math.max(0, v));
    for (let j = 0; j < n; j++) { let s = 0; for (let i = -r; i <= r; i++) s += a[j * n + cl(i)]; for (let i = 0; i < n; i++) { t[j * n + i] = s / w; s += a[j * n + cl(i + r + 1)] - a[j * n + cl(i - r)]; } }
    for (let i = 0; i < n; i++) { let s = 0; for (let j = -r; j <= r; j++) s += t[cl(j) * n + i]; for (let j = 0; j < n; j++) { o[j * n + i] = s / w; s += t[cl(j + r + 1) * n + i] - t[cl(j - r) * n + i]; } }
    a = o;
  }
  return a;
};
const small = new Float32Array(M * M), flowS = new Float32Array(M * M);
for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
  small[j * M + i] = h[2 * j * N + 2 * i];
  let f = 0; for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) f += flow[(2 * j + b) * N + 2 * i + a];
  flowS[j * M + i] = f / 4;
}
const b1 = blur(small, M, 3), b2 = blur(small, M, 12);
const mat = new Uint8Array(M * M * 4);
for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
  const k = j * M + i, x = (i - M / 2) * 40, z = (j - M / 2) * 40, e = small[k];
  const ex = small[j * M + Math.min(M - 1, i + 1)] - small[j * M + Math.max(0, i - 1)];
  const ez = small[Math.min(M - 1, j + 1) * M + i] - small[Math.max(0, j - 1) * M + i];
  const slope = Math.hypot(ex, ez) / 80;
  const ao = Math.min(1, Math.max(0.25, 1 - Math.max(0, b1[k] - e) / 45 - Math.max(0, b2[k] - e) / 330));
  const nearField = Math.min(ss(300, 420, Math.abs(x)) + ss(1150, 1700, Math.abs(z)), 1);
  let town = 0; for (const t of TOWNS) town = Math.max(town, 1 - ss(t.r * 0.7, t.r * 1.15, Math.hypot(x - t.x, z - t.z)));
  const n = fbm(x / 2100, z / 2100, 6) + fbm(x / 420 + 50, z / 420, 3) * 0.35;
  const low = 1 - ss(110, 230, e), flat = 1 - ss(0.07, 0.17, slope);
  const farm = low * flat * ss(5, 10, e) * nearField * ss(-0.12, 0.05, 0.2 - n);
  let forest = ss(-0.02, 0.14, n + 0.16 * ss(100, 350, e)) * (1 - ss(850, 1200, e + 260 * fbm(x / 600, z / 600, 3))) * (1 - ss(0.65, 0.95, slope)) * ss(5, 11, e);
  forest *= nearField * (1 - town) * (1 - farm * 0.93);
  mat[k * 4] = Math.min(255, Math.log2(1 + flowS[k]) * 26);
  mat[k * 4 + 1] = ao * 255; mat[k * 4 + 2] = forest * 255; mat[k * 4 + 3] = farm * (1 - town) * 255;
}

// Row-delta u16 heights split into byte planes compress far better than raw samples.
const lo = new Uint8Array(N * N), hi = new Uint8Array(N * N);
let mx = -1e9;
for (let j = 0; j < N; j++) { let prev = 0; for (let i = 0; i < N; i++) {
  const v = h[j * N + i]; mx = Math.max(mx, v);
  const q = Math.min(65535, Math.max(0, Math.round(((v - H_MIN) / H_RANGE) * 65535)));
  const d = (q - prev) & 0xffff; prev = q; lo[j * N + i] = d & 255; hi[j * N + i] = d >> 8;
} }
const planes = [0, 1, 2, 3].map((c) => { const p = new Uint8Array(M * M); for (let i = 0; i < p.length; i++) p[i] = (mat[i * 4 + c] - (i ? mat[(i - 1) * 4 + c] : 0)) & 255; return p; });
const out = gzipSync(Buffer.concat([lo, hi, ...planes]), { level: 9 });
writeFileSync(new URL('../public/terrain.bin', import.meta.url), out);
console.log(`peak ${mx.toFixed(0)} m, file ${(out.length / 1e6).toFixed(1)} MB`);
