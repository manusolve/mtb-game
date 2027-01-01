import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { Theme } from '../world/levels';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const DEPTH = `
uniform sampler2D tDepth; uniform mat4 projInv;
vec3 viewPos(vec2 uv){ float z = texture2D(tDepth, uv).r; vec4 p = projInv * vec4(vec3(uv, z) * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
`;

export interface PostFrame {
  exposure: number;
  speed: number;
  time: number;
}

/**
 * HDR pipeline: multisampled scene, half-res ambient occlusion, sun-lit height haze, light
 * shafts, bloom, speed blur at the frame edges and a filmic grade. Each stage can be dropped.
 */
export class Post {
  private scene: THREE.WebGLRenderTarget;
  private ao: THREE.WebGLRenderTarget;
  private aoB: THREE.WebGLRenderTarget;
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private shaft: THREE.WebGLRenderTarget;
  private aoMat: THREE.ShaderMaterial;
  private aoBlur: THREE.ShaderMaterial;
  private down: THREE.ShaderMaterial;
  private blur: THREE.ShaderMaterial;
  private shaftMat: THREE.ShaderMaterial;
  private grade: THREE.ShaderMaterial;
  private quad = new FullScreenQuad();
  private sun = new THREE.Vector3(0, 1, 0);
  private v = new THREE.Vector3();
  useAo = true;
  useGlow = true;

  constructor(private renderer: THREE.WebGLRenderer) {
    const opt = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    this.scene = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.scene.depthTexture = new THREE.DepthTexture(4, 4, THREE.FloatType);
    const byte = { depthBuffer: false } as const;
    this.ao = new THREE.WebGLRenderTarget(4, 4, byte);
    this.aoB = new THREE.WebGLRenderTarget(4, 4, byte);
    this.a = new THREE.WebGLRenderTarget(4, 4, opt);
    this.b = new THREE.WebGLRenderTarget(4, 4, opt);
    this.shaft = new THREE.WebGLRenderTarget(4, 4, opt);
    const depth = { tDepth: { value: this.scene.depthTexture }, projInv: { value: new THREE.Matrix4() } };
    const make = (uniforms: Record<string, THREE.IUniform>, fragmentShader: string): THREE.ShaderMaterial =>
      new THREE.ShaderMaterial({ vertexShader: VERT, depthTest: false, depthWrite: false, uniforms, fragmentShader });

    this.aoMat = make(
      { ...depth, scale: { value: 1 }, aspect: { value: 1 } },
      `varying vec2 vUv; uniform float scale, aspect; ${DEPTH}
      void main(){
        vec3 p = viewPos(vUv);
        if (p.z < -70.0) { gl_FragColor = vec4(1.0); return; }
        vec3 n = normalize(cross(dFdx(p), dFdy(p)));
        float occ = 0.0;
        float a0 = hash(gl_FragCoord.xy) * 6.283;
        float R = 0.7;
        float rad = min(R * scale / -p.z, 0.16);
        for (int i = 0; i < 12; i++) {
          float f = (float(i) + 0.5) / 12.0;
          float a = a0 + float(i) * 2.399963;
          vec3 d = viewPos(vUv + vec2(cos(a) / aspect, sin(a)) * rad * sqrt(f)) - p;
          float l = length(d) + 1e-4;
          occ += max(0.0, dot(d / l, n) - 0.12) * smoothstep(R * 2.0, R * 0.3, l);
        }
        float ao = clamp(1.0 - occ / 12.0 * 2.5, 0.0, 1.0);
        gl_FragColor = vec4(mix(ao, 1.0, smoothstep(40.0, 70.0, -p.z)));
      }`,
    );
    this.aoBlur = make(
      { ...depth, t: { value: null }, dir: { value: new THREE.Vector2() } },
      `varying vec2 vUv; uniform sampler2D t; uniform vec2 dir; ${DEPTH}
      void main(){
        float z = viewPos(vUv).z, s = 0.0, w = 0.0;
        for (int i = -3; i <= 3; i++) {
          vec2 q = vUv + dir * float(i);
          float k = exp(-abs(viewPos(q).z - z) * 6.0 / max(1.0, -z * 0.2));
          s += texture2D(t, q).r * k; w += k;
        }
        gl_FragColor = vec4(s / w);
      }`,
    );
    this.down = make(
      { t: { value: null }, px: { value: new THREE.Vector2() } },
      `varying vec2 vUv; uniform sampler2D t; uniform vec2 px;
      void main(){ vec3 c = vec3(0.0);
        for (int x = -1; x <= 1; x += 2) for (int y = -1; y <= 1; y += 2) c += min(texture2D(t, vUv + vec2(x, y) * px * 1.5).rgb, 8.0);
        c *= 0.25; float l = max(c.r, max(c.g, c.b));
        gl_FragColor = vec4(c * smoothstep(0.9, 2.4, l), 1.0); }`,
    );
    this.blur = make(
      { t: { value: null }, dir: { value: new THREE.Vector2() } },
      `varying vec2 vUv; uniform sampler2D t; uniform vec2 dir;
      void main(){ vec3 c = vec3(0.0); float w = 0.0;
        for (int i = -6; i <= 6; i++){ float k = exp(-float(i * i) / 18.0); c += texture2D(t, vUv + dir * float(i)).rgb * k; w += k; }
        gl_FragColor = vec4(c / w, 1.0); }`,
    );
    // Shafts: march towards the sun on screen, adding up how much open sky is visible.
    this.shaftMat = make(
      { tDepth: { value: this.scene.depthTexture }, sunUv: { value: new THREE.Vector2() }, aspect: { value: 1 } },
      `varying vec2 vUv; uniform sampler2D tDepth; uniform vec2 sunUv; uniform float aspect;
      void main(){
        vec2 d = sunUv - vUv; d *= min(1.0, 0.75 / length(d));
        float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float s = 0.0;
        for (int i = 0; i < 20; i++) {
          vec2 q = vUv + d * (float(i) + j) / 20.0;
          float in01 = step(0.0, q.x) * step(q.x, 1.0) * step(0.0, q.y) * step(q.y, 1.0);
          s += step(0.99999, texture2D(tDepth, clamp(q, 0.0, 1.0)).r) * in01 * (1.0 - 0.6 * float(i) / 20.0);
        }
        vec2 r = (vUv - sunUv) * vec2(aspect, 1.0);
        gl_FragColor = vec4(vec3(s / 14.0 * exp(-dot(r, r) * 1.6)), 1.0);
      }`,
    );
    this.grade = make(
      {
        ...depth,
        t: { value: null },
        tAo: { value: this.ao.texture },
        glow: { value: this.a.texture },
        tShaft: { value: this.shaft.texture },
        aoAmt: { value: 1 },
        glowAmt: { value: 0.3 },
        shaftAmt: { value: 0 },
        exposure: { value: 1 },
        speed: { value: 0 },
        time: { value: 0 },
        camWorld: { value: new THREE.Matrix4() },
        fogC: { value: new THREE.Color() },
        sunC: { value: new THREE.Color() },
        sunDir: { value: this.sun },
        haze: { value: 0.004 },
      },
      `varying vec2 vUv; uniform sampler2D t, tAo, glow, tShaft;
      uniform float aoAmt, glowAmt, shaftAmt, exposure, speed, time, haze; uniform vec3 fogC, sunC, sunDir; uniform mat4 camWorld; ${DEPTH}
      vec3 rrt(vec3 v){ return (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081); }
      vec3 aces(vec3 c){
        const mat3 i = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
        const mat3 o = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
        return clamp(o * rrt(i * (c / 0.6)), 0.0, 1.0);
      }
      void main(){
        vec2 q = vUv - vec2(0.5, 0.52);
        float r = length(q);
        vec3 c = texture2D(t, vUv).rgb;
        float amt = speed * smoothstep(0.3, 0.88, r) * 0.019;
        if (amt > 0.0005) {
          float j = hash(gl_FragCoord.xy + time);
          for (int i = 1; i <= 5; i++) c += texture2D(t, vUv - q * amt * (float(i) - j) * 1.4).rgb;
          c /= 6.0;
        }
        float z = texture2D(tDepth, vUv).r;
        if (z < 0.99999) {
          float ao = mix(1.0, texture2D(tAo, vUv).r, aoAmt);
          // Occlusion eats ambient light more than direct sun.
          float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
          c *= mix(ao, 1.0, smoothstep(0.35, 1.6, lum) * 0.6);
          vec3 vp = viewPos(vUv);
          vec3 ray = (camWorld * vec4(vp, 0.0)).xyz;
          float dist = length(ray);
          ray /= dist;
          float low = exp(clamp(-ray.y * dist * 0.014, -1.5, 1.2));
          float k = dist * haze * low;
          float f = 1.0 - exp(-k * k - k * 0.22);
          float s = max(dot(ray, sunDir), 0.0);
          c = mix(c, mix(fogC, sunC * 1.15, 0.55 * pow(s, 5.0) + 0.12 * s), f);
        }
        c += sunC * texture2D(tShaft, vUv).r * shaftAmt;
        c += texture2D(glow, vUv).rgb * glowAmt;
        c = aces(c * exposure);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, 0.9);
        c *= mix(vec3(0.985, 1.0, 1.02), vec3(1.015, 1.0, 0.98), smoothstep(0.1, 0.7, l));
        c *= 1.0 - 0.24 * smoothstep(0.35, 0.95, r);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb += (hash(gl_FragCoord.xy + fract(time) * 61.0) - 0.5) * 0.02;
      }`,
    );
  }

  setTheme(th: Theme): void {
    this.sun.set(...th.sunDir).normalize();
    this.grade.uniforms.fogC.value.set(th.fog);
    this.grade.uniforms.sunC.value.set(th.sunColor);
    this.grade.uniforms.haze.value = th.haze;
  }

  /** Haze density alone; the garage has none, and no sun to throw shafts. */
  setAtmosphere(haze: number): void {
    this.grade.uniforms.haze.value = haze;
    this.sun.set(0, 1, 0);
  }

  resize(w: number, h: number): void {
    const set = (t: THREE.WebGLRenderTarget, k: number): void => t.setSize(Math.max(1, w >> k), Math.max(1, h >> k));
    set(this.scene, 0);
    set(this.ao, 1);
    set(this.aoB, 1);
    set(this.a, 2);
    set(this.b, 2);
    set(this.shaft, 2);
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.quad.render(this.renderer);
  }

  private blurPair(mat: THREE.ShaderMaterial, a: THREE.WebGLRenderTarget, b: THREE.WebGLRenderTarget, k: number): void {
    mat.uniforms.t.value = a.texture;
    mat.uniforms.dir.value.set(k / a.width, 0);
    this.pass(mat, b);
    mat.uniforms.t.value = b.texture;
    mat.uniforms.dir.value.set(0, k / a.height);
    this.pass(mat, a);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, f: PostFrame): void {
    const r = this.renderer;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    // projInv is shared by every depth-reading pass.
    for (const m of [this.aoMat, this.aoBlur, this.grade]) m.uniforms.projInv.value.copy(camera.projectionMatrixInverse);
    if (this.useAo) {
      this.aoMat.uniforms.scale.value = camera.projectionMatrix.elements[5] * 0.5;
      this.aoMat.uniforms.aspect.value = camera.aspect;
      this.pass(this.aoMat, this.ao);
      this.blurPair(this.aoBlur, this.ao, this.aoB, 1);
    }
    const g = this.grade.uniforms;
    let shafts = 0;
    if (this.useGlow) {
      this.down.uniforms.t.value = this.scene.texture;
      this.down.uniforms.px.value.set(1 / this.scene.width, 1 / this.scene.height);
      this.pass(this.down, this.a);
      this.blurPair(this.blur, this.a, this.b, 1);
      this.blurPair(this.blur, this.a, this.b, 2.4);
      const facing = this.v.copy(this.sun).transformDirection(camera.matrixWorldInverse).z;
      if (facing < -0.15) {
        this.v.copy(camera.position).addScaledVector(this.sun, 1000).project(camera);
        this.shaftMat.uniforms.sunUv.value.set(this.v.x * 0.5 + 0.5, this.v.y * 0.5 + 0.5);
        this.shaftMat.uniforms.aspect.value = camera.aspect;
        shafts = 0.34 * Math.min(1, (-facing - 0.15) * 2.5);
        this.pass(this.shaftMat, this.shaft);
      }
    }
    g.t.value = this.scene.texture;
    g.aoAmt.value = this.useAo ? 1 : 0;
    g.glowAmt.value = this.useGlow ? 0.3 : 0;
    g.shaftAmt.value = shafts;
    g.exposure.value = f.exposure;
    g.speed.value = f.speed;
    g.time.value = f.time % 100;
    g.camWorld.value.copy(camera.matrixWorld);
    this.pass(this.grade, null);
  }
}
