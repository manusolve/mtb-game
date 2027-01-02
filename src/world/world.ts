import type { Obstacle, Terrain } from '../physics/bike';
import type { Centre } from './centre';
import type { LevelDef } from './levels';
import { mulberry32, vnoise } from './noise';
import { type Locate, type Surface, SURFACES, type Track, type Tread } from './track';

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
  /** Every trail on the hill: just the one for a race, all of them and the road at a trail centre. */
  readonly tracks: Track[];
  readonly centre: Centre | null;
  readonly trees: Tree[] = [];
  readonly rocks: Rock[] = [];
  private trunks = new Map<number, number[]>();
  private tread: Tread = { s: 0, t: 0, d: 0, w: 0, h: 0 };
  private near: Locate = { s: 0, t: 0, d: 0 };

  constructor(readonly level: LevelDef) {
    this.centre = level.centre?.() ?? null;
    this.tracks = this.centre ? [...this.centre.trails.map((t) => t.track), this.centre.road] : [level.build()];
    this.track = this.tracks[0];
    this.scatter();
  }

  /** Index of the trail nearest (x, z), filling `out`; -1 if none is within reach. */
  nearest(x: number, z: number, out: Locate): number {
    let best = -1;
    let s = 0;
    let t = 0;
    let d = Infinity;
    for (let i = 0; i < this.tracks.length; i++) {
      if (!this.tracks[i].locate(x, z, out) || out.d >= d) continue;
      best = i;
      ({ s, t, d } = out);
    }
    if (best >= 0) Object.assign(out, { s, t, d });
    return best;
  }

  /** False if (x, z) is on, or within `margin` of, any trail but `own`, or in a clearing. */
  clear(x: number, z: number, margin: number, own?: Track): boolean {
    for (const t of this.tracks) if (t !== own && t.locate(x, z, this.near) && this.near.d < t.widthAt(this.near.s) + margin) return false;
    const c = this.centre;
    return !c || ![c.top, c.bottom].some((p) => Math.hypot(x - p.x, z - p.z) < p.r + margin);
  }

  heightAt(x: number, z: number): number {
    if (!this.centre) return this.track.heightAt(x, z);
    const o = this.tread;
    let sum = 0;
    let weight = 0;
    let hold = 0;
    let d = 99;
    for (const track of this.tracks) {
      if (!track.tread(x, z, o)) continue;
      d = Math.min(d, o.d);
      if (o.w <= 0) continue;
      // Whichever trail you are on takes over completely; between two, they share the ground.
      const k = (o.w * o.w) / (1.001 - o.w);
      sum += k * o.h;
      weight += k;
      hold = Math.max(hold, o.w);
    }
    const wild = this.track.natural(x, z) + (d < 99 ? this.track.detail(x, z, d) : 0);
    return weight > 0 ? wild + (sum / weight - wild) * hold : wild;
  }

  normalAt(x: number, z: number, out: { x: number; y: number; z: number }): void {
    if (!this.centre) return this.track.normalAt(x, z, out);
    const e = 0.12;
    const nx = this.heightAt(x - e, z) - this.heightAt(x + e, z);
    const nz = this.heightAt(x, z - e) - this.heightAt(x, z + e);
    const l = Math.hypot(nx, 2 * e, nz);
    out.x = nx / l;
    out.y = (2 * e) / l;
    out.z = nz / l;
  }

  surfaceAt(x: number, z: number): Surface {
    if (!this.centre) return this.track.surfaceAt(x, z);
    const i = this.nearest(x, z, this.near);
    // The clearings are packed gravel.
    if (!this.clear(x, z, 0) && (i < 0 || this.near.d > this.tracks[i].widthAt(this.near.s) + 0.5)) return SURFACES.hardpack;
    return i < 0 ? SURFACES.offtrack : this.tracks[i].surfaceAt(x, z);
  }

  obstacleAt(x: number, z: number, radius: number, out: Obstacle): boolean {
    // Callers reuse `out`, so what was hit last time must not carry over.
    out.kind = undefined;
    if (this.hitsTruck(x, z, radius, out)) return true;
    for (const prop of this.centre?.props ?? []) {
      for (const [px, pz, pr] of prop.solid) {
        const d = Math.hypot(x - px, z - pz) || 1e-6;
        if (d >= pr + radius) continue;
        out.nx = (x - px) / d;
        out.nz = (z - pz) / d;
        out.pen = pr + radius - d;
        out.kind = 'post';
        return true;
      }
    }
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

  /** The parked truck, as a row of overlapping circles along its length. */
  private hitsTruck(x: number, z: number, radius: number, out: Obstacle): boolean {
    const p = this.centre?.park;
    if (!p) return false;
    const fx = Math.sin(p.heading);
    const fz = Math.cos(p.heading);
    const along = Math.max(-1.5, Math.min(1.5, (x - p.x) * fx + (z - p.z) * fz));
    const dx = x - p.x - fx * along;
    const dz = z - p.z - fz * along;
    const d = Math.hypot(dx, dz) || 1e-6;
    const r = 1.05 + radius;
    if (d >= r) return false;
    out.nx = dx / d;
    out.nz = dz / d;
    out.pen = r - d;
    out.kind = 'truck';
    return true;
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
    const theme = this.level.theme;
    const rnd = mulberry32(this.level.seed * 7919 + 13);
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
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

    // Several trails share the hill, so each needs fewer of its own trees away from the edges.
    const thin = (near: number): number => (this.centre ? near : 1);
    const place = (track: Track, perMetre: number, tMin: number, tMax: number, near: boolean): void => {
      const span = track.sMax - track.sMin;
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
        if (this.centre && !this.clear(x, z, 2.2, track)) continue;
        if (crowded(x, z, near ? 1.5 : 2.4)) continue;
        // Saplings mixed in among the full-grown trees.
        const young = rnd() < 0.22;
        const scale = young ? 0.25 + rnd() * 0.3 : 0.72 + rnd() * 0.6;
        // Low boughs are kept clear of the trail, so what stands beside it is bare-trunked pine.
        const gap = Math.abs(t) - track.widthAt(s);
        if (young && gap < 2.2) continue;
        let species = gap > 4.6 && rnd() < theme.speciesMix * 1.25 ? 0 : 1;
        const tint = rnd();
        // Birches in among the conifers, set back where their crowns clear the trail.
        if (gap > 3.5 && (tint * 31) % 1 < 0.16) species = 2;
        this.trees.push({ x, y: this.heightAt(x, z) - 0.12, z, scale, rot: rnd() * Math.PI * 2, tint, species, s, near });
        if (near && Math.abs(t) < 16) this.addTrunk(x, z, 0.2 * scale);
      }
    };
    for (const track of this.tracks) {
      place(track, 4.6 * thin(0.8), 0, 42, true);
      place(track, 4.4 * thin(0.3), 42, 130, false);
      place(track, 2.8 * thin(0.25), 130, 330, false);
      this.scatterRocks(track, rnd);
    }
    // Woods behind and around the clearings, where no trail would otherwise plant any.
    for (const pad of this.centre ? [this.centre.top, this.centre.bottom] : []) {
      for (let i = 0; i < 2600; i++) {
        const a = rnd() * Math.PI * 2;
        const r = pad.r + 5 + rnd() ** 1.3 * 130;
        const x = pad.x + Math.sin(a) * r;
        const z = pad.z + Math.cos(a) * r;
        if (!this.clear(x, z, 3.5) || crowded(x, z, 2.4) || vnoise(x / 26, z / 26, 77) > 0.65) continue;
        const scale = 0.6 + rnd() * 0.7;
        const tint = rnd();
        this.trees.push({ x, y: this.heightAt(x, z) - 0.12, z, scale, rot: rnd() * Math.PI * 2, tint, species: tint < 0.3 ? 0 : tint < 0.85 ? 1 : 2, s: 0, near: r < 55 });
        if (r < 55) this.addTrunk(x, z, 0.2 * scale);
      }
    }
  }

  private scatterRocks(track: Track, rnd: () => number): void {
    const theme = this.level.theme;
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    const span = track.sMax - track.sMin;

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
          this.rocks.push({ x, y: this.heightAt(x, z) + size * 0.15, z, sx: size, sy: size * (0.7 + rnd() * 0.7), sz: size * (0.8 + rnd() * 0.4), rot: rnd() * 6.28, s });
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
          if (this.centre && !this.clear(x, z, 0.8, track)) continue;
          this.rocks.push({ x, y: Math.min(this.heightAt(x, z), track.elevAt(s)) - size * 0.1, z, sx: size * 1.1, sy: size * (0.6 + rnd() * 0.4), sz: size * 1.2, rot: rnd() * 6.28, s });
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
      if (this.centre && !this.clear(x, z, size + 0.4, track)) continue;
      this.rocks.push({
        x,
        y: this.heightAt(x, z) - size * 0.22,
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
