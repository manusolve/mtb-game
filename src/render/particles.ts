import * as THREE from 'three';

const MAX = 900;

/** Pooled dust / roost particles rendered as soft points. */
export class Dust {
  readonly points: THREE.Points;
  private pos = new Float32Array(MAX * 3);
  private vel = new Float32Array(MAX * 3);
  private col = new Float32Array(MAX * 3);
  /** x: size, y: opacity */
  private aux = new Float32Array(MAX * 2);
  private life = new Float32Array(MAX);
  private maxLife = new Float32Array(MAX);
  private size = new Float32Array(MAX);
  private next = 0;
  private geo = new THREE.BufferGeometry();

  constructor() {
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    this.geo.setAttribute('aux', new THREE.BufferAttribute(this.aux, 2));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { scale: { value: 600 } },
      vertexShader: `
        attribute vec2 aux; attribute vec3 color; uniform float scale; varying vec3 vColor; varying float vAlpha; varying float vSeed; varying float vFade;
        void main(){
          vSeed = float(gl_VertexID) * 1.37;
          vColor = color; vAlpha = aux.y;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vFade = smoothstep(0.8, 2.6, -mv.z);
          gl_PointSize = aux.x * scale / max(0.1, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vColor; varying float vAlpha; varying float vSeed; varying float vFade;
        float n(vec2 p){ return 0.5 + 0.25 * sin(p.x * 5.1 + vSeed) * sin(p.y * 6.3 - vSeed * 1.7) + 0.25 * sin(p.x * 11.0 - p.y * 9.0 + vSeed * 3.0); }
        void main(){
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.25, d) * vAlpha * vFade * (0.35 + 0.9 * n(gl_PointCoord));
          if (a < 0.01) discard;
          gl_FragColor = vec4(vColor, a);
        }`,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  setViewportHeight(h: number): void {
    (this.points.material as THREE.ShaderMaterial).uniforms.scale.value = h * 0.9;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, color: THREE.Color, size: number, life: number): void {
    const i = this.next;
    this.next = (this.next + 1) % MAX;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set([color.r, color.g, color.b], i * 3);
    this.life[i] = life;
    this.maxLife[i] = life;
    this.size[i] = size;
  }

  clear(): void {
    this.life.fill(0);
  }

  update(dt: number): void {
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) {
        this.aux[i * 2 + 1] = 0;
        continue;
      }
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / this.maxLife[i]);
      const j = i * 3;
      this.vel[j + 1] -= 2.2 * dt;
      const drag = Math.exp(-2.4 * dt);
      this.vel[j] *= drag;
      this.vel[j + 1] *= drag;
      this.vel[j + 2] *= drag;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      this.aux[i * 2] = this.size[i] * (1 + 2.2 * (1 - k));
      this.aux[i * 2 + 1] = 0.3 * k * k;
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.attributes.color.needsUpdate = true;
    this.geo.attributes.aux.needsUpdate = true;
  }
}
