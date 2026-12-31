import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** HDR pipeline: multisampled scene, soft bloom, speed blur at the frame edges, filmic grade. */
export class Post {
  private scene: THREE.WebGLRenderTarget;
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private down: THREE.ShaderMaterial;
  private blur: THREE.ShaderMaterial;
  private grade: THREE.ShaderMaterial;
  private quad = new FullScreenQuad();
  bloom = true;

  constructor(private renderer: THREE.WebGLRenderer) {
    const opt = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    this.scene = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.a = new THREE.WebGLRenderTarget(4, 4, opt);
    this.b = new THREE.WebGLRenderTarget(4, 4, opt);
    const base = { vertexShader: VERT, depthTest: false, depthWrite: false };
    this.down = new THREE.ShaderMaterial({
      ...base,
      uniforms: { t: { value: null }, px: { value: new THREE.Vector2() } },
      fragmentShader: `varying vec2 vUv; uniform sampler2D t; uniform vec2 px;
        void main(){ vec3 c = vec3(0.0);
          for (int x = -1; x <= 1; x += 2) for (int y = -1; y <= 1; y += 2) c += min(texture2D(t, vUv + vec2(x, y) * px * 1.5).rgb, 8.0);
          c *= 0.25; float l = max(c.r, max(c.g, c.b));
          gl_FragColor = vec4(c * smoothstep(0.8, 2.0, l), 1.0); }`,
    });
    this.blur = new THREE.ShaderMaterial({
      ...base,
      uniforms: { t: { value: null }, dir: { value: new THREE.Vector2() } },
      fragmentShader: `varying vec2 vUv; uniform sampler2D t; uniform vec2 dir;
        void main(){ vec3 c = vec3(0.0); float w = 0.0;
          for (int i = -7; i <= 7; i++){ float k = exp(-float(i * i) / 22.0); c += texture2D(t, vUv + dir * float(i)).rgb * k; w += k; }
          gl_FragColor = vec4(c / w, 1.0); }`,
    });
    this.grade = new THREE.ShaderMaterial({
      ...base,
      uniforms: { t: { value: null }, glow: { value: null }, glowAmt: { value: 0.35 }, exposure: { value: 1 }, speed: { value: 0 }, time: { value: 0 } },
      fragmentShader: `varying vec2 vUv; uniform sampler2D t, glow; uniform float glowAmt, exposure, speed, time;
        float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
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
          float amt = speed * smoothstep(0.24, 0.8, r) * 0.055;
          if (amt > 0.0005) {
            float j = h(gl_FragCoord.xy + time);
            for (int i = 1; i <= 7; i++) c += texture2D(t, vUv - q * amt * (float(i) - j)).rgb;
            c /= 8.0;
          }
          c += texture2D(glow, vUv).rgb * glowAmt;
          c = aces(c * exposure);
          float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
          // Cool the shadows, warm the highlights, pull saturation back a touch.
          c = mix(vec3(l), c, 0.94);
          c *= mix(vec3(0.97, 1.0, 1.04), vec3(1.02, 1.0, 0.975), smoothstep(0.1, 0.7, l));
          c *= 1.0 - 0.32 * smoothstep(0.35, 0.95, r);
          gl_FragColor = vec4(c, 1.0);
          #include <colorspace_fragment>
          gl_FragColor.rgb += (h(gl_FragCoord.xy + fract(time) * 61.0) - 0.5) * 0.022;
        }`,
    });
  }

  resize(w: number, h: number): void {
    this.scene.setSize(w, h);
    this.a.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2));
    this.b.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2));
  }

  private pass(mat: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void {
    this.quad.material = mat;
    this.renderer.setRenderTarget(target);
    this.quad.render(this.renderer);
  }

  render(scene: THREE.Scene, camera: THREE.Camera, exposure: number, speed: number, time: number): void {
    const r = this.renderer;
    r.setRenderTarget(this.scene);
    r.render(scene, camera);
    const g = this.grade.uniforms;
    if (this.bloom) {
      this.down.uniforms.t.value = this.scene.texture;
      this.down.uniforms.px.value.set(1 / this.scene.width, 1 / this.scene.height);
      this.pass(this.down, this.a);
      for (let i = 0; i < 2; i++) {
        const k = 1 + i * 1.4;
        this.blur.uniforms.t.value = this.a.texture;
        this.blur.uniforms.dir.value.set(k / this.a.width, 0);
        this.pass(this.blur, this.b);
        this.blur.uniforms.t.value = this.b.texture;
        this.blur.uniforms.dir.value.set(0, k / this.a.height);
        this.pass(this.blur, this.a);
      }
    }
    g.t.value = this.scene.texture;
    g.glow.value = this.a.texture;
    g.glowAmt.value = this.bloom ? 0.35 : 0;
    g.exposure.value = exposure;
    g.speed.value = speed;
    g.time.value = time % 100;
    this.pass(this.grade, null);
  }
}
