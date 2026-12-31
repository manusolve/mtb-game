import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { PartId } from '../bike/catalog';
import type { BikeModel } from './bikeModel';

export type GarageView = 'bike' | 'suspension' | 'parts' | 'paint';

/** The workshop: a lit floor and wall with the bike on it, an orbit camera, and a suspension demo. */
export class Garage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(32, 1, 0.05, 60);
  view: GarageView = 'bike';
  /** Share of the screen's width covered by the panel, so the bike sits in what's left. */
  inset = 0.36;
  private yaw = 1.2;
  private pitch = 0.1;
  private dist = 3.3;
  private vyaw = 0;
  private idle = 0;
  private time = 0;
  private bounce = 0;
  private focus = new THREE.Vector3(0, 0.36, 0.18);
  private want = new THREE.Vector3();
  private ray = new THREE.Raycaster();

  constructor(
    renderer: THREE.WebGLRenderer,
    private model: BikeModel,
  ) {
    const pm = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environmentIntensity = 0.55;
    pm.dispose();
    this.scene.background = new THREE.Color(0x1a1b1a);

    const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 64), new THREE.MeshStandardMaterial({ color: 0x232321, roughness: 0.9 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);
    // Curved backdrop, open towards nothing: the camera always stays inside it.
    const wall = new THREE.Mesh(
      new THREE.CylinderGeometry(8.6, 8.6, 6, 64, 1, true),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        vertexShader: 'varying vec3 p; void main(){ p = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: 'varying vec3 p; void main(){ float h = smoothstep(-3.0, 1.6, p.y); vec3 c = mix(vec3(0.075, 0.073, 0.068), vec3(0.018, 0.018, 0.0175), h); gl_FragColor = vec4(c, 1.0); }',
      }),
    );
    wall.position.y = 3;
    this.scene.add(wall);

    const key = new THREE.SpotLight(0xfff1df, 95, 14, 0.5, 0.7, 2);
    key.position.set(2.6, 4.2, 2.4);
    key.target.position.set(0, 0.3, 0.1);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.01;
    key.shadow.radius = 5;
    const rim = new THREE.SpotLight(0xcfe0f2, 34, 14, 0.6, 0.8, 2);
    rim.position.set(-3.2, 3, -2.6);
    rim.target.position.set(0, 0.4, 0);
    this.scene.add(key, key.target, rim, rim.target);
  }

  /** Bring the bike into the workshop (it is borrowed from the riding scene). */
  enter(): void {
    this.scene.add(this.model.group);
    this.yaw = 1.25;
    this.pitch = 0.1;
    this.idle = 0;
  }

  drag(dx: number, dy: number): void {
    this.vyaw = -dx * 0.006;
    this.yaw += this.vyaw;
    this.pitch = Math.max(-0.02, Math.min(1.1, this.pitch + dy * 0.004));
    this.idle = -4;
  }

  spin(x: number, y: number, dt: number): void {
    if (!x && !y) return;
    this.yaw -= x * 2.4 * dt;
    this.pitch = Math.max(-0.02, Math.min(1.1, this.pitch + y * 1.3 * dt));
    this.idle = -4;
  }

  zoom(d: number): void {
    this.dist = Math.max(1.3, Math.min(4.6, this.dist * Math.exp(d * 0.001)));
  }

  /** Push down on the bike, as anyone does in a shop. */
  push(): void {
    this.bounce = 1;
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    // Shift the picture sideways so the bike is centred in the space beside the panel.
    const w = 1000 * aspect;
    this.camera.setViewOffset(w, 1000, (-this.inset * w) / 2, 0, w, 1000);
    this.camera.updateProjectionMatrix();
  }

  update(dt: number): void {
    this.time += dt;
    this.idle += dt;
    this.vyaw *= Math.exp(-dt * 5);
    this.yaw += this.vyaw * dt * 20;
    if (this.idle > 0) this.yaw += dt * 0.1;

    // Someone leans on the bike: slow deep strokes while looking at suspension, one bob on a push.
    const { rear, front, bb } = this.model.spec;
    this.bounce *= Math.exp(-dt * 2.6);
    const wave = this.view === 'suspension' ? 0.5 - 0.5 * Math.cos(this.time * 1.9) : 0;
    const pop = this.bounce > 0.01 ? this.bounce * Math.sin((1 - this.bounce) * 9) * 0.6 : 0;
    const k = Math.max(0, Math.min(1, wave * 0.86 + pop));
    const rx = rear.sag * 0.35 + (rear.travel * 0.94 - rear.sag * 0.35) * k;
    const fx = front.sag * 0.35 + (front.travel * 0.94 - front.sag * 0.35) * k;
    this.model.pose({ rearX: rx, frontX: fx, rearAngle: 0, frontAngle: 0.4, steer: this.view === 'suspension' ? 0 : -0.16, crank: 1.15 });
    // Both tyres stay on the floor: drop and tip the frame to suit.
    const g = this.model.group;
    const dr = rx - rear.sag;
    const df = (fx - front.sag) * this.model.spec.forkAxis.y;
    const { rearAxle, frontAxle } = this.model.spec;
    const tip = Math.atan2(dr - df, frontAxle.z - rearAxle.z);
    g.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -tip);
    const mid = -rearAxle.z / (frontAxle.z - rearAxle.z);
    g.position.set(0, bb - (dr * (1 - mid) + df * mid), -0.18);

    const want = this.want;
    let dist = this.dist;
    if (this.view === 'suspension') {
      want.set(0, 0.42, 0.02);
      dist *= 0.97;
    } else want.set(0, 0.42, 0.02);
    this.focus.lerp(want, 1 - Math.exp(-dt * 5));
    const c = this.camera;
    const cp = Math.cos(this.pitch);
    c.position.set(this.focus.x + Math.sin(this.yaw) * cp * dist, Math.max(0.08, this.focus.y + Math.sin(this.pitch) * dist), this.focus.z + Math.cos(this.yaw) * cp * dist);
    c.lookAt(this.focus);
  }

  /** Paint part under a screen point (NDC). */
  pick(x: number, y: number): PartId | null {
    this.ray.setFromCamera(new THREE.Vector2(x, y), this.camera);
    return this.model.pick(this.ray);
  }
}
