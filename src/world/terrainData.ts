import type { Vector3 } from 'three';
import type { Ground } from '../sim/aircraft.ts';
import { H_MIN, H_RANGE, MAP_CELL, MAP_N as N, MAT_N } from './layout.ts';

export class TerrainData implements Ground {
  readonly h: Float32Array;
  readonly mat: Uint8Array;
  private constructor(h: Float32Array, mat: Uint8Array) { this.h = h; this.mat = mat; }

  static async load(url: string): Promise<TerrainData> {
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error(`Could not load terrain (${res.status})`);
    let raw = new Uint8Array(await res.arrayBuffer());
    // Some hosts transparently inflate gzip content, so check the magic bytes.
    if (raw[0] === 0x1f && raw[1] === 0x8b) {
      raw = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    }
    const n2 = N * N, h = new Float32Array(n2), m2 = MAT_N * MAT_N, mat = new Uint8Array(m2 * 4);
    if (raw.length !== n2 * 2 + m2 * 4) throw new Error('Terrain file is corrupt; run `npm run bake`');
    for (let j = 0, k = 0; j < N; j++) for (let i = 0, p = 0; i < N; i++, k++) {
      p = (p + raw[k] + (raw[n2 + k] << 8)) & 0xffff;
      h[k] = H_MIN + (p / 65535) * H_RANGE;
    }
    for (let c = 0; c < 4; c++) for (let i = 0, p = 0, o = n2 * 2 + m2 * c; i < m2; i++) { p = (p + raw[o + i]) & 255; mat[i * 4 + c] = p; }
    return new TerrainData(h, mat);
  }

  /** Terrain height including the sea bed. */
  raw(x: number, z: number) {
    const fx = Math.min(N - 1.001, Math.max(0, x / MAP_CELL + N / 2)), fz = Math.min(N - 1.001, Math.max(0, z / MAP_CELL + N / 2));
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * N + i, h = this.h;
    return (h[k] * (1 - u) + h[k + 1] * u) * (1 - v) + (h[k + N] * (1 - u) + h[k + N + 1] * u) * v;
  }
  height(x: number, z: number) { return Math.max(0, this.raw(x, z)); }
  isWater(x: number, z: number) { return this.raw(x, z) <= 0; }
  normal(x: number, z: number, out: Vector3) {
    const d = 10;
    return out.set(this.height(x - d, z) - this.height(x + d, z), 2 * d, this.height(x, z - d) - this.height(x, z + d)).normalize();
  }
  /** Material channel (0 flow, 1 ao, 2 forest, 3 farmland), 0..1. */
  material(x: number, z: number, c: number) {
    const i = Math.min(MAT_N - 1, Math.max(0, Math.floor(x / 40 + MAT_N / 2))), j = Math.min(MAT_N - 1, Math.max(0, Math.floor(z / 40 + MAT_N / 2)));
    return this.mat[(j * MAT_N + i) * 4 + c] / 255;
  }

  /** Height of the sun-shadow volume above each texel, by sweeping away from the sun. */
  shadowVolume(sx: number, sy: number, sz: number) {
    const s = new Float32Array(N * N), h = this.h, alongX = Math.abs(sx) > Math.abs(sz);
    const major = alongX ? sx : sz, minor = alongX ? sz : sx, step = major > 0 ? 1 : -1;
    const slope = minor / Math.abs(major), drop = (sy / Math.abs(major)) * MAP_CELL;
    for (let a = 0; a < N; a++) {
      const m = step > 0 ? N - 1 - a : a, src = m + step, edge = src < 0 || src >= N;
      for (let n = 0; n < N; n++) {
        const k = alongX ? n * N + m : m * N + n, g = Math.max(0, h[k]);
        let v = g;
        if (!edge) {
          const f = Math.min(N - 1.001, Math.max(0, n + slope)), i = f | 0, t = f - i;
          const k0 = alongX ? i * N + src : src * N + i, k1 = alongX ? k0 + N : k0 + 1;
          v = Math.max(g, s[k0] * (1 - t) + s[k1] * t - drop);
        }
        s[k] = v;
      }
    }
    return s;
  }
}
