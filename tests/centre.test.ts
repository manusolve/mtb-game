import { describe, expect, it } from 'vitest';
import { Autopilot } from '../src/ai/autopilot';
import { BikeSim } from '../src/physics/bike';
import { CENTRE } from '../src/world/levels';
import { World } from '../src/world/world';

const DT = 1 / 240;
const world = new World(CENTRE);
const trails = world.centre!.trails;

describe('trail centre', () => {
  it('has one continuous ground with no cliffs along any trail or the road', () => {
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    for (const [i, track] of world.tracks.entries()) {
      let worst = 0;
      // The trails' own drops are steep; what must not happen is a step made by a neighbour.
      for (let s = 0; s < track.length; s += 0.5) {
        track.pointAt(s, p);
        worst = Math.max(worst, Math.abs(world.heightAt(p.x, p.z) - track.heightAt(p.x, p.z)));
      }
      expect(worst, trails[i]?.name ?? 'road').toBeLessThan(0.6);
    }
  });

  it.each(trails.map((t, i) => [t.name, i] as const))('%s can be ridden from top to bottom', (_name, i) => {
    const track = world.tracks[i];
    const sim = new BikeSim(world);
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    track.pointAt(0, p);
    sim.reset(p.x, p.z, p.tx, p.tz, 0);
    const pilot = new Autopilot(track, 9);
    for (let t = 0; t < 240 && pilot.s < track.length - 2 && !sim.crashed; t += DT) sim.step(DT, pilot.update(sim));
    expect(`${sim.crashReason} at ${pilot.s.toFixed(0)}`).toMatch(/^null/);
    expect(pilot.s).toBeGreaterThanOrEqual(track.length - 2);
  });

  it('keeps trees off the trails', () => {
    const loc = { s: 0, t: 0, d: 0 };
    const inTheWay = world.trees.filter((t) => {
      const i = world.nearest(t.x, t.z, loc);
      return i >= 0 && loc.d < world.tracks[i].widthAt(loc.s) + 0.5;
    });
    expect(inTheWay).toHaveLength(0);
  });
});
