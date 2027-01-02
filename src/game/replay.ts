/** A rolling recording of the ride: enough of each moment to draw it again. */
import { Quaternion, Vector3 } from 'three';
import type { BikeSim } from '../physics/bike';
import { JOINTS } from '../physics/pose';

export const REPLAY_RATE = 60;
const KEEP = 90 * REPLAY_RATE;

export interface Frame {
  pos: Vector3;
  q: Quaternion;
  crank: number;
  barAngle: number;
  s: number;
  shift: number;
  sprint: number;
  lean: number;
  rear: [number, number];
  front: [number, number];
  vel: Vector3;
  airborne: boolean;
  /** Where the rider is, once off the bike. */
  doll: Vector3[] | null;
}

export class Recorder {
  private frames: Frame[] = [];
  private due = 0;

  clear(): void {
    this.frames.length = 0;
    this.due = 0;
  }

  /** Seconds held. */
  get duration(): number {
    return Math.max(0, this.frames.length - 1) / REPLAY_RATE;
  }

  /** Call every frame with the time that has passed; `pos` and `q` are where the bike is drawn. */
  record(dt: number, sim: BikeSim, crank: number, pos: Vector3, q: Quaternion): void {
    this.due += dt * REPLAY_RATE;
    if (this.due < 1) return;
    const f: Frame = {
      pos: pos.clone(),
      q: q.clone(),
      crank,
      barAngle: sim.barAngle,
      s: sim.s,
      shift: sim.shift,
      sprint: sim.sprint,
      lean: sim.leanAngle,
      rear: [sim.rear.x, sim.rear.angle],
      front: [sim.front.x, sim.front.angle],
      vel: new Vector3(sim.vx, sim.vy, sim.vz),
      airborne: sim.airborne,
      doll: sim.crashed ? Array.from({ length: JOINTS }, (_, i) => sim.ragdoll.pos[i].clone()) : null,
    };
    // A long frame stands for several recorded ones, so playback keeps real time.
    for (; this.due >= 1; this.due--) this.frames.push(f);
    if (this.frames.length > KEEP) this.frames.splice(0, this.frames.length - KEEP);
  }

  /** Pose `ghost` as the bike was `t` seconds in, blending between the two frames either side. */
  apply(t: number, ghost: BikeSim, pos: Vector3, q: Quaternion, doll: Vector3[]): { crank: number; crashed: boolean } | null {
    const n = this.frames.length;
    if (!n) return null;
    const x = Math.max(0, Math.min(n - 1, t * REPLAY_RATE));
    const i = Math.floor(x);
    const a = this.frames[i];
    const b = this.frames[Math.min(n - 1, i + 1)];
    // Never blend across getting back on: that is a jump, not a movement.
    const u = !!a.doll === !!b.doll && a.pos.distanceTo(b.pos) < 2 ? x - i : 0;
    const mix = (p: number, r: number): number => p + (r - p) * u;
    pos.lerpVectors(a.pos, b.pos, u);
    q.slerpQuaternions(a.q, b.q, u);
    ghost.barAngle = mix(a.barAngle, b.barAngle);
    ghost.s = mix(a.s, b.s);
    ghost.shift = mix(a.shift, b.shift);
    ghost.sprint = mix(a.sprint, b.sprint);
    ghost.leanAngle = mix(a.lean, b.lean);
    ghost.rear.x = mix(a.rear[0], b.rear[0]);
    ghost.rear.angle = mix(a.rear[1], b.rear[1]);
    ghost.front.x = mix(a.front[0], b.front[0]);
    ghost.front.angle = mix(a.front[1], b.front[1]);
    ghost.vx = mix(a.vel.x, b.vel.x);
    ghost.vy = mix(a.vel.y, b.vel.y);
    ghost.vz = mix(a.vel.z, b.vel.z);
    ghost.speed = Math.hypot(ghost.vx, ghost.vy, ghost.vz);
    ghost.airborne = a.airborne;
    if (a.doll) a.doll.forEach((p, k) => doll[k].lerpVectors(p, b.doll?.[k] ?? p, u));
    return { crank: mix(a.crank, b.crank), crashed: !!a.doll };
  }
}
