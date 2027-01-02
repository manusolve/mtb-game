import * as THREE from 'three';
import type { BikeSim } from '../physics/bike';
import { J } from '../physics/pose';
import type { World } from '../world/world';

/**
 * Trackside crash camera. Cuts to a low spot beside the fall with a clear view, plays the
 * impact in slow motion, then follows the tumble and drifts round once everything stops.
 */
export class CrashCam {
  private t = 0;
  private still = 0;
  private pos = new THREE.Vector3();
  private look = new THREE.Vector3();
  private focus = new THREE.Vector3();
  private v = new THREE.Vector3();
  private l = { s: 0, t: 0, d: 0 };
  private o = { nx: 0, nz: 0, pen: 0 };
  /** Seconds since the crash, in real time. */
  get elapsed(): number {
    return this.t;
  }

  private rider(sim: BikeSim, out: THREE.Vector3): THREE.Vector3 {
    const p = sim.ragdoll.pos;
    return out.copy(p[J.hip]).add(p[J.chest]).multiplyScalar(0.5);
  }

  /** How good a view from (x, z) is: clear of trunks, not buried, not looking up a bank. */
  private rate(world: World, x: number, z: number, to: THREE.Vector3): number {
    const y = world.heightAt(x, z) + 0.75;
    let bad = Math.abs(y - to.y) * 0.5;
    // Race tape hangs about a metre off the tread; don't set up right behind it.
    const trail = world.nearest(x, z, this.l);
    if (trail >= 0 && Math.abs(this.l.d - world.tracks[trail].widthAt(this.l.s) - 1.3) < 1) bad += 1.5;
    const n = 14;
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const px = x + (to.x - x) * u;
      const pz = z + (to.z - z) * u;
      if (world.obstacleAt(px, pz, i < 3 ? 0.7 : 0.25, this.o)) bad += 4;
      if (u < 0.85 && y + (to.y - y) * u < world.heightAt(px, pz) + 0.25) bad += 1.5;
    }
    return bad;
  }

  start(sim: BikeSim, world: World): void {
    this.t = 0;
    this.still = 0;
    this.rider(sim, this.focus);
    const vel = sim.ragdoll.vel[J.chest];
    const sp = Math.hypot(vel.x, vel.z);
    const f = sim.forward;
    const heading = sp > 1 ? Math.atan2(vel.x, vel.z) : Math.atan2(f.x, f.z);
    // Aim for where the rider will be about when the slow motion ends.
    const lead = this.v.set(this.focus.x + Math.sin(heading) * sp * 0.35, this.focus.y, this.focus.z + Math.cos(heading) * sp * 0.35);
    let best = Infinity;
    for (let i = 0; i < 20; i++) {
      const off = ((Math.floor(i / 2) + 1) * 0.28 + 0.1) * (i % 2 ? 1 : -1);
      for (const d of [4.2, 5.4]) {
        const x = lead.x + Math.sin(heading + off) * d;
        const z = lead.z + Math.cos(heading + off) * d;
        // Prefer a view from ahead and to the side.
        const s = this.rate(world, x, z, this.focus) + Math.abs(Math.abs(off) - 0.95) * 0.8;
        if (s < best) {
          best = s;
          this.pos.set(x, world.heightAt(x, z) + 0.75, z);
        }
      }
    }
    this.look.copy(this.focus);
  }

  /** Playback speed: slow through the impact, back to real time as the tumble develops. */
  get timeScale(): number {
    const u = Math.min(1, Math.max(0, (this.t - 1.1) / 0.9));
    return 0.26 + 0.74 * u * u * (3 - 2 * u);
  }

  /** Returns true once the rider has come to rest and the shot has had its moment. */
  update(dt: number, sim: BikeSim, world: World, cam: THREE.PerspectiveCamera, shake: number): boolean {
    this.t += dt;
    this.rider(sim, this.focus);
    this.look.lerp(this.focus, 1 - Math.exp(-dt * 9));
    const d = this.v.subVectors(this.pos, this.look);
    const flat = Math.hypot(d.x, d.z) || 1;
    // Hold position while they come past, then keep them in frame.
    const settle = Math.min(1, Math.max(0, this.t - 1.8));
    const want = Math.min(Math.max(flat, 2.6), 6 - 2.4 * settle);
    const ang = Math.atan2(d.x, d.z) + dt * (this.still > 0 ? 0.22 : 0.05);
    const k = 1 - Math.exp(-dt * 3);
    const r = flat + (want - flat) * k;
    let x = this.look.x + Math.sin(ang) * r;
    let z = this.look.z + Math.cos(ang) * r;
    if (world.obstacleAt(x, z, 0.5, this.o)) {
      x += this.o.nx * this.o.pen;
      z += this.o.nz * this.o.pen;
    }
    // Rise until the ground, rocks and grass between here and the rider are out of the way.
    let need = this.look.y + 0.55 + 0.7 * settle;
    for (let i = 1; i < 9; i++) {
      const u = i / 10;
      const block = world.heightAt(x + (this.look.x - x) * u, z + (this.look.z - z) * u) + 0.42 * (1 - u) + 0.08;
      need = Math.max(need, this.look.y + (block - this.look.y) / (1 - u));
    }
    need = Math.min(need, this.look.y + 3.2);
    const y = Math.max(world.heightAt(x, z) + 0.6, this.pos.y + (need - this.pos.y) * k);
    this.pos.set(x, y, z);
    cam.position.copy(this.pos);
    cam.position.y += (Math.random() - 0.5) * shake * 0.05;
    cam.up.set(0, 1, 0);
    cam.lookAt(this.look);
    // A long lens at distance, wider up close.
    const fov = THREE.MathUtils.clamp((2 * Math.atan(1.55 / Math.max(2, r)) * 180) / Math.PI, 26, 58);
    cam.fov = this.t <= dt * 1.5 ? fov : cam.fov + (fov - cam.fov) * Math.min(1, dt * 4);
    cam.updateProjectionMatrix();
    this.still = sim.ragdoll.speed < 0.45 && this.t > 1.5 ? this.still + dt : 0;
    return this.still > 1.1 || this.t > 7;
  }

  get target(): THREE.Vector3 {
    return this.look;
  }
}
