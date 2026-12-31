import { describe, expect, it } from 'vitest';
import { BIKES, defaultBuild } from '../src/bike/catalog';
import { specFor } from '../src/bike/spec';
import { LINKAGES, Linkage } from '../src/render/linkage';

describe.each(Object.keys(LINKAGES))('%s linkage', (id) => {
  const spec = specFor(defaultBuild(id));
  const build = (): Linkage => new Linkage(LINKAGES[id], [spec.rearAxle.y, spec.rearAxle.z]);

  it('squeezes the shock steadily through the whole travel', () => {
    const l = build();
    let prev = Infinity;
    const at: number[] = [];
    for (let x = 0; x <= spec.rear.travel + 1e-6; x += spec.rear.travel / 20) {
      l.solve(x - spec.rear.sag);
      expect(l.shockLength).toBeLessThan(prev);
      prev = l.shockLength;
      at.push(prev);
    }
    const stroke = at[0] - at[at.length - 1];
    console.log(`${id} eye-to-eye ${(at[0] * 1000).toFixed(0)} stroke ${(stroke * 1000).toFixed(0)} ratio ${(spec.rear.travel / stroke).toFixed(2)}`);
    // Real frames run about 2.3 to 3.3 : 1 on shocks 185-250 mm long.
    expect(spec.rear.travel / stroke).toBeGreaterThan(1.9);
    expect(spec.rear.travel / stroke).toBeLessThan(3.6);
    expect(at[0]).toBeGreaterThan(0.18);
    expect(at[0]).toBeLessThan(0.3);
  });

  it('keeps every link rigid', () => {
    const l = build();
    const d = (a: number[], b: number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const stay = d([spec.rearAxle.y, spec.rearAxle.z], LINKAGES[id].stay);
    for (const dy of [-spec.rear.sag, 0.05, spec.rear.travel - spec.rear.sag]) {
      const s = l.solve(dy);
      expect(s.axle[0]).toBeCloseTo(spec.rearAxle.y + dy, 6);
      expect(d(s.axle, s.stay)).toBeCloseTo(stay, 6);
      expect(d(s.eye, LINKAGES[id].rockerPivot)).toBeCloseTo(d(LINKAGES[id].eye, LINKAGES[id].rockerPivot), 6);
    }
  });
});

it('every full-suspension bike has a linkage', () => {
  for (const b of BIKES) expect(b.id in LINKAGES).toBe(b.style !== 'hardtail');
});
