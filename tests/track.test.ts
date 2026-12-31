import { describe, expect, it } from 'vitest';
import { LEVELS } from '../src/world/levels';

describe.each(LEVELS.map((l) => [l.id, l] as const))('track %s', (_id, level) => {
  const track = level.build();

  it('descends and has sensible dimensions', () => {
    const drop = track.elevAt(0) - track.elevAt(track.length);
    console.log(`${level.id}: length ${track.length.toFixed(0)} m, drop ${drop.toFixed(0)} m, grade ${((100 * drop) / track.length).toFixed(1)}%`);
    expect(track.length).toBeGreaterThan(700);
    expect(drop / track.length).toBeGreaterThan(0.08);
  });

  it('never climbs for long', () => {
    for (let s = 0; s + 40 < track.length; s += 5) expect(track.elevAt(s) - track.elevAt(s + 40)).toBeGreaterThan(-1.2);
  });

  it('never doubles back within the blended corridor', () => {
    let min = Infinity;
    for (let i = 0; i < track.n; i += 2) {
      for (let j = i + 160; j < track.n; j += 2) {
        const d = Math.hypot(track.px[i] - track.px[j], track.pz[i] - track.pz[j]);
        if (d < min) min = d;
      }
    }
    expect(min).toBeGreaterThan(2 * track.blendWidth + 4);
  });

  it('locates points smoothly and reproduces s and t', () => {
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    const loc = { s: 0, t: 0, d: 0 };
    for (let s = 5; s < track.length; s += 3.7) {
      track.pointAt(s, p);
      for (const t of [-2, 0, 1.5]) {
        expect(track.locate(p.x + p.tz * t, p.z - p.tx * t, loc)).toBe(true);
        expect(Math.abs(loc.s - s)).toBeLessThan(0.05);
        expect(Math.abs(loc.t - t)).toBeLessThan(0.02);
      }
    }
  });

  it('has a continuous height field around the trail', () => {
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    let worst = 0;
    for (let s = 0; s < track.length; s += 0.9) {
      if (track.gullyAt(s) > 0) continue; // Bridge edges are meant to be sheer.
      track.pointAt(s, p);
      for (let t = -12; t <= 12; t += 0.8) {
        const x = p.x + p.tz * t;
        const z = p.z - p.tx * t;
        const h = track.heightAt(x, z);
        // 2 cm lateral step: anything above a near-vertical wall is a seam in the field.
        worst = Math.max(worst, Math.abs(track.heightAt(x + p.tz * 0.02, z - p.tx * 0.02) - h));
      }
    }
    expect(worst).toBeLessThan(0.08);
  });
});
