import type { Terrain } from '../physics/bike';
import type { LevelDef } from './levels';
import { mulberry32, vnoise } from './noise';
import type { Surface, Track } from './track';

export interface Tree {
  x: number;
  y: number;
  z: number;
  scale: number;
  rot: number;
  tint: number;
  /** Index into the level's species list. */
  species: number;
  /** Distance along the trail, used to cull scenery in chunks. */
  s: number;
  /** Close enough to the trail to deserve a full model. */
  near: boolean;
}

export interface Rock {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  sz: number;
  rot: number;
  s: number;
}

const CELL = 4;

/** A built level: the track height field plus scattered scenery and solid tree trunks. */
export class World implements Terrain {
  readonly track: Track;
  readonly trees: Tree[] = [];
  readonly rocks: Rock[] = [];
  private trunks = new Map<number, number[]>();

  constructor(readonly level: LevelDef) {
    this.track = level.build();
    this.scatter();
  }

  heightAt(x: number, z: number): number {
    return this.track.heightAt(x, z);
  }

  normalAt(x: number, z: number, out: { x: number; y: number; z: number }): void {
    this.track.normalAt(x, z, out);
  }

  surfaceAt(x: number, z: number): Surface {
    return this.track.surfaceAt(x, z);
  }

  obstacleAt(x: number, z: number, radius: number, out: { nx: number; nz: number; pen: number }): boolean {
    const list = this.trunks.get((Math.floor(x / CELL) + 8192) * 16384 + Math.floor(z / CELL) + 8192);
    if (!list) return false;
    for (let i = 0; i < list.length; i += 3) {
      const dx = x - list[i];
      const dz = z - list[i + 1];
      const r = list[i + 2] + radius;
      const d2 = dx * dx + dz * dz;
      if (d2 < r * r) {
        const d = Math.sqrt(d2) || 1e-6;
        out.nx = dx / d;
        out.nz = dz / d;
        out.pen = r - d;
        return true;
      }
    }
    return false;
  }

  private addTrunk(x: number, z: number, r: number): void {
    const x0 = Math.floor((x - r - 0.5) / CELL);
    const x1 = Math.floor((x + r + 0.5) / CELL);
    const z0 = Math.floor((z - r - 0.5) / CELL);
    const z1 = Math.floor((z + r + 0.5) / CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const key = (cx + 8192) * 16384 + cz + 8192;
        let list = this.trunks.get(key);
        if (!list) this.trunks.set(key, (list = []));
        list.push(x, z, r);
      }
    }
  }

  private scatter(): void {
    const track = this.track;
    const theme = this.level.theme;
    const rnd = mulberry32(this.level.seed * 7919 + 13);
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    const span = track.sMax - track.sMin;
    const taken = new Map<number, [number, number][]>();
    const crowded = (x: number, z: number, gap: number): boolean => {
      const cx = Math.floor(x / 3);
      const cz = Math.floor(z / 3);
      for (let a = -1; a <= 1; a++) {
        for (let b = -1; b <= 1; b++) {
          for (const [ox, oz] of taken.get((cx + a) * 100003 + cz + b) ?? []) if ((ox - x) ** 2 + (oz - z) ** 2 < gap * gap) return true;
        }
      }
      const key = cx * 100003 + cz;
      const list = taken.get(key);
      if (list) list.push([x, z]);
      else taken.set(key, [[x, z]]);
      return false;
    };

    const place = (perMetre: number, tMin: number, tMax: number, near: boolean): void => {
      const count = Math.round(span * perMetre);
      for (let i = 0; i < count; i++) {
        const s = track.sMin + rnd() * span;
        const forest = track.forestAt(s);
        const clear = track.widthAt(s) + 1.15 + Math.abs(track.curvatureAt(s)) * 6 + 2.6 * (1 - forest);
        const lo = Math.max(tMin, clear);
        const u = rnd();
        const t = (rnd() < 0.5 ? -1 : 1) * (lo + (tMax - lo) * u * (0.45 + 0.55 * u));
        // Far from the trail the hillside settles to its own density.
        const cover = near ? forest : Math.max(forest * 0.8, theme.hillForest);
        if (rnd() > cover) continue;
        track.pointAt(s, p);
        const x = p.x + p.tz * t;
        const z = p.z - p.tx * t;
        if (vnoise(x / 26, z / 26, 77) > 0.3 + 0.5 * cover) continue;
        if (track.distanceBrute(x, z) < Math.min(clear, Math.abs(t)) - 0.01) continue;
        if (crowded(x, z, near ? 1.5 : 2.4)) continue;
        // Saplings mixed in among the full-grown trees.
        const young = rnd() < 0.22;
        const scale = young ? 0.25 + rnd() * 0.3 : 0.72 + rnd() * 0.6;
        // Low boughs are kept clear of the trail, so what stands beside it is bare-trunked pine.
        const gap = Math.abs(t) - track.widthAt(s);
        if (young && gap < 2.2) continue;
        const species = gap > 4.6 && rnd() < theme.speciesMix * 1.25 ? 0 : 1;
        this.trees.push({ x, y: track.heightAt(x, z) - 0.12, z, scale, rot: rnd() * Math.PI * 2, tint: rnd(), species, s, near });
        if (near && Math.abs(t) < 16) this.addTrunk(x, z, 0.2 * scale);
      }
    };
    place(4.6, 0, 42, true);
    place(4.4, 42, 130, false);
    place(2.8, 130, 330, false);

    // Crags: stacked boulders out on the hillside, to give an open slope some shape.
    if (theme.outcrops) {
      for (let s0 = track.sMin; s0 < track.sMax; s0 += 14) {
        const s = s0 + rnd() * 14;
        const t = (rnd() < 0.5 ? -1 : 1) * (9 + rnd() * rnd() * 45);
        track.pointAt(s, p);
        const cx = p.x + p.tz * t;
        const cz = p.z - p.tx * t;
        const big = 1.4 + rnd() * 2.4;
        if (track.distanceBrute(cx, cz) < 5 + big * 2.5) continue;
        for (let i = 0; i < 7; i++) {
          const size = i === 0 ? big : big * (0.3 + rnd() * 0.5);
          const x = cx + (i ? (rnd() - 0.5) * big * 2.4 : 0);
          const z = cz + (i ? (rnd() - 0.5) * big * 2.4 : 0);
          this.rocks.push({ x, y: track.heightAt(x, z) + size * 0.15, z, sx: size, sy: size * (0.7 + rnd() * 0.7), sz: size * (0.8 + rnd() * 0.4), rot: rnd() * 6.28, s });
        }
      }
    }

    // Bedrock features sit among boulders that shoulder right up to the tread.
    for (const { s: fs, f } of track.features) {
      if (!f.rock) continue;
      for (let s = fs + f.len * 0.3; s < fs + f.len + 1; s += 0.75) {
        for (const side of [-1, 1]) {
          const size = 0.35 + rnd() * 0.5;
          track.pointAt(s, p);
          const t = side * (track.widthAt(s) + size * 0.85 + 0.12 + rnd() * 0.3);
          const x = p.x + p.tz * t;
          const z = p.z - p.tx * t;
          this.rocks.push({ x, y: Math.min(track.heightAt(x, z), track.elevAt(s)) - size * 0.1, z, sx: size * 1.1, sy: size * (0.6 + rnd() * 0.4), sz: size * 1.2, rot: rnd() * 6.28, s });
        }
      }
    }

    const rocks = Math.round(span * 1.6 * theme.rockDensity);
    for (let i = 0; i < rocks; i++) {
      const s = track.sMin + rnd() * span;
      const hw = track.widthAt(s);
      const near = rnd() < (track.roughAt(s) > 0.06 ? 0.85 : 0.4);
      const t = (rnd() < 0.5 ? -1 : 1) * (near ? hw + 0.4 + rnd() * 2.6 : hw + 3 + rnd() * 40);
      track.pointAt(s, p);
      const x = p.x + p.tz * t;
      const z = p.z - p.tx * t;
      if (track.distanceBrute(x, z) < hw + 0.38) continue;
      const size = near ? 0.14 + rnd() * rnd() * 0.65 : 0.25 + rnd() ** 3 * 2.6;
      this.rocks.push({
        x,
        y: track.heightAt(x, z) - size * 0.22,
        z,
        sx: size * (0.8 + rnd() * 0.6),
        sy: size * (0.5 + rnd() * 0.45),
        sz: size * (0.8 + rnd() * 0.6),
        rot: rnd() * Math.PI * 2,
        s,
      });
    }
  }
}
