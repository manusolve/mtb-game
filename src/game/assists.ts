import { pursuitSteer } from '../ai/autopilot';
import type { BikeSim, Controls, Terrain } from '../physics/bike';
import type { Track } from '../world/track';

/** Share of the way from the player's steering to the ideal line that steering help takes. */
const STEER_HELP = 0.3;

/**
 * Pumping help: works the legs with the shape of the ground when the player isn't, pushing up faces
 * and absorbing down them in time with rollers. Kept below the strength that would fire a bunny hop.
 */
export function pumpHelp(sim: BikeSim, terrain: Terrain, c: Controls): void {
  if (Math.abs(c.pump) > 0.1 || sim.airborne || sim.speed < 2) return;
  const f = sim.forward;
  const l = Math.hypot(f.x, f.z) || 1;
  const hx = f.x / l;
  const hz = f.z / l;
  const slope = (d: number): number => (terrain.heightAt(sim.px + hx * d, sim.pz + hz * d) - terrain.heightAt(sim.px - hx * d, sim.pz - hz * d)) / (2 * d);
  // Slope against the general fall of the hill, so a steady descent asks for nothing.
  c.pump = Math.max(-0.45, Math.min(0.45, (slope(0.5) - slope(4.5)) * 3));
}

const loc = { s: 0, t: 0, d: 0 };

/** Minor steering help: nudges towards the trail, leaving the player in charge. */
export function steerHelp(sim: BikeSim, track: Track, c: Controls): void {
  if (sim.airborne || sim.speed < 3) return;
  if (!track.locate(sim.px, sim.pz, loc) || loc.d > 5) return;
  c.steer += (pursuitSteer(sim, track, loc.s) - c.steer) * STEER_HELP;
}
