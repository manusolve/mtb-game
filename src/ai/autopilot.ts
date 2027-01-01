import { type BikeSim, type Controls, G, neutralControls } from '../physics/bike';
import { SURFACES, type Track } from '../world/track';

const target = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };

/** Pure pursuit: the steering input that heads for a point on the centreline ahead of `s`. */
export function pursuitSteer(sim: BikeSim, track: Track, s: number): number {
  const f = sim.forward;
  const hl = Math.hypot(f.x, f.z) || 1;
  const v = Math.max(sim.speed, 1);
  track.pointAt(s + 3.5 + 0.55 * v, target);
  const dx = target.x - sim.px;
  const dz = target.z - sim.pz;
  const dist = Math.hypot(dx, dz) || 1;
  // sin of the angle from heading to target; positive when the target is to the left.
  const sinErr = (dx * (f.z / hl) - dz * (f.x / hl)) / dist;
  const kappa = (2 * sinErr) / dist;
  return Math.max(-1, Math.min(1, -kappa / sim.maxCurvature(kappa, v * v)));
}

/**
 * A simple rider: pure-pursuit steering along the centreline and a speed profile limited by
 * corner radius with look-ahead braking. Used to prove both levels are rideable and for demos.
 */
export class Autopilot {
  private profile: Float64Array;
  private loc = { s: 0, t: 0, d: 0 };
  readonly controls: Controls = neutralControls();
  /** Last known distance along the trail. */
  s = 0;

  constructor(
    private track: Track,
    maxSpeed: number,
    latAccel = 6.5,
    brakeDecel = 3.5,
  ) {
    const n = Math.ceil(track.sMax) + 2;
    this.profile = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.abs(track.curvatureAt(i));
      const kSigned = track.curvatureAt(i);
      // Grip left for cornering once the surface, camber and berm are accounted for.
      const grip = G * (SURFACES[track.surfaceKindAtS(i)].mu * 0.72 - Math.sign(kSigned) * track.camberAt(i) + 0.35 * Math.abs(track.bankAt(i)));
      const rough = track.roughAt(i) > 0.06 ? 0.58 : track.roughAt(i) > 0.02 ? 0.68 : track.widthAt(i) < 0.62 ? 0.62 : track.widthAt(i) < 1 ? 0.85 : 1;
      this.profile[i] = Math.min(maxSpeed * rough, Math.sqrt(Math.min(latAccel, Math.max(1.5, grip)) / Math.max(k, 1e-4)) * (0.35 + 0.65 * rough));
    }
    for (let i = n - 2; i >= 0; i--) {
      this.profile[i] = Math.min(this.profile[i], Math.sqrt(this.profile[i + 1] ** 2 + 2 * Math.max(0.9, brakeDecel - 7 * Math.max(0, track.elevAt(i - 4) - track.elevAt(i + 4)) / 8)));
    }
  }

  update(sim: BikeSim): Controls {
    const c = this.controls;
    const track = this.track;
    if (track.locate(sim.px, sim.pz, this.loc)) this.s = this.loc.s;
    c.steer = pursuitSteer(sim, track, this.s);

    const target = this.profile[Math.max(0, Math.min(this.profile.length - 1, Math.round(this.s)))];
    const err = sim.speed - target;
    c.pedal = err < -0.4 ? 1 : 0;
    const brake = sim.airborne ? 0 : Math.max(0, Math.min(1, err * 0.4));
    c.brakeFront = brake * 0.8;
    c.brakeRear = brake * 0.6;
    c.pump = 0;
    c.flick = 0;
    c.lean = 0;
    return c;
  }
}
