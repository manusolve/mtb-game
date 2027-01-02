import { Vector3 } from 'three';
import type { Obstacle, Terrain } from './bike';
import { J, JOINTS } from './pose';

const RADIUS = [0.14, 0.13, 0.13, 0.08, 0.08, 0.055, 0.055, 0.05, 0.05, 0.09, 0.09, 0.07, 0.07, 0.06, 0.06];
/** Inverse masses: heavy trunk, light limbs. */
const INV = [1 / 6, 1 / 20, 1 / 16, 1 / 5, 1 / 5, 1 / 2.6, 1 / 2.6, 1 / 1.4, 1 / 1.4, 1 / 7, 1 / 7, 1 / 5, 1 / 5, 1 / 2.5, 1 / 2.5];

/** Rigid links: bones, and the bracing that keeps shoulders and pelvis solid. */
const LINKS: [number, number][] = [
  [J.head, J.chest], [J.chest, J.hip],
  [J.chest, J.shL], [J.chest, J.shR], [J.shL, J.shR],
  [J.hip, J.thL], [J.hip, J.thR], [J.thL, J.thR],
  [J.shL, J.thL], [J.shR, J.thR], [J.shL, J.thR], [J.shR, J.thL],
  [J.shL, J.elL], [J.elL, J.haL], [J.shR, J.elR], [J.elR, J.haR],
  [J.thL, J.knL], [J.knL, J.foL], [J.thR, J.knR], [J.knR, J.foR],
];

/** Joint limits as distance ranges between non-adjacent joints. */
const LIMITS: [number, number, number, number][] = [
  [J.head, J.hip, 0.5, 0.76],
  [J.head, J.shL, 0.21, 0.36], [J.head, J.shR, 0.21, 0.36],
  [J.shL, J.haL, 0.2, 0.585], [J.shR, J.haR, 0.2, 0.585],
  [J.thL, J.foL, 0.3, 0.885], [J.thR, J.foR, 0.3, 0.885],
  [J.chest, J.knL, 0.32, 1.02], [J.chest, J.knR, 0.32, 1.02],
  [J.knL, J.knR, 0.13, 0.95], [J.foL, J.foR, 0.12, 1.35],
  [J.elL, J.hip, 0.18, 0.95], [J.elR, J.hip, 0.18, 0.95],
];

/** Pose memory: a braced rider resists folding, then goes loose. */
const BRACE: [number, number][] = [
  [J.haL, J.haR], [J.elL, J.elR], [J.haL, J.chest], [J.haR, J.chest], [J.knL, J.knR], [J.foL, J.hip], [J.foR, J.hip], [J.knL, J.chest], [J.knR, J.chest],
];

/** Position-based ragdoll: fifteen point masses, bones, joint limits, ground and tree contact. */
export class Ragdoll {
  readonly pos = Array.from({ length: JOINTS }, () => new Vector3());
  readonly prev = Array.from({ length: JOINTS }, () => new Vector3());
  readonly vel = Array.from({ length: JOINTS }, () => new Vector3());
  private rest = new Float64Array(LINKS.length);
  private brace = new Float64Array(BRACE.length);
  private touch = new Uint8Array(JOINTS);
  private n = { x: 0, y: 1, z: 0 };
  private o: Obstacle = { nx: 0, nz: 0, pen: 0 };
  private d = new Vector3();
  time = 0;
  /** Hardest hit since the last read (m/s), for sound and rumble. */
  hit = 0;

  /** `pos` and `vel` must already hold the pose in world space. */
  start(): void {
    this.time = 0;
    this.hit = 0;
    LINKS.forEach(([a, b], i) => (this.rest[i] = this.pos[a].distanceTo(this.pos[b])));
    BRACE.forEach(([a, b], i) => (this.brace[i] = this.pos[a].distanceTo(this.pos[b])));
    this.pos.forEach((p, i) => this.prev[i].copy(p));
  }

  private pull(a: number, b: number, target: number, k: number): void {
    const d = this.d.subVectors(this.pos[b], this.pos[a]);
    const l = d.length() || 1e-6;
    const c = (k * (l - target)) / l / (INV[a] + INV[b]);
    this.pos[a].addScaledVector(d, c * INV[a]);
    this.pos[b].addScaledVector(d, -c * INV[b]);
  }

  step(dt: number, t: Terrain): void {
    this.time += dt;
    const { pos, prev, vel, n, o } = this;
    for (let i = 0; i < JOINTS; i++) {
      prev[i].copy(pos[i]);
      vel[i].y -= 9.81 * dt;
      vel[i].multiplyScalar(1 - 0.04 * dt);
      pos[i].addScaledVector(vel[i], dt);
      this.touch[i] = 0;
    }
    const stiff = 0.03 + 0.22 * Math.exp(-this.time * 3);
    for (let it = 0; it < 5; it++) {
      for (let i = 0; i < LINKS.length; i++) this.pull(LINKS[i][0], LINKS[i][1], this.rest[i], 1);
      for (const [a, b, lo, hi] of LIMITS) {
        const l = pos[a].distanceTo(pos[b]);
        if (l < lo) this.pull(a, b, lo, 0.7);
        else if (l > hi) this.pull(a, b, hi, 0.7);
      }
      if (it === 0) for (let i = 0; i < BRACE.length; i++) this.pull(BRACE[i][0], BRACE[i][1], this.brace[i], stiff);
      for (let i = 0; i < JOINTS; i++) {
        const p = pos[i];
        const gap = p.y - t.heightAt(p.x, p.z);
        if (gap < RADIUS[i] * 1.5) {
          t.normalAt(p.x, p.z, n);
          const pen = RADIUS[i] - gap * n.y;
          if (pen > 0) {
            p.x += n.x * pen;
            p.y += n.y * pen;
            p.z += n.z * pen;
            this.touch[i] = 1;
          }
        }
        if (it === 0 && t.obstacleAt?.(p.x, p.z, RADIUS[i], o, p.y - RADIUS[i]) && o.kind !== 'soft') {
          p.x += o.nx * o.pen;
          p.z += o.nz * o.pen;
          const vn = vel[i].x * o.nx + vel[i].z * o.nz;
          if (-vn > this.hit) this.hit = -vn;
        }
      }
    }
    for (let i = 0; i < JOINTS; i++) {
      const before = vel[i].length();
      const down = -vel[i].y;
      vel[i].subVectors(pos[i], prev[i]).divideScalar(dt);
      // A correction may stop a joint dead but never fling it.
      const sp = vel[i].length();
      const cap = Math.max(before, 1.5) * 1.35;
      if (sp > cap) vel[i].multiplyScalar(cap / sp);
      if (!this.touch[i]) continue;
      t.normalAt(pos[i].x, pos[i].z, n);
      const v = vel[i];
      const vn = v.x * n.x + v.y * n.y + v.z * n.z;
      if (down > 1.5 && down > this.hit) this.hit = down;
      const tx = v.x - n.x * vn;
      const ty = v.y - n.y * vn;
      const tz = v.z - n.z * vn;
      const tl = Math.hypot(tx, ty, tz);
      // Coulomb friction from resting load plus the impulse of this contact.
      const drop = 0.62 * (9.81 * dt * 2.2 + Math.max(0, before - sp) * 0.25);
      const k = tl > drop ? 1 - drop / tl : 0;
      const keep = Math.min(vn, 0.4);
      v.set(tx * k + n.x * keep, ty * k + n.y * keep, tz * k + n.z * keep);
    }
  }

  get speed(): number {
    return this.vel[J.hip].length() * 0.5 + this.vel[J.chest].length() * 0.5;
  }
}
