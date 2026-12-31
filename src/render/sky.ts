import * as THREE from 'three';
import type { Theme } from '../world/levels';
import { fbm, vnoise } from '../world/noise';

const NOISE = `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y); }
float fbm2(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 6; i++){ s += a * n2(p); p = mat2(1.6,1.2,-1.2,1.6) * p; a *= 0.5; } return s; }
`;

/** Sky dome with lit clouds, layered distant ranges, and an environment map baked from it. */
export class Sky {
  readonly group = new THREE.Group();
  readonly environment: THREE.Texture;

  constructor(renderer: THREE.WebGLRenderer, theme: Theme) {
    const sun = new THREE.Vector3(...theme.sunDir).normalize();
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        top: { value: new THREE.Color(theme.skyTop) },
        horizon: { value: new THREE.Color(theme.skyHorizon) },
        sunColor: { value: new THREE.Color(theme.sunColor) },
        sunDir: { value: sun },
        cover: { value: theme.clouds },
        neutral: { value: 0 },
      },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `
        uniform vec3 top, horizon, sunColor, sunDir; uniform float cover, neutral; varying vec3 vDir;
        ${NOISE}
        void main(){
          vec3 d = normalize(vDir);
          float up = max(d.y, 0.0);
          vec3 c = mix(horizon, top, 1.0 - exp(-up * 3.4));
          float s = max(dot(d, sunDir), 0.0);
          c += sunColor * (0.10 * pow(s, 5.0) + 0.28 * pow(s, 48.0));
          float disc = smoothstep(0.99955, 0.9998, s);
          if (d.y > 0.015) {
            vec2 p = d.xz / (d.y + 0.09) * 0.75;
            float n = fbm2(p + 4.0);
            float lit = fbm2(p + 4.0 + sunDir.xz * 0.16);
            float edge = 0.72 - cover * 0.42;
            float m = smoothstep(edge, edge + 0.24, n);
            // Thinner towards the sun side means brighter edges.
            float light = clamp(0.62 + (n - lit) * 3.2, 0.0, 1.0);
            vec3 cloud = mix(mix(top, horizon, 0.6) * 0.72, vec3(1.0) * 0.6 + sunColor * 0.75, light);
            cloud += sunColor * pow(s, 10.0) * (1.0 - m) * 0.8;
            m *= smoothstep(0.015, 0.16, d.y) * 0.92;
            c = mix(c, cloud, m);
            disc *= 1.0 - m;
          }
          c += sunColor * disc * 24.0;
          c = mix(c, vec3(dot(c, vec3(0.3, 0.55, 0.15))) * vec3(1.03, 1.0, 0.93), neutral);
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(4000, 48, 24), mat);
    dome.renderOrder = -3;
    dome.frustumCulled = false;

    // Bake lighting from the dome alone, above a dark ground.
    const env = new THREE.Scene();
    const envDome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), mat);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(49, 24), new THREE.MeshBasicMaterial({ color: new THREE.Color(theme.litter).multiplyScalar(0.22) }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -3;
    env.add(envDome, ground);
    const pmrem = new THREE.PMREMGenerator(renderer);
    // Skylight reaching the ground is filtered by cloud and canopy, so it is less blue.
    mat.uniforms.neutral.value = 0.62;
    this.environment = pmrem.fromScene(env, 0.02, 0.1, 100).texture;
    mat.uniforms.neutral.value = 0;
    pmrem.dispose();

    this.group.add(dome, this.range(theme, 3300, 520, 0.5, 11, -2), this.range(theme, 2500, 250, 0.2, 29, -1.5), this.range(theme, 1500, 110, 0.42, 47, -1, -150), this.range(theme, 1100, 90, 0.3, 83, -0.5, -210));
  }

  /** One ring of ridgelines, shaded by facing and fading into haze at its foot. */
  private range(theme: Theme, radius: number, height: number, haze: number, seed: number, order: number, sink = 0): THREE.Mesh {
    const seg = 420;
    const rows = 9;
    const pos: number[] = [];
    const ang: number[] = [];
    const lit: number[] = [];
    const idx: number[] = [];
    const fog = new THREE.Color(theme.skyHorizon).lerp(new THREE.Color(theme.fog), 0.5);
    const base = new THREE.Color(theme.farMountains);
    const lightA = Math.atan2(theme.sunDir[2], theme.sunDir[0]);
    const ridge = (a: number): number => {
      const x = Math.cos(a);
      const z = Math.sin(a);
      const r = 1 - Math.abs(fbm(x * 2.6 + seed, z * 2.6, 5, seed));
      return height * (0.25 + 0.85 * r * r + 0.3 * vnoise(x * 1.3, z * 1.3 + seed, seed + 3));
    };
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const h = ridge(a);
      const slope = (ridge(a + 0.012) - ridge(a - 0.012)) / height;
      const side = Math.sin(lightA - a) * slope * 9;
      for (let r = 0; r < rows; r++) {
        const t = r / (rows - 1);
        const y = -400 + (h + 400) * t;
        const jag = 1 + 0.03 * vnoise(a * 60, t * 7, seed);
        pos.push(Math.cos(a) * radius * jag, y, Math.sin(a) * radius * jag);
        ang.push(a, t);
        lit.push(Math.max(-1, Math.min(1, side)));
        if (i < seg && r < rows - 1) {
          const k = i * rows + r;
          idx.push(k, k + 1, k + rows, k + 1, k + rows + 1, k + rows);
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('ang', new THREE.Float32BufferAttribute(ang, 2));
    geo.setAttribute('lit', new THREE.Float32BufferAttribute(lit, 1));
    geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      side: THREE.DoubleSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        fogC: { value: fog },
        base: { value: sink ? new THREE.Color(theme.foliage[0]).multiplyScalar(0.13) : base },
        sun: { value: new THREE.Color(theme.sunColor) },
        snowLine: { value: sink ? 9 : 1.12 - theme.snow },
        haze: { value: haze },
        height: { value: height },
        seed: { value: seed },
      },
      vertexShader: 'attribute vec2 ang; attribute float lit; varying vec2 vA; varying float vLit; varying float vY; void main(){ vA = ang; vLit = lit; vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 fogC, base, sun; uniform float snowLine, haze, height, seed; varying vec2 vA; varying float vLit; varying float vY;
        ${NOISE}
        void main(){
          vec2 p = vec2(vA.x * 26.0 + seed, vA.y * 3.2);
          // Slanted gullies running down from the crest.
          float g = fbm2(vec2(p.x * 1.3 + p.y * 0.9, p.y * 0.8)) - 0.5;
          float f = fbm2(p * 5.0) - 0.5;
          float light = clamp(0.55 + vLit * 0.35 + g * 1.5 + f * 0.6, 0.0, 1.2);
          vec3 c = base * mix(0.45, 1.25, light) * mix(vec3(0.85, 0.95, 1.1), sun, light * 0.6);
          float lift = vY / height;
          float sn = smoothstep(-0.05, 0.07, lift - snowLine + f * 0.55 + g * 0.6);
          c = mix(c, mix(vec3(0.42, 0.5, 0.63), mix(vec3(0.9), sun, 0.5), light), sn);
          float h = haze + (1.0 - haze) * pow(1.0 - clamp(lift / 0.7 + 0.35, 0.0, 1.0), 1.6);
          gl_FragColor = vec4(mix(c, fogC, clamp(h, 0.0, 1.0)), 1.0);
        }`,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = sink;
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    return mesh;
  }

  update(camera: THREE.Camera): void {
    this.group.position.copy(camera.position);
  }
}
