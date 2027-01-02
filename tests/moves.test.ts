import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { torsoFrame } from '../src/physics/anatomy';
import { BikeSim, type Controls, neutralControls, type Terrain } from '../src/physics/bike';
import { BikeShape } from '../src/physics/bikeBody';
import { injuries } from '../src/physics/injury';
import { J, JOINTS } from '../src/physics/pose';
import { SURFACES } from '../src/world/track';

const DT = 1 / 240;

const ground = (h: (z: number) => number): Terrain => ({
  heightAt: (_x, z) => h(z),
  normalAt(_x, z, o) {
    const d = (h(z + 0.05) - h(z - 0.05)) / 0.1;
    const l = Math.hypot(1, d);
    o.x = 0;
    o.y = 1 / l;
    o.z = -d / l;
  },
  surfaceAt: () => SURFACES.hardpack,
});

function ride(sim: BikeSim, seconds: number, c: Partial<Controls> = {}): void {
  for (let t = 0; t < seconds; t += DT) sim.step(DT, { ...neutralControls(), ...c });
}

function start(h: (z: number) => number, speed: number): BikeSim {
  const sim = new BikeSim(ground(h));
  sim.reset(0, 0, 0, 1, speed);
  return sim;
}

describe('steep ground', () => {
  const steep = (z: number): number => -0.55 * z;

  it('braking with the weight forward puts the rider over the bars', () => {
    const sim = start(steep, 6);
    ride(sim, 1.5, { lean: 1, brakeFront: 0.6, brakeRear: 0.6 });
    expect(sim.crashReason).toBe('otb');
  });

  it('the same braking is safe hanging off the back', () => {
    const sim = start(steep, 6);
    ride(sim, 1.5, { lean: -1, brakeFront: 0.6, brakeRear: 0.6 });
    expect(sim.crashed).toBe(false);
  });
});

describe('whips and spins', () => {
  const bigAir = (hold: number): BikeSim => {
    const sim = start((z) => (z < 10 ? 0 : -14 - 0.5 * (z - 10)), 12);
    sim.airHelp = true;
    while (!sim.airborne) ride(sim, DT);
    ride(sim, hold, { flick: 1 });
    return sim;
  };
  const deg = (sim: BikeSim): number => (sim.whipAngle * 180) / Math.PI;

  it('a short hold whips past 80 degrees and comes back', () => {
    const sim = bigAir(0.35);
    expect(deg(sim)).toBeGreaterThan(75);
    ride(sim, 0.7);
    expect(Math.abs(deg(sim))).toBeLessThan(20);
  });

  it.each([
    [0.7, 180],
    [1, 360],
  ])('holding for %f s carries on round to %i', (hold, angle) => {
    const sim = bigAir(hold);
    ride(sim, 0.6);
    expect(sim.crashed).toBe(false);
    expect(Math.abs(deg(sim) - angle)).toBeLessThan(25);
  });

  it('touching down sideways throws the rider', () => {
    const sim = start((z) => (z < 10 ? 0 : -1.4 - 0.2 * (z - 10)), 10);
    while (!sim.airborne && sim.pz < 14) ride(sim, DT);
    ride(sim, 1.2, { flick: 0.85 });
    expect(['sideways', 'fall']).toContain(sim.crashReason);
  });
});

describe('riding backwards', () => {
  const backwards = (): BikeSim => {
    const sim = start(() => 0, 6);
    sim.vz = -6;
    sim.front.spin = sim.rear.spin = -6 / sim.rear.r;
    ride(sim, 0.8);
    return sim;
  };

  it('rolls tail first without falling', () => {
    const sim = backwards();
    expect(sim.fakie).toBe(true);
    expect(sim.crashed).toBe(false);
    expect(sim.vz).toBeLessThan(-4);
  });

  it('turns the opposite way to the stick, as seen looking the way it is going', () => {
    const sim = backwards();
    const x = sim.px;
    ride(sim, 1, { steer: 0.5 });
    // Travelling towards -Z, the rider's view of "right" is +X.
    expect(sim.px - x).toBeLessThan(-0.5);
  });
});

describe('crash ragdoll', () => {
  const thrown = (reason: 'fall' | 'otb', speed: number, each: (sim: BikeSim) => void): BikeSim => {
    const sim = start(() => 0, speed);
    ride(sim, 0.2);
    sim.crash(reason);
    for (let t = 0; t < 5; t += DT) {
      sim.step(DT, neutralControls());
      each(sim);
    }
    return sim;
  };
  const a = new Vector3();
  const b = new Vector3();
  const axis = new Vector3();
  const up = new Vector3();
  const fwd = new Vector3();

  it.each([3, 8, 14])('never bends a knee backwards at %i m/s', (v) => {
    let worst = 0;
    thrown('fall', v, (sim) => {
      const p = sim.ragdoll.pos;
      torsoFrame(p, axis, up, fwd);
      for (const i of [0, 1]) {
        a.subVectors(p[J.knL + i], p[J.thL + i]).normalize();
        b.subVectors(p[J.foL + i], p[J.knL + i]).normalize();
        worst = Math.min(worst, a.cross(b).dot(axis));
      }
    });
    expect(worst).toBeGreaterThan(-0.3);
  });

  it.each([3, 8, 14])('does not pass through the bike at %i m/s', (v) => {
    const shape = new BikeShape();
    const out = new Vector3();
    let deepest = 0;
    let t = 0;
    thrown('otb', v, (sim) => {
      t += DT;
      if (t < 0.5) return;
      shape.update(sim);
      for (let i = 0; i < JOINTS; i++) if (shape.push(sim.ragdoll.pos[i], 0.05, out)) deepest = Math.max(deepest, out.length());
    });
    expect(deepest).toBeLessThan(0.06);
  });
});

describe('injury report', () => {
  it('grades each part by how hard it was hit, worst first', () => {
    const hit = new Float64Array(JOINTS);
    hit[J.head] = 7;
    hit[J.haR] = 9;
    expect(injuries(hit, new Float64Array(JOINTS), 'fall')).toEqual([
      { part: 'Right wrist', harm: 'broken', level: 3 },
      { part: 'Head', harm: 'concussion', level: 2 },
    ]);
  });

  it('is empty after a soft tumble', () => {
    expect(injuries(new Float64Array(JOINTS).fill(2), new Float64Array(JOINTS), 'fall')).toEqual([]);
  });
});
