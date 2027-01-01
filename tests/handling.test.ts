import { describe, expect, it } from 'vitest';
import { pumpHelp, steerHelp } from '../src/game/assists';
import { BikeSim, neutralControls } from '../src/physics/bike';
import { feet, speedIn } from '../src/ui/settings';
import { LEVELS } from '../src/world/levels';
import { SURFACES } from '../src/world/track';
import { World } from '../src/world/world';

const DT = 1 / 240;

function ground(h: (z: number) => number) {
  return {
    heightAt: (_x: number, z: number) => h(z),
    normalAt: (_x: number, z: number, o: { x: number; y: number; z: number }) => {
      const d = (h(z + 0.05) - h(z - 0.05)) / 0.1;
      const l = Math.hypot(d, 1);
      o.x = 0;
      o.y = 1 / l;
      o.z = -d / l;
    },
    surfaceAt: () => SURFACES.hardpack,
  };
}

describe('turning in', () => {
  it.each([7, 10, 14])('at %i m/s the back tyre is not swung outwards, and the bars visibly turn', (v) => {
    const sim = new BikeSim(ground(() => 0));
    sim.reset(0, 0, 0, 1, v);
    const p = { x: 0, y: 0, z: 0 };
    let out = 0;
    for (let t = 0; t < 0.5; t += DT) {
      sim.step(DT, { ...neutralControls(), steer: 1 });
      sim.toWorld(0, sim.spec.rearAxle.y - sim.spec.wheelRear, sim.spec.rearAxle.z, p);
      // Turning right is towards -x, so outwards is +x.
      out = Math.max(out, p.x);
    }
    expect(out).toBeLessThan(0.12);
    expect(sim.barAngle).toBeLessThan(-0.2);
  });
});

describe('cornering', () => {
  it.each([
    [7, 3.5],
    [10, 9],
    [14, 11],
  ])('at %i m/s full stick carves a turn tighter than %f m radius without sliding out', (v, radius) => {
    const sim = new BikeSim(ground(() => 0));
    sim.reset(0, 0, 0, 1, v);
    let heading = 0;
    let turned = 0;
    let speed = 0;
    let n = 0;
    for (let t = 0; t < 4; t += DT) {
      sim.step(DT, { ...neutralControls(), steer: 1, pedal: sim.speed < v ? 1 : 0 });
      const h = Math.atan2(sim.vx, sim.vz);
      const d = Math.atan2(Math.sin(h - heading), Math.cos(h - heading));
      heading = h;
      if (t < 2) continue;
      turned -= d;
      speed += sim.speed;
      n++;
      expect(Math.abs(sim.whipAngle)).toBeLessThan(0.2);
    }
    expect(sim.crashed).toBe(false);
    expect(speed / n / (turned / 2)).toBeGreaterThan(0);
    expect(speed / n / (turned / 2)).toBeLessThan(radius);
  });
});

describe('riding help', () => {
  it('pumping help carries more speed through rollers than coasting', () => {
    const terrain = ground((z) => (z > 20 ? 0.25 * (1 - Math.cos((2 * Math.PI * (z - 20)) / 9)) : 0));
    const run = (help: boolean): number => {
      const sim = new BikeSim(terrain);
      sim.reset(0, 0, 0, 1, 8);
      for (let t = 0; t < 10; t += DT) {
        const c = neutralControls();
        if (help) pumpHelp(sim, terrain, c);
        sim.step(DT, c);
      }
      expect(sim.crashed).toBe(false);
      return sim.pz;
    };
    expect(run(true)).toBeGreaterThan(run(false) + 1);
  });

  it('steering help keeps a hands-off rider closer to the trail', () => {
    const world = new World(LEVELS.find((l) => l.id === 'bluebell')!);
    const run = (help: boolean): number => {
      const sim = new BikeSim(world);
      const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
      // Into the first berm.
      world.track.pointAt(82, p);
      sim.reset(p.x, p.z, p.tx, p.tz, 7);
      const loc = { s: 0, t: 0, d: 0 };
      for (let t = 0; t < 1.5; t += DT) {
        const c = neutralControls();
        if (help) steerHelp(sim, world.track, c);
        sim.step(DT, c);
      }
      return world.track.locate(sim.px, sim.pz, loc) ? loc.d : 99;
    };
    expect(run(true)).toBeLessThan(run(false) - 0.3);
  });
});

describe('units', () => {
  it('shows speed in the chosen unit and jumps in feet', () => {
    expect(speedIn('kmh', 10)).toBe(36);
    expect(speedIn('mph', 10)).toBe(22);
    expect(feet(3)).toBe('9.8 ft');
  });
});
