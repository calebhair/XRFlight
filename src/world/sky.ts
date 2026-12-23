import { BackSide, Mesh, ShaderMaterial, SphereGeometry, type Texture } from 'three';
import { ATMO, OUT, U } from './atmosphere.ts';

/** Sky dome drawn at the far plane: scattering lookup, sun disc and thin high cirrus. */
export function makeSky(noise: Texture, forEnv = false) {
  const mat = new ShaderMaterial({
    uniforms: { ...U, uNoise: { value: noise } }, side: BackSide, depthWrite: false,
    vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.); gl_Position = ${forEnv ? 'p' : 'p.xyww'}; }`,
    fragmentShader: /* glsl */ `
      ${ATMO}
      uniform sampler2D uNoise; varying vec3 vD;
      void main(){
        vec3 d = normalize(vD), c = skyLut(vec3(d.x, max(d.y, 0.) + .004, d.z));
        float mu = dot(d, uSunDir);
        ${forEnv ? `if (d.y < 0.) c = mix(c, vec3(.075, .085, .05) * (uSunE * max(uSunDir.y, 0.) + uAmb) * .318, smoothstep(0., -.12, d.y));
        else c += uSunE * 14. * smoothstep(.9965, .9985, mu);` : `
        if (d.y > .015) {
          vec2 p = d.xz / (d.y + .09) * .55 + uTime * 2e-5;
          float a = textureLod(uNoise, p * vec2(.22, .5), 0.).r, b = textureLod(uNoise, p * vec2(.75, 1.9) + a * .22, 1.).r, m = textureLod(uNoise, p * .07 + .3, 0.).r;
          float ci = smoothstep(.42, 1.05, a * .55 + b * .5) * smoothstep(.38, .68, m) * smoothstep(.015, .2, d.y);
          vec3 lit = uSunE * (.07 + .22 * pow(max(mu, 0.), 10.)) + uAmb * .16;
          c = mix(c, lit, ci * .62);
        }
        c += uSunE * (260. * smoothstep(.999955, .999972, mu) + 1.1 * pow(max(mu, 0.), 2600.) + .1 * pow(max(mu, 0.), 220.));
        c = mix(c, uAmb * .3 + uSunE * .05, clamp(uInCloud * 1.5, 0., 1.));`}
        gl_FragColor = vec4(c, 1.);
        ${forEnv ? '' : OUT}
      }`,
  });
  const m = new Mesh(new SphereGeometry(10, 48, 24), mat);
  m.frustumCulled = false; m.renderOrder = -5;
  return m;
}
