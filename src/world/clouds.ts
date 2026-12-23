import {
  BufferAttribute, DataTexture, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter,
  Mesh, RedFormat, RepeatWrapping, RGBAFormat, ShaderMaterial, Vector3,
} from 'three';
import { ATMO, CLOUD_BASE, CLOUD_TILE, OUT, U } from './atmosphere.ts';

const FAR = CLOUD_TILE / 2 - 500;
let seed = 5; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

/** 2x2 atlas of eroded puffs: rg = normal, b = self-occlusion, a = density. */
function puffAtlas() {
  const C = 192, S = C * 2, d = new Uint8Array(S * S * 4), F = 64, lat = Float32Array.from({ length: F * F * 4 }, rnd);
  const vn = (x: number, y: number, l: number) => { const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v), at = (p: number, q: number) => lat[(((q % F) + F) % F) * F + (((p % F) + F) % F) + l * F * F]; return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b; };
  for (let c = 0; c < 4; c++) {
    const f = new Float32Array(C * C);
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      const u = (x / (C - 1)) * 2 - 1, v = (y / (C - 1)) * 2 - 1; let n = 0, a = 0.5;
      for (let o = 0, s = 1.7; o < 5; o++, s *= 2.05, a *= 0.46) n += a * (1 - Math.abs(vn(u * s + 9 + o * 3, v * s + 20, c) * 2 - 1)); // billowy
      const r = Math.hypot(u, v);
      f[y * C + x] = ((t) => t * t * (3 - 2 * t))(Math.max(0, Math.min(1, (1 - r * 1.08) * 1.15 + (n - 0.55) * 1.0 * (0.25 + r)))) * Math.max(0, Math.min(1, (1 - r) * 5));
    }
    for (let y = 0; y < C; y++) for (let x = 0; x < C; x++) {
      const g = (i: number, j: number) => f[Math.min(C - 1, Math.max(0, j)) * C + Math.min(C - 1, Math.max(0, i))];
      const u = (x / (C - 1)) * 2 - 1, v = (y / (C - 1)) * 2 - 1;
      const nx = Math.max(-1, Math.min(1, u * 0.8 - (g(x + 5, y) - g(x - 5, y)) * 1.1)), ny = Math.max(-1, Math.min(1, v * 0.8 - (g(x, y + 5) - g(x, y - 5)) * 1.1));
      const k = ((y + (c >> 1) * C) * S + x + (c & 1) * C) * 4, e = f[y * C + x];
      d[k] = 127.5 + nx * 127.5; d[k + 1] = 127.5 + ny * 127.5; d[k + 2] = Math.min(255, 175 + e * 80); d[k + 3] = 255 * Math.pow(e, 0.8);
    }
  }
  const t = new DataTexture(d, S, S, RGBAFormat); t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

/** Drifting cumulus field made of lit, depth-sorted puffs. The field tiles endlessly around the viewer. */
export class Clouds {
  readonly mesh: Mesh;
  private readonly puffs: Float32Array; // x, y, z, size, relative height, seed, outward x, outward z
  private readonly n: number;
  private readonly aPos: InstancedBufferAttribute;
  private readonly aDat: InstancedBufferAttribute;
  private readonly geo: InstancedBufferGeometry;
  private readonly order: number[] = [];
  private readonly key: Float32Array;
  private tick = 0;

  constructor(count: number) {
    const list: number[] = [], S = 512, shadow = new Float32Array(S * S);
    for (let c = 0; c < count; c++) {
      const cx = rnd() * CLOUD_TILE, cz = rnd() * CLOUD_TILE, big = 0.55 + rnd() ** 2 * 1.5, n = Math.round(13 + big * 14);
      const ang = rnd() * 6.28, base = CLOUD_BASE + rnd() * 130;
      for (let i = 0; i < n; i++) {
        const a = rnd() * 6.28, r = Math.sqrt(rnd()), ex = Math.cos(a) * r * 700 * big, ez = Math.sin(a) * r * 400 * big;
        const x = cx + ex * Math.cos(ang) - ez * Math.sin(ang), z = cz + ex * Math.sin(ang) + ez * Math.cos(ang);
        const tall = (1 - r * r) * rnd(), size = (210 + 230 * rnd()) * (0.6 + 0.4 * big) * (1 - 0.35 * r);
        list.push(x, base + size * 0.3 + tall * 520 * big, z, size, Math.min(1, tall * 1.1 + 0.1), rnd(), (x - cx) / (600 * big), (z - cz) / (600 * big));
        const R = (size * 0.62 / CLOUD_TILE) * S, px = (x / CLOUD_TILE) * S, pz = (z / CLOUD_TILE) * S;
        for (let v = Math.floor(pz - R); v <= pz + R; v++) for (let u = Math.floor(px - R); u <= px + R; u++) {
          const q = 1 - Math.hypot(u - px, v - pz) / R; if (q > 0) shadow[((v + S) % S) * S + ((u + S) % S)] += q * 1.1;
        }
      }
    }
    this.puffs = new Float32Array(list); this.n = list.length / 8; this.key = new Float32Array(this.n);
    const st = new DataTexture(Uint8Array.from(shadow, (v) => 255 * (1 - Math.exp(-v * 1.5))), S, S, RedFormat);
    st.wrapS = st.wrapT = RepeatWrapping; st.magFilter = st.minFilter = LinearFilter; st.needsUpdate = true; U.uCloudTex.value = st;

    const g = (this.geo = new InstancedBufferGeometry());
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.aPos = new InstancedBufferAttribute(new Float32Array(this.n * 4), 4); this.aDat = new InstancedBufferAttribute(new Float32Array(this.n * 4), 4);
    this.aPos.setUsage(35048); this.aDat.setUsage(35048); g.setAttribute('aPos', this.aPos); g.setAttribute('aDat', this.aDat);
    const mat = new ShaderMaterial({
      uniforms: { ...U, uPuff: { value: puffAtlas() } }, transparent: true, depthWrite: false,
      vertexShader: /* glsl */ `
        ${ATMO}
        attribute vec4 aPos, aDat; varying vec3 vN;
        varying vec2 vUv, vQ; varying vec3 vR, vUp, vF, vCol, vSun; varying vec4 vHz; varying float vA;
        void main(){
          // Faces the head position, never the head orientation, so puffs do not swivel as you look around.
          vec3 f = uEye - aPos.xyz; float d = length(f); f /= max(d, 1.);
          vec3 r = normalize(cross(abs(f.y) > .98 ? vec3(0., 0., 1.) : vec3(0., 1., 0.), f)), u = cross(f, r);
          float s = sin(aDat.y * 6.28), c = cos(aDat.y * 6.28); vec2 q = position.xy;
          vR = r * c + u * s; vUp = u * c - r * s; vF = f;
          vec3 p = aPos.xyz + (vR * q.x + vUp * q.y) * aPos.w;
          vQ = q; vUv = (q * .485 + .5 + vec2(mod(floor(aDat.y * 40.), 2.), mod(floor(aDat.y * 20.), 2.))) * .5;
          float h = aDat.x; vN = normalize(vec3(aDat.z, h * 1.3 - .15, aDat.w) + vec3(0., .01, 0.)); float mu = max(dot(-f, uSunDir), 0.);
          vSun = uSunE * mix(.45, 1., h) * (1. + 1.6 * pow(mu, 7.));
          vCol = uAmb * mix(.2, .36, h) + uSunE * mix(.02, .07, h);
          vHz = haze(aPos.xyz);
          vA = smoothstep(${FAR.toFixed(1)}, ${(FAR - 5000).toFixed(1)}, length(aPos.xz - uEye.xz)) * smoothstep(aPos.w * .15, aPos.w * 1.1, d);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
          if (vA <= 0.) gl_Position = vec4(2., 2., 2., 1.);
        }`,
      fragmentShader: /* glsl */ `
        ${ATMO}
        uniform sampler2D uPuff;
        varying vec2 vUv, vQ; varying vec3 vR, vUp, vF, vCol, vSun, vN; varying vec4 vHz; varying float vA;
        void main(){
          vec4 t = texture2D(uPuff, vUv); float a = t.a * vA; if (a < .01) discard;
          vec2 n = t.rg * 2. - 1.; vec3 N = normalize(vR * n.x + vUp * n.y + vF * sqrt(max(.05, 1. - dot(n, n)))); N = normalize(N * .6 + vN); // the cloud as a whole shades, not each puff
          float w = clamp(dot(N, uSunDir) * .5 + .5, 0., 1.); w = mix(w * w, w, .35);
          float rim = (1. - t.a) * pow(max(dot(-vF, uSunDir), 0.), 5.);
          vec3 c = vSun * (w * .3 + rim * .4) * t.b + vCol * (.8 + .2 * N.y);
          gl_FragColor = vec4(c * vHz.a + vHz.rgb, a * .93);
          ${OUT}
        }`,
    });
    this.mesh = new Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5;
    for (let i = 0; i < this.n; i++) this.order.push(i);
  }

  /** Drift, wrap around the viewer, re-sort. Also reports how deep inside cloud the viewer is. */
  update(eye: Vector3, dt: number) {
    const o = U.uCloudOff.value; o.x = (o.x + 5.5 * dt) % CLOUD_TILE; o.y = (o.y + 2 * dt) % CLOUD_TILE;
    if (this.tick++ % 5) return;
    const p = this.puffs, T = CLOUD_TILE, pos = this.aPos.array as Float32Array, dat = this.aDat.array as Float32Array, key = this.key;
    const wrap = (v: number) => v - Math.floor(v / T + 0.5) * T;
    let inside = 0;
    for (let i = 0; i < this.n; i++) {
      const dx = wrap(p[i * 8] + o.x - eye.x), dy = p[i * 8 + 1] - eye.y, dz = wrap(p[i * 8 + 2] + o.y - eye.z), d = Math.hypot(dx, dy, dz);
      key[i] = d; inside += Math.max(0, 1 - d / (p[i * 8 + 3] * 0.75));
    }
    this.order.sort((a, b) => key[b] - key[a]);
    let n = 0;
    for (const i of this.order) {
      if (key[i] > FAR) continue;
      pos[n * 4] = eye.x + wrap(p[i * 8] + o.x - eye.x); pos[n * 4 + 1] = p[i * 8 + 1]; pos[n * 4 + 2] = eye.z + wrap(p[i * 8 + 2] + o.y - eye.z); pos[n * 4 + 3] = p[i * 8 + 3];
      for (let q = 0; q < 4; q++) dat[n * 4 + q] = p[i * 8 + 4 + q]; n++;
    }
    this.aPos.needsUpdate = this.aDat.needsUpdate = true; this.geo.instanceCount = n;
    U.uInCloud.value += (Math.min(1, inside * 0.9) - U.uInCloud.value) * 0.25;
  }
}
