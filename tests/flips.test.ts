import { describe, expect, it } from 'vitest';
import { TrailRun } from '../src/game/trailRun';
import { BikeSim, type Controls, neutralControls, type SimEvent } from '../src/physics/bike';
import { SURFACES } from '../src/world/track';

const DT = 1 / 240;

describe('flips', () => {
  /** Ride off a big step with the stick held from just after take-off. */
  const huck = (lean: number): { flips: number; crashed: boolean } => {
    const sim = new BikeSim({
      heightAt: (_x, z) => (z < 10 ? 0 : -4 - 0.4 * (z - 10)),
      normalAt: (_x, z, o) => {
        const g = z < 10 ? 0 : -0.4;
        const l = Math.hypot(1, g);
        o.x = 0;
        o.y = 1 / l;
        o.z = -g / l;
      },
      surfaceAt: () => SURFACES.hardpack,
    });
    sim.reset(0, 0, 0, 1, 10);
    const step = (c: Partial<Controls>): void => sim.step(DT, { ...neutralControls(), ...c });
    while (!sim.airborne) step({});
    let land: Extract<SimEvent, { type: 'land' }> | undefined;
    for (let t = 0; t < 3 && !sim.crashed && !land; t += DT) {
      step(t < 0.5 ? { lean } : {});
      for (const e of sim.events) if (e.type === 'land') land = e;
      sim.events.length = 0;
    }
    return { flips: land?.flips ?? 0, crashed: sim.crashed };
  };

  it.each([
    [-1, 1],
    [1, -1],
  ])('holding the stick at %i turns the bike right over and lands it', (lean, flips) => {
    expect(huck(lean)).toEqual({ flips, crashed: false });
  });

  it('a partial lean only shifts the weight', () => {
    expect(Math.abs(huck(-0.6).flips)).toBe(0);
  });
});

describe('trail centre timing', () => {
  const cps = [100, 200];

  it('times a run from the top through every checkpoint to the foot', () => {
    const run = new TrailRun();
    const seen: string[] = [];
    for (let s = 20; s <= 300; s += 5) {
      run.time += 1;
      const e = run.move(0, s, 300, cps);
      if (e) seen.push(e.type);
    }
    expect(seen).toEqual(['start', 'checkpoint', 'checkpoint', 'finish']);
    expect(run.splits).toHaveLength(3);
  });

  it('does not time a run joined half way, and gets back on at the last checkpoint', () => {
    const run = new TrailRun();
    run.move(0, 150, 300, cps);
    expect(run.timed).toBe(false);
    run.move(0, 180, 300, cps);
    run.move(0, 205, 300, cps);
    run.move(0, 230, 300, cps);
    expect(run.respawnAt(cps)).toBe(202);
  });
});
