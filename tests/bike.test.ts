import { describe, expect, it } from 'vitest';
import { Autopilot } from '../src/ai/autopilot';
import { BIKES, defaultBuild, forksFor, sanitiseBuild, shocksFor } from '../src/bike/catalog';
import { specFor } from '../src/bike/spec';
import { BikeSim, type Controls, neutralControls } from '../src/physics/bike';
import { J } from '../src/physics/pose';
import { LEVELS } from '../src/world/levels';
import { SURFACES } from '../src/world/track';
import { World } from '../src/world/world';

const DT = 1 / 240;

/** Straight ground whose height depends only on z. */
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

function ride(sim: BikeSim, seconds: number, c: Partial<Controls>): void {
  const full = { ...neutralControls(), ...c };
  for (let t = 0; t < seconds; t += DT) sim.step(DT, full);
}

function onFlat(speed: number): BikeSim {
  const sim = new BikeSim(ground(() => 0));
  sim.reset(0, 0, 0, 1, speed);
  return sim;
}

describe('controls on flat ground', () => {
  it('pedals up to a human sprint speed', () => {
    const sim = onFlat(0);
    ride(sim, 8, { pedal: 1 });
    expect(sim.crashed).toBe(false);
    expect(sim.speed).toBeGreaterThan(8);
    expect(sim.speed).toBeLessThan(14);
  });

  it('stops in a realistic distance without going over the bars', () => {
    const sim = onFlat(10);
    const z0 = sim.pz;
    ride(sim, 3, { brakeFront: 1, brakeRear: 1 });
    expect(sim.crashed).toBe(false);
    expect(sim.speed).toBeLessThan(0.3);
    // 10 m/s at 0.45-1.0 g
    expect(sim.pz - z0).toBeGreaterThan(5);
    expect(sim.pz - z0).toBeLessThan(11.5);
  });

  it.each([
    [1, -1],
    [-1, 1],
  ])('steer %i leans in and turns that way', (steer, sign) => {
    const sim = onFlat(8);
    ride(sim, 1.5, { steer: steer * 0.6 });
    expect(sim.crashed).toBe(false);
    expect(sim.leanAngle * sign).toBeGreaterThan(0.2);
    expect(sim.px * sign).toBeGreaterThan(1.5);
  });

  it.each(BIKES.map((b) => b.id))('the %s brakes hard without locking the rear, unless only the rear is pulled', (id) => {
    const locked = (c: Partial<Controls>): number => {
      const sim = new BikeSim({ ...ground((z) => -0.2 * z), surfaceAt: () => SURFACES.loose }, specFor(defaultBuild(id)));
      sim.reset(0, 0, 0, 1, 11);
      let n = 0;
      for (let t = 0; t < 1; t += DT) {
        ride(sim, DT, c);
        if (sim.rear.locked) n++;
      }
      expect(sim.crashed).toBe(false);
      return n * DT;
    };
    // Full keyboard brake, straight and in a turn; then the rear lever on its own.
    expect(locked({ brakeFront: 0.85, brakeRear: 0.7 })).toBeLessThan(0.05);
    expect(locked({ brakeFront: 0.85, brakeRear: 0.7, steer: 0.6 })).toBeLessThan(0.05);
    expect(locked({ brakeRear: 1 })).toBeGreaterThan(0.5);
  });

  it.each(BIKES.flatMap((b) => [0.3, 0.6, 1].map((steer) => [b.id, steer] as const)))('the %s stays in line braking hard at %f steer', (id, steer) => {
    const sim = new BikeSim(ground(() => 0), specFor(defaultBuild(id)));
    sim.reset(0, 0, 0, 1, 11);
    ride(sim, 0.5, { steer });
    for (let t = 0; t < 1; t += DT) {
      ride(sim, DT, { steer, brakeFront: 0.85, brakeRear: 0.7 });
      if (sim.speed > 2) expect(Math.abs(sim.whipAngle)).toBeLessThan(0.35);
    }
    expect(sim.crashed).toBe(false);
    expect(sim.speed).toBeLessThan(9.5);
  });

  it.each([5, 9, 13])('at %i m/s it snaps from one full lean to the other without washing out', (v) => {
    const sim = onFlat(v);
    ride(sim, 0.8, { steer: 1 });
    expect(sim.leanAngle).toBeLessThan(-0.5);
    ride(sim, 0.45, { steer: -1 });
    // A full-lock turn at walking pace scrubs speed, so there is less lean to be had.
    expect(sim.leanAngle).toBeGreaterThan(v > 5 ? 0.4 : 0.1);
    ride(sim, 0.8, { steer: -1 });
    expect(sim.crashed).toBe(false);
    expect(Math.abs(sim.whipAngle)).toBeLessThan(0.35);
  });

  it.each([1, -1])('flick %i swings the rear out to that side and recovers', (flick) => {
    const sim = onFlat(9);
    ride(sim, 0.45, { flick });
    const p = { x: 0, y: 0, z: 0 };
    const q = { x: 0, y: 0, z: 0 };
    sim.toWorld(0, 0, -0.445, p);
    sim.toWorld(0, 0, 0.825, q);
    // +X is the rider's left, so a flick to the right puts the rear at lower x than the front.
    expect((q.x - p.x) * flick).toBeGreaterThan(0.08);
    ride(sim, 1.5, {});
    expect(sim.crashed).toBe(false);
  });
});

describe('air and pumping', () => {
  it.each([1, -1])('flick %i whips the bike in the air and lets it come back straight', (flick) => {
    const sim = new BikeSim(ground((z) => (z < 10 ? 0 : -6 - 0.35 * (z - 10))));
    sim.reset(0, 0, 0, 1, 11);
    while (!sim.airborne) ride(sim, DT, {});
    ride(sim, 0.4, { flick });
    expect(sim.whipAngle * flick).toBeGreaterThan(0.35);
    ride(sim, 0.4, {});
    expect(Math.abs(sim.whipAngle)).toBeLessThan(0.3);
  });

  it('pumping rollers in time carries speed that coasting loses', () => {
    const run = (sign: number): number => {
      const sim = new BikeSim(ground((z) => (z > 20 ? 0.25 * (1 - Math.cos((2 * Math.PI * (z - 20)) / 9)) : 0)));
      sim.reset(0, 0, 0, 1, 8);
      for (let t = 0; t < 14; t += DT) ride(sim, DT, { pump: sim.pz < 20 ? 0 : sign * Math.sin(((sim.pz - 20) / 9) * 2 * Math.PI) });
      return sim.pz;
    };
    const pumped = run(1);
    const coasted = run(0);
    expect(pumped).toBeGreaterThan(coasted + 4);
    expect(run(-1)).toBeLessThan(coasted);
  });

  it('a crouch and pop on flat ground gets both wheels up', () => {
    const sim = onFlat(6);
    ride(sim, 0.35, { pump: -1 });
    let hop = 0;
    for (let t = 0; t < 0.6; t += DT) {
      ride(sim, DT, { pump: 1 });
      if (!sim.rear.grounded && !sim.front.grounded) hop += DT;
    }
    expect(hop).toBeGreaterThan(0.12);
  });
});

describe('landing', () => {
  const dropOff = (id: string, height: number, slope = 0): { sim: BikeSim; pitch: number } => {
    const sim = new BikeSim(ground((z) => (z < 8 ? 0 : -height - slope * (z - 8))), specFor(defaultBuild(id)));
    sim.reset(0, 0, 0, 1, 8);
    let pitch = NaN;
    for (let t = 0; t < 3.5 && !sim.crashed; t += DT) {
      ride(sim, DT, {});
      if (sim.events.some((e) => e.type === 'land') && Number.isNaN(pitch)) pitch = Math.asin(sim.forward.y);
      sim.events.length = 0;
    }
    return { sim, pitch };
  };

  it.each(BIKES.map((b) => b.id))('the %s rides out a 2 m drop to flat but not a 4 m one', (id) => {
    expect(dropOff(id, 2).sim.crashed).toBe(false);
    expect(dropOff(id, 4).sim.crashReason).toBe('impact');
  });

  it.each(BIKES.map((b) => b.id))('the %s does not spring back up after landing', (id) => {
    const sim = new BikeSim(ground((z) => (z < 8 ? 0 : -1.5)), specFor(defaultBuild(id)));
    sim.reset(0, 0, 0, 1, 8);
    const p = { x: 0, y: 0, z: 0 };
    let since = -1;
    let highest = 0;
    for (let t = 0; t < 3; t += DT) {
      ride(sim, DT, {});
      if (sim.events.some((e) => e.type === 'land')) since = 0;
      sim.events.length = 0;
      if (since < 0) continue;
      since += DT;
      sim.toWorld(0, 0, 0, p);
      if (since > 0.25) highest = Math.max(highest, p.y + 1.5 - sim.spec.bb);
    }
    expect(since).toBeGreaterThan(0.5);
    expect(highest).toBeLessThan(0.025);
  });

  it.each([
    [7, 1, 0],
    [11, 1.5, 0],
    [11, 1, 0.3],
    [14, 0.6, 0.35],
  ])('at %i m/s off a %f m drop onto a %f slope the jump is measured from lip to landing', (v, height, slope) => {
    const sim = new BikeSim(ground((z) => (z < 8 ? 0 : -height - slope * (z - 8))));
    sim.reset(0, 0, 0, 1, v);
    let landed: { distance: number; height: number } | null = null;
    // Where the back tyre's first contact beyond the lip really was.
    let truth = 0;
    for (let t = 0; t < 2.5 && !landed; t += DT) {
      ride(sim, DT, {});
      if (!truth && sim.rear.grounded && sim.rear.cz > 8.3) truth = Math.hypot(sim.rear.cz - 8, height + slope * (sim.rear.cz - 8));
      for (const e of sim.events) if (e.type === 'land') landed = e;
      sim.events.length = 0;
    }
    expect(sim.crashed).toBe(false);
    expect(truth).toBeGreaterThan(2);
    // A hand's breadth: the tyre is round, so it lets go of a square lip a little before or after the edge.
    expect(Math.abs(landed!.distance - truth)).toBeLessThan(0.12);
    expect(landed!.height).toBeLessThan(0.3);
  });

  it('meets the ground at the angle of the ground, not of the fall', () => {
    expect(Math.abs(dropOff('anvil', 2).pitch)).toBeLessThan(0.2);
    expect(Math.abs(dropOff('anvil', 2, 0.4).pitch + Math.atan(0.4))).toBeLessThan(0.2);
  });
});

describe('bunny hop', () => {
  /** Peak height of the lowest wheel after crouching for `hold` seconds and letting go. */
  const hop = (id: string, hold: number, after: (t: number) => number = (t) => (t < 0.34 ? 1 : 0)): number => {
    const sim = new BikeSim(ground(() => 0), specFor(defaultBuild(id)));
    sim.reset(0, 0, 0, 1, 7);
    ride(sim, 0.5, {});
    ride(sim, hold, { pump: -1 });
    const p = { x: 0, y: 0, z: 0 };
    let best = 0;
    for (let t = 0; t < 1.6; t += DT) {
      ride(sim, DT, { pump: after(t) });
      const { rearAxle, wheelRear, rear } = sim.spec;
      sim.toWorld(0, rearAxle.y + sim.rear.x - rear.sag, rearAxle.z, p);
      best = Math.max(best, p.y - wheelRear);
    }
    expect(sim.crashed).toBe(false);
    expect(sim.rear.grounded && sim.front.grounded).toBe(true);
    return best;
  };

  it.each(BIKES.map((b) => b.id))('the %s clears a log from a full crouch, and only just leaves the ground from a dab', (id) => {
    const full = hop(id, 0.35);
    expect(full).toBeGreaterThan(0.3);
    expect(full).toBeLessThan(0.85);
    expect(hop(id, 0.6)).toBeGreaterThan(0.2);
    expect(hop(id, 0.06)).toBeLessThan(full * 0.5);
  });

  it('an unhurried push is a pump, not a hop', () => {
    expect(hop('anvil', 0.35, (t) => Math.min(1, -1 + t * 4))).toBeLessThan(hop('anvil', 0.35) * 0.4);
  });
});

describe.each(LEVELS.map((l) => [l.name, l] as const))('%s', (_n, level) => {
  const world = new World(level);
  it.each(BIKES.map((b) => [b.name, b.id] as const))('can be ridden start to finish on the %s', (_b, id) => {
    const sim = new BikeSim(world, specFor(defaultBuild(id)));
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    world.track.pointAt(0, p);
    sim.reset(p.x, p.z, p.tx, p.tz, 0);
    const pilot = new Autopilot(world.track, 9);
    let t = 0;
    while (t < 180 && pilot.s < world.track.length && !sim.crashed) {
      sim.step(DT, pilot.update(sim));
      t += DT;
    }
    expect(`${sim.crashReason} at ${pilot.s.toFixed(0)}`).toMatch(/^null/);
    expect(pilot.s).toBeGreaterThanOrEqual(world.track.length);
    // The cautious robot should not be handed gold.
    expect(t).toBeGreaterThan(level.medals[0]);
    expect(t).toBeLessThan(level.medals[2] * 1.1);
  });
});

describe('jump line', () => {
  const world = new World(LEVELS.find((l) => l.id === 'skyline')!);
  it.each(BIKES.map((b) => b.id))('forgives carrying speed on the %s', (id) => {
    for (const v of [12, 13, 15]) {
      const sim = new BikeSim(world, specFor(defaultBuild(id)));
      // Flat out takes the help that is on by default.
      sim.airHelp = v > 13;
      const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
      world.track.pointAt(0, p);
      sim.reset(p.x, p.z, p.tx, p.tz, 0);
      const pilot = new Autopilot(world.track, v);
      for (let t = 0; t < 120 && pilot.s < world.track.length && !sim.crashed; t += DT) sim.step(DT, pilot.update(sim));
      expect(`${sim.crashReason} at ${pilot.s.toFixed(0)}`).toMatch(/^null/);
    }
  });
});

describe('jump readings', () => {
  const world = new World(LEVELS.find((l) => l.id === 'skyline')!);
  it.each([9, 12, 14])('agree with speed and air time all the way down the jump line at %i m/s', (v) => {
    const sim = new BikeSim(world);
    sim.airHelp = true;
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    world.track.pointAt(0, p);
    sim.reset(p.x, p.z, p.tx, p.tz, 0);
    const pilot = new Autopilot(world.track, v);
    let jumps = 0;
    let longest = 0;
    for (let t = 0; t < 130 && pilot.s < world.track.length && !sim.crashed; t += DT) {
      sim.step(DT, pilot.update(sim));
      for (const e of sim.events) {
        if (e.type !== 'land' || e.airTime < 0.4) continue;
        jumps++;
        longest = Math.max(longest, e.distance);
        // The front wheel may still be rolling after the back has left, so the tape can read a little longer than the clock.
        expect(e.distance / (e.airTime * sim.speed)).toBeGreaterThan(0.65);
        expect(e.distance / (e.airTime * sim.speed)).toBeLessThan(1.45);
      }
      sim.events.length = 0;
    }
    expect(jumps).toBeGreaterThan(9);
    if (v === 14) expect(longest).toBeGreaterThan(14);
  });
});

describe('setup', () => {
  it('every combination on offer sits at its intended sag', () => {
    for (const b of BIKES) {
      for (const fork of forksFor(b)) {
        for (const shock of [...shocksFor(b).map((s) => s.id), ...(b.shock ? [] : [''])]) {
          const spec = specFor({ ...defaultBuild(b.id), fork: fork.id, shock });
          const sim = new BikeSim(ground(() => 0), spec);
          sim.reset(0, 0, 0, 1, 5);
          ride(sim, 2, {});
          expect(Math.abs(sim.rear.x - spec.rear.sag)).toBeLessThan(0.012);
          expect(Math.abs(sim.front.x - spec.front.sag)).toBeLessThan(0.02);
        }
      }
    }
  });

  it('a longer fork slackens the head angle and adds trail', () => {
    const base = specFor(defaultBuild('drover'));
    const long = specFor({ ...defaultBuild('drover'), fork: 'z38' });
    expect(long.head).toBeLessThan(base.head);
    expect(long.trail).toBeGreaterThan(base.trail);
    expect(long.wheelbase).toBeGreaterThan(base.wheelbase);
  });

  it('the short bike changes direction faster than the race bike', () => {
    const swerve = (id: string): number => {
      const sim = new BikeSim(ground(() => 0), specFor(defaultBuild(id)));
      sim.reset(0, 0, 0, 1, 9);
      ride(sim, 0.16, { steer: 1 });
      return Math.abs(sim.leanAngle);
    };
    expect(swerve('sprig')).toBeGreaterThan(swerve('anvil') * 1.08);
  });

  it('rejects damaged or incompatible saved builds', () => {
    const b = sanitiseBuild('sprig', { fork: 'f40', shock: 'nope', accessories: ['light', 'jetpack'], paint: { frame: 'red;', saddle: '#123456' }, number: '<b>1' });
    expect(b.fork).toBe('t36');
    expect(b.accessories).toEqual(['light']);
    expect(b.paint.frame).toBe(defaultBuild('sprig').paint.frame);
    expect(b.paint.saddle).toBe('#123456');
    expect(b.number).toBe('b1');
  });
});

describe('crashing', () => {
  it.each([4, 10, 16])('at %i m/s the rider tumbles, stays in one piece and comes to rest', (v) => {
    const sim = onFlat(v);
    ride(sim, 0.2, {});
    sim.crash('fall');
    const doll = sim.ragdoll;
    const start = doll.pos[J.hip].clone();
    const thigh = doll.pos[J.thL].distanceTo(doll.pos[J.knL]);
    for (let t = 0; t < 7; t += DT) {
      ride(sim, DT, {});
      for (const p of doll.pos) {
        expect(Number.isFinite(p.x + p.y + p.z)).toBe(true);
        expect(p.y).toBeGreaterThan(-0.1);
        expect(p.y).toBeLessThan(3.2);
      }
      expect(Math.abs(doll.pos[J.thL].distanceTo(doll.pos[J.knL]) - thigh)).toBeLessThan(0.08);
    }
    expect(doll.speed).toBeLessThan(0.3);
    expect(sim.speed).toBeLessThan(0.5);
    const slid = doll.pos[J.hip].distanceTo(start);
    expect(slid).toBeGreaterThan(v * 0.25);
    expect(slid).toBeLessThan(v * 2.5);
  });

  it('a tree stops the bike and the rider carries on into it', () => {
    const base = ground(() => 0);
    const sim = new BikeSim({
      ...base,
      obstacleAt: (x, z, r, o) => {
        const d = Math.hypot(x, z - 8);
        if (d > r + 0.2) return false;
        o.nx = x / (d || 1);
        o.nz = (z - 8) / (d || 1);
        o.pen = r + 0.2 - d;
        return true;
      },
    });
    sim.reset(0.1, 0, 0, 1, 9);
    ride(sim, 1.2, {});
    expect(sim.crashReason).toBe('tree');
    expect(sim.speed).toBeLessThan(5);
    ride(sim, 4, {});
    for (const p of sim.ragdoll.pos) expect(Math.hypot(p.x, p.z - 8)).toBeGreaterThan(0.18);
  });
});
