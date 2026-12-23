import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, Group, InstancedBufferAttribute, InstancedBufferGeometry,
  InstancedMesh, Matrix4, Mesh, Object3D, Quaternion, ShaderMaterial, Sphere, Vector3, type Texture,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ATMO, OUT, U } from './atmosphere.ts';
import { RUNWAY, TOWNS } from './layout.ts';
import type { TerrainData } from './terrainData.ts';

const hash = (n: number) => { const v = Math.sin(n * 12.9898) * 43758.5453; return v - Math.floor(v); };

// ---------------------------------------------------------------- trees
const CELL = 400, RADIUS = 2400;
/** Rings of a unit tree. The vertex shader picks a conifer or broadleaf profile per instance. */
function treeGeometry(seg: number, rings: number[]) {
  const p: number[] = [], idx: number[] = [];
  rings.forEach((t, r) => { for (let i = 0; i < seg; i++) p.push(((i + (r % 2) * 0.5) / seg) * Math.PI * 2, t, hash(i * 7 + r * 31)); });
  for (let r = 0; r < rings.length - 1; r++) for (let i = 0; i < seg; i++) { const a = r * seg + i, b = r * seg + ((i + 1) % seg), c = a + seg, d = b + seg; idx.push(a, c, b, b, c, d); }
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3)); g.setIndex(idx); return g;
}
interface Cell { near: Mesh; far: Mesh; x: number; z: number }

/** Streams instanced forest cells around the viewer from the baked forest mask. */
export class Trees {
  readonly group = new Group();
  private readonly cells = new Map<string, Cell | null>();
  private readonly near = treeGeometry(7, [0.04, 0.16, 0.42, 0.7, 1]);
  private readonly far = treeGeometry(4, [0.05, 0.4, 1]);
  private readonly mat: ShaderMaterial;
  private readonly data: TerrainData;
  private readonly density: number;

  constructor(data: TerrainData, surf: { value: unknown }, noise: Texture, density: number) {
    this.data = data; this.density = density;
    this.mat = new ShaderMaterial({
      uniforms: { ...U, uSurf: surf, uNoise: { value: noise }, uR: { value: RADIUS } },
      vertexShader: /* glsl */ `
        ${ATMO}
        uniform float uR; uniform sampler2D uSurf; attribute vec4 aT; varying vec3 vC, vH; varying vec2 vU;
        void main(){
          vec3 base = (modelMatrix * vec4(aT.xyz, 1.)).xyz; float s = aT.w, r = fract(s * 37.7), t = position.y;
          float broad = step(base.y + r * 260., 330.);
          float grow = smoothstep(uR, uR * .82, distance(base.xz, uEye.xz));
          float H = s * mix(1.15, .82, broad) * grow;
          float rad = mix((1. - t) * .23 + .008, sqrt(max(0., 1. - pow(abs(t * 2. - 1.05), 2.2))) * .4, broad) * (.62 + .76 * fract(position.z * 7.3 + r * 13.));
          rad *= smoothstep(0., .1, t);
          float a = position.x + r * 6.28; vec3 o = vec3(cos(a) * rad, t, sin(a) * rad);
          vec3 n = normalize(vec3(cos(a), mix(.45, (t - .45) * 2.2, broad), sin(a)));
          vec3 p = base + o * H - vec3(0., .5, 0.);
          vec2 uv = (base.xz / 20. + 1024.5) / 2048.;
          float sun = texture2D(uSurf, uv).b * cloudShadow(base);
          float ndl = dot(n, uSunDir), w = max(0., ndl * .75 + .25);
          float back = pow(max(dot(normalize(p - uEye), uSunDir), 0.), 4.) * .25;
          vec3 alb = mix(vec3(.02, .042, .016), mix(vec3(.05, .082, .02), vec3(.085, .088, .024), fract(r * 9.1)), broad) * (.75 + .6 * fract(r * 5.3));
          float occ = mix(.4, 1., smoothstep(0., .65, t));
          vec3 E = uSunE * sun * (w + back) * occ + uAmb * (.5 + .4 * n.y) * occ;
          vec4 hz = haze(p); vC = alb * E * .3183 * hz.a; vH = hz.rgb; vU = vec2(position.x * .16 + r * 5., t * .55 + r);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
        }`,
      fragmentShader: `uniform sampler2D uNoise; varying vec3 vC, vH; varying vec2 vU; void main(){ vec4 n = texture2D(uNoise, vU); gl_FragColor = vec4(vC * (.3 + 1.5 * n.a * (.5 + n.r)) + vH, 1.); ${OUT} }`,
    });
  }

  private build(ci: number, cj: number): Cell | null {
    const x0 = ci * CELL, z0 = cj * CELL, out: number[] = [], n = Math.round(31 * Math.sqrt(this.density)), st = CELL / n;
    let lo = 1e9, hi = -1e9;
    for (let k = 0; k < n * n; k++) {
      const s = k + ci * 911 + cj * 3571, i = k % n, j = (k / n) | 0;
      const lx = (i + hash(s)) * st, lz = (j + hash(s + 0.3)) * st, x = x0 + lx, z = z0 + lz;
      const f = this.data.material(x, z, 2);
      if (f < 0.12 || hash(s + 0.7) > (f - 0.1) * 1.25) continue;
      const y = this.data.raw(x, z); if (y < 3) continue;
      lo = Math.min(lo, y); hi = Math.max(hi, y);
      out.push(lx, y, lz, 11 + hash(s + 0.9) * 13);
    }
    if (!out.length) return null;
    // Shuffle so the distant version can draw just the first part of the list.
    const c = out.length / 4, arr = new Float32Array(out.length);
    const ord = [...Array(c).keys()].sort((a, b) => hash(a * 1.7) - hash(b * 1.7));
    ord.forEach((o, i) => { for (let q = 0; q < 4; q++) arr[i * 4 + q] = out[o * 4 + q]; });
    const attr = new InstancedBufferAttribute(arr, 4), bs = new Sphere(new Vector3(CELL / 2, (lo + hi) / 2 + 10, CELL / 2), Math.hypot(CELL * 0.71, (hi - lo) / 2 + 25));
    const mk = (g: BufferGeometry, cnt: number) => {
      const ig = new InstancedBufferGeometry(); ig.index = g.index; ig.setAttribute('position', g.getAttribute('position')); ig.setAttribute('aT', attr);
      ig.instanceCount = cnt; ig.boundingSphere = bs;
      const m = new Mesh(ig, this.mat); m.position.set(x0, 0, z0); m.updateMatrixWorld(); m.matrixAutoUpdate = false; m.visible = false; this.group.add(m); return m;
    };
    return { near: mk(this.near, c), far: mk(this.far, Math.ceil(c * (this.density < 1 ? 0.6 : 0.8))), x: x0 + CELL / 2, z: z0 + CELL / 2 };
  }

  update(eye: Vector3, budget = 3) {
    const ci = Math.floor(eye.x / CELL), cj = Math.floor(eye.z / CELL), R = Math.ceil(RADIUS / CELL);
    for (let ring = 0; ring <= R && budget > 0; ring++) for (let j = -ring; j <= ring; j++) for (let i = -ring; i <= ring; i++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== ring || budget <= 0) continue;
      const k = `${ci + i},${cj + j}`; if (this.cells.has(k)) continue;
      if (Math.hypot((ci + i + 0.5) * CELL - eye.x, (cj + j + 0.5) * CELL - eye.z) > RADIUS + CELL * 0.71) continue;
      this.cells.set(k, this.build(ci + i, cj + j)); budget--;
    }
    for (const [k, c] of this.cells) {
      if (!c) { if (this.cells.size > 600) this.cells.delete(k); continue; }
      const d = Math.hypot(c.x - eye.x, c.z - eye.z);
      if (d > RADIUS + CELL * 1.6) { for (const m of [c.near, c.far]) { this.group.remove(m); m.geometry.index = null; m.geometry.dispose(); } this.cells.delete(k); continue; }
      const vis = d < RADIUS + CELL * 0.71; c.near.visible = vis && d < 750; c.far.visible = vis && d >= 750;
    }
  }
}

// ---------------------------------------------------------------- buildings
/** Vertex-coloured lit material for anything standing on the ground. A normal of zero length glows. */
function structureMaterial(windows: boolean) {
  return new ShaderMaterial({
    uniforms: U,
    vertexShader: /* glsl */ `
      varying vec3 vP, vN, vC, vL; varying float vG;
      void main(){
        mat4 m = modelMatrix; vC = vec3(1.);
        #ifdef USE_INSTANCING
        m = m * instanceMatrix;
        #endif
        #ifdef USE_COLOR
        vC *= color;
        #endif
        #ifdef USE_INSTANCING_COLOR
        if (color.r > .99) vC = instanceColor; // white vertex colour takes the instance tint
        #endif
        vec4 w = m * vec4(position, 1.); vP = w.xyz; vG = step(dot(normal, normal), .01);
        vN = normalize(mat3(m) * normal + vec3(0., 1e-5, 0.));
        vL = vec3(length(m[0].xyz) * position.x + length(m[2].xyz) * position.z, length(m[1].xyz) * position.y, normal.y);
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      ${ATMO}
      varying vec3 vP, vN, vC, vL; varying float vG;
      void main(){
        vec3 N = normalize(vN), alb = vC, V = normalize(uEye - vP); float gl = 0.;
        ${windows ? `if (abs(vL.z) < .2) {
          vec2 q = vL.xy / vec2(3.1, 2.9), f = fract(q); float px = fwidth(q.x) + fwidth(q.y);
          gl = step(.3, f.x) * step(f.x, .7) * step(.35, f.y) * step(f.y, .78) * smoothstep(.9, .3, px); alb = mix(alb, vec3(.03, .04, .05), gl); }` : ''}
        vec3 E = uSunE * cloudShadow(vP) * max(dot(N, uSunDir), 0.) + uAmb * (.6 + .4 * N.y) + uSunE * max(uSunDir.y, 0.) * .06 * (1. - N.y);
        vec3 c = alb * E * .3183;
        c += skyLut(reflect(-V, N)) * gl * (.06 + .6 * pow(1. - max(dot(N, V), 0.), 4.));
        c = mix(c, vC * 9., vG);
        gl_FragColor = vec4(aerial(c, vP), 1.);
        ${OUT}
      }`,
    vertexColors: true,
  });
}
const paint = (g: BufferGeometry, c: number | [number, number, number], glow = false) => {
  const col = Array.isArray(c) ? c : new Color(c).toArray(), n = g.getAttribute('position').count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set(col as number[], i * 3);
  const ng = g.index ? g.toNonIndexed() : g; const m = ng.getAttribute('position').count, b = new Float32Array(m * 3);
  for (let i = 0; i < m; i++) b.set(col as number[], i * 3);
  ng.setAttribute('color', new BufferAttribute(b, 3)); ng.deleteAttribute('uv');
  if (glow) (ng.getAttribute('normal').array as Float32Array).fill(0);
  return ng;
};
const box = (w: number, h: number, d: number, x: number, y: number, z: number, c: number | [number, number, number], glow = false) => { const g = new BoxGeometry(w, h, d); g.translate(x, y, z); return paint(g, c, glow); };

/** Unit house: tinted walls, gable roof of a fixed tile colour. */
function houseGeometry(roof: number) {
  const walls = box(1, 1, 1, 0, 0.5, 0, [1, 1, 1]);
  const o = 0.56, e = 0.97, r = 1.5, P = [[-o, e, o], [o, e, o], [0, r, o], [-o, e, -o], [o, e, -o], [0, r, -o]];
  const tris = [[1, 4, 5], [1, 5, 2], [3, 0, 2], [3, 2, 5], [0, 1, 2], [4, 3, 5]], pos: number[] = [];
  tris.forEach((t) => t.forEach((i) => pos.push(...P[i])));
  const g = new BufferGeometry(); g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3)); g.setAttribute('uv', new BufferAttribute(new Float32Array(36), 2)); g.computeVertexNormals();
  return mergeGeometries([walls, paint(g, roof)]);
}

export class Structures {
  readonly group = new Group();
  private readonly sock: Object3D;

  constructor(data: TerrainData) {
    const plain = structureMaterial(false), win = structureMaterial(true), m = new Matrix4(), q = new Quaternion(), up = new Vector3(0, 1, 0);
    const walls = [0xd8cfbd, 0xcbb89a, 0xe2ded4, 0xb58f72, 0xa9a59b, 0xd2b48c].map((c) => new Color(c));
    const total = TOWNS.reduce((s, t) => s + t.n, 0) + 160;
    [0x7a3b28, 0x4c4a4a, 0x8a5a3c].forEach((roof, v) => {
      const im = new InstancedMesh(houseGeometry(roof), win, total); let n = 0, id = v;
      const put = (x: number, z: number, a: number, s: number) => {
        const y = data.raw(x, z); if (y < 4) return;
        const w = 9 + hash(id + 0.1) * 7, h = (hash(id + 0.2) > 0.75 ? 8.5 : 5.6) * s, d = 8 + hash(id + 0.4) * 5;
        im.setMatrixAt(n, m.compose(new Vector3(x, y - 0.8, z), q.setFromAxisAngle(up, a), new Vector3(w * s, h + 0.8, d * s)));
        im.setColorAt(n, walls[Math.floor(hash(id + 0.5) * walls.length)]); n++;
      };
      for (const t of TOWNS) for (let i = v; i < t.n; i += 3) {
        // Terraces along concentric and radial streets.
        id = i * 3.3 + t.x; const r = Math.sqrt(hash(id)) * t.r, a = hash(id + 0.6) * 6.283, ring = Math.round(r / 62) * 62 + 21 * (hash(id + 0.8) > 0.5 ? 1 : -1), aa = Math.round((a * ring) / 23) * (23 / Math.max(20, ring));
        put(t.x + Math.cos(aa) * ring, t.z + Math.sin(aa) * ring, -aa, 1);
      }
      for (let i = v; i < 420 && n < total; i += 3) { // scattered farmsteads
        id = i * 7.7 + 900; const a = hash(id) * 6.283, r = 1300 + Math.sqrt(hash(id + 0.3)) * 6500, x = Math.cos(a) * r, z = Math.sin(a) * r;
        if (data.material(x, z, 3) > 0.6 && Math.abs(x) > 420) { const b = hash(id + 0.9) * 3.14; put(x, z, b, 1); put(x + 22, z + 9, b + 1.57, 1.35); }
      }
      im.count = n; im.computeBoundingSphere(); this.group.add(im);
    });

    const Y = RUNWAY.elev, parts: BufferGeometry[] = [];
    // Hangars with open, dark mouths facing the apron.
    for (let i = 0; i < 4; i++) {
      const z = -85 + i * 52, x = 238, arch = new CylinderGeometry(19, 19, 40, 18, 1, false, 0, Math.PI); arch.rotateZ(Math.PI / 2); arch.rotateX(-Math.PI / 2); arch.scale(1, 0.52, 1);
      arch.computeBoundingBox(); const bb = arch.boundingBox!; arch.translate(x - (bb.min.x + bb.max.x) / 2, Y + 3 - bb.min.y, z - (bb.min.z + bb.max.z) / 2);
      parts.push(paint(arch, i % 2 ? 0x8b979c : 0x9aa39a), box(40, 3.2, 38, x, Y + 1.5, z, 0xb9b7ae), box(0.4, 8.2, 28, x - 20.1, Y + 4.1, z, 0x14161a), box(0.5, 0.7, 30, x - 20.3, Y + 8.4, z, 0xb23a2a));
    }
    // Control tower and terminal.
    parts.push(box(7, 17, 7, 226, Y + 8.5, 150, 0xd9d6cb), box(10, 1, 10, 226, Y + 17.4, 150, 0xc6c3b8), box(8.6, 3.4, 8.6, 226, Y + 19.6, 150, 0x1c2a30), box(10.4, 0.7, 10.4, 226, Y + 21.6, 150, 0xd9d6cb), box(0.2, 6, 0.2, 226, Y + 25, 150, 0x777777), box(24, 6, 46, 232, Y + 3, 184, 0xcfc8b8), box(24.6, 0.6, 47, 232, Y + 6.2, 184, 0x6d6a66), box(0.3, 2.2, 42, 219.9, Y + 3, 184, 0x1c2a30));
    // Parked aircraft.
    for (let i = 0; i < 6; i++) { const z = -70 + i * 26, x = 178, c = [0xf0f0ee, 0xe8e4d8, 0xd8dde2][i % 3], s = [0xb0261e, 0x1f4e8c, 0x2d6b3c][i % 3];
      parts.push(box(6.6, 1.1, 1, x, Y + 1.4, z, c), box(1.4, 0.13, 9, x - 0.6, Y + (i % 2 ? 1 : 2.05), z, c), box(0.8, 0.1, 3, x + 3.1, Y + 1.6, z, c), box(0.9, 1.3, 0.12, x + 3.1, Y + 2.3, z, s), box(1.6, 0.55, 0.9, x - 0.3, Y + 2.1, z, 0x1c2a30), box(6.7, 0.18, 1.04, x, Y + 1.45, z, s), box(0.2, 0.9, 0.2, x - 1.8, Y + 0.45, z, 0x222222), box(0.2, 0.9, 1.9, x, Y + 0.45, z, 0x222222)); }
    // Perimeter fuel tanks and trucks.
    for (const z of [-140, -152]) { const t = new CylinderGeometry(3, 3, 9, 14); t.rotateX(Math.PI / 2); t.translate(215, Y + 3.6, z); parts.push(paint(t, 0xe6e6e2)); }
    parts.push(box(2.4, 2.6, 7, 200, Y + 1.8, -128, 0xc9a227), box(2.4, 2, 2, 200, Y + 1.5, -123.4, 0xe6e6e2));
    // Runway edge, threshold and PAPI lights.
    const L = RUNWAY.halfLen, W = RUNWAY.halfWidth + 1.5;
    for (let z = -L; z <= L; z += 50) for (const s of [-1, 1]) parts.push(box(0.22, 0.3, 0.22, s * W, Y + 0.2, z, [1, 0.82, 0.55], true));
    for (let x = -W + 1.5; x < W; x += 3) for (const s of [-1, 1]) parts.push(box(0.25, 0.3, 0.12, x, Y + 0.2, s * (L + 41), [0.1, 1, 0.35], true));
    for (const s of [-1, 1]) for (let i = 0; i < 4; i++) parts.push(box(1.1, 0.6, 0.7, -s * (W + 10 + i * 6), Y + 0.5, s * (L - 300), 0x9a9a95));
    const mast = new CylinderGeometry(0.06, 0.09, 7, 6); mast.translate(-42, Y + 3.5, 520); parts.push(paint(mast, 0xdddddd));
    const field = new Mesh(mergeGeometries(parts), plain); this.group.add(field);

    // PAPI lamps: colour depends on approach angle, updated per frame.
    this.papi = new InstancedMesh(box(0.8, 0.35, 0.1, 0, 0, 0, [1, 1, 1], true), plain, 8);
    for (let k = 0; k < 8; k++) { const s = k < 4 ? 1 : -1, i = k % 4; this.papi.setMatrixAt(k, m.makeTranslation(-s * (W + 10 + i * 6), Y + 0.55, s * (L - 300) + s * 0.4)); this.papi.setColorAt(k, new Color(1, 0, 0)); }
    this.papi.computeBoundingSphere(); this.group.add(this.papi);

    const cone: BufferGeometry[] = []; for (let i = 0; i < 5; i++) { const g = new CylinderGeometry(0.5 - i * 0.06, 0.44 - i * 0.06, 0.8, 10, 1, true); g.rotateZ(Math.PI / 2); g.translate(0.4 + i * 0.8, 0, 0); cone.push(paint(g, i % 2 ? 0xf2f2ee : 0xe2581c)); }
    const tip = new ConeGeometry(0.2, 0.3, 8); tip.rotateZ(-Math.PI / 2); tip.translate(4.1, 0, 0); cone.push(paint(tip, 0xe2581c));
    this.sock = new Mesh(mergeGeometries(cone), plain); this.sock.position.set(-42, Y + 6.8, 520); this.group.add(this.sock);
  }
  private readonly papi: InstancedMesh;

  update(eye: Vector3, wind: Vector3, t: number) {
    const w = Math.hypot(wind.x, wind.z);
    this.sock.rotation.set(0, Math.atan2(-wind.z, wind.x) + Math.sin(t * 1.7) * 0.09, -1.15 + Math.min(1.1, w * 0.13) + Math.sin(t * 3.1) * 0.05);
    const c = new Color();
    for (let k = 0; k < 8; k++) {
      const s = k < 4 ? 1 : -1, z = s * (RUNWAY.halfLen - 300), ang = (Math.atan2(eye.y - RUNWAY.elev, Math.max(1, (eye.z - z) * s)) * 180) / Math.PI;
      this.papi.setColorAt(k, ang > 2.5 + (k % 4) * 0.33 ? c.setRGB(1, 0.95, 0.85) : c.setRGB(1, 0.03, 0.02));
    }
    this.papi.instanceColor!.needsUpdate = true;
  }
}
