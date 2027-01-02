/**
 * Track + terrain model.
 *
 * A level is a planar centreline (straights and constant-radius turns with eased curvature)
 * laid over a procedural mountainside. The trail is benched into the hill and carries
 * hand-placed features (rollers, tabletops, gaps, drops), bermed turns and rough sections.
 *
 * Everything here is pure math so the same height field drives physics, rendering and tests.
 */
import { clamp, fbm, lerp, rootField, smoothstep, stoneField, vnoise } from './noise';

export type SurfaceKind = 'hardpack' | 'loose' | 'rock' | 'roots' | 'wood' | 'offtrack' | 'tarmac';

export interface Surface {
  kind: SurfaceKind;
  /** Peak tyre friction coefficient. */
  mu: number;
  /** Rolling resistance coefficient. */
  rr: number;
}

export const SURFACES: Record<SurfaceKind, Surface> = {
  hardpack: { kind: 'hardpack', mu: 1.05, rr: 0.014 },
  loose: { kind: 'loose', mu: 0.88, rr: 0.028 },
  rock: { kind: 'rock', mu: 0.98, rr: 0.022 },
  roots: { kind: 'roots', mu: 0.8, rr: 0.024 },
  wood: { kind: 'wood', mu: 0.9, rr: 0.011 },
  offtrack: { kind: 'offtrack', mu: 0.72, rr: 0.07 },
  tarmac: { kind: 'tarmac', mu: 1.1, rr: 0.008 },
};
const SURFACE_ORDER: SurfaceKind[] = ['hardpack', 'loose', 'rock', 'roots', 'wood', 'offtrack', 'tarmac'];

export interface Feature {
  kind: 'rollers' | 'table' | 'gap' | 'drop' | 'kicker' | 'steps' | 'dip' | 'roll';
  len: number;
  /** Height above the benched trail at distance x into the feature. */
  h: (x: number) => number;
  /** Distance into the feature of the take-off lip, if any. */
  lip?: number;
  /** Length of open air in a gap jump. */
  open?: number;
  /** Built from bedrock rather than dirt and timber. */
  rock?: boolean;
}

function riseArc(H: number, angleDeg: number): { len: number; h: (x: number) => number } {
  const a = (angleDeg * Math.PI) / 180;
  const R = H / (1 - Math.cos(a));
  return { len: R * Math.sin(a), h: (x) => R - Math.sqrt(Math.max(0, R * R - x * x)) };
}

function descend(H: number, angleDeg: number, rKnuckle = 2.5, rRunout = 9): { len: number; h: (x: number) => number } {
  const a = (angleDeg * Math.PI) / 180;
  let rk = rKnuckle;
  let rl = rRunout;
  const unit = 1 - Math.cos(a);
  if ((rk + rl) * unit > H) {
    const k = H / ((rk + rl) * unit);
    rk *= k;
    rl *= k;
  }
  const kd = rk * unit;
  const kl = rk * Math.sin(a);
  const ll = rl * Math.sin(a);
  const sd = H - kd - rl * unit;
  const sl = sd / Math.tan(a);
  const len = kl + sl + ll;
  return {
    len,
    h: (x) => {
      if (x < kl) return H - (rk - Math.sqrt(Math.max(0, rk * rk - x * x)));
      if (x < kl + sl) return H - kd - (x - kl) * Math.tan(a);
      if (x < len) {
        const r = len - x;
        return rl - Math.sqrt(Math.max(0, rl * rl - r * r));
      }
      return 0;
    },
  };
}

/** Height of one band of rock in the canyon walls (m). */
const STRATUM = 6;

function canyonWalls(x: number, z: number, depth: number, seed: number): number {
  // The spine wanders and the walls are ragged, so neither edge runs straight.
  const u = Math.abs(x + 4 * vnoise(z / 60, 0.7, seed + 51) + 3 * vnoise(z / 17, x / 17, seed + 52));
  const fall = -depth * smoothstep(23, 48, u);
  const wall = depth * 1.8 * smoothstep(62, 110, u) * (1 + 0.35 * fbm(x / 60, z / 60, 3, seed + 53));
  // Flat ledges and sheer faces, as layered sandstone weathers.
  const k = (fall + wall) / STRATUM;
  return STRATUM * (Math.floor(k) + smoothstep(0.6, 1, k - Math.floor(k)));
}

/** n sinusoidal rollers. */
export function rollers(n: number, wavelength: number, amp: number): Feature {
  return {
    kind: 'rollers',
    len: n * wavelength,
    h: (x) => amp * 0.5 * (1 - Math.cos((2 * Math.PI * x) / wavelength)),
  };
}

/** How much bigger jumps and drops are built than the figures the trails are written in. */
const JUMP_SIZE = 1.35;
const DECK_SIZE = 1.25;
const DROP_SIZE = 1.25;

/** Tabletop jump: curved take-off, flat deck, knuckle and landing ramp. Big ones want big knuckle and run-out radii. */
export function table(H: number, lipDeg: number, deck: number, landDeg: number, knuckle = 2.5, runout = 9): Feature {
  H *= JUMP_SIZE;
  deck *= DECK_SIZE;
  const up = riseArc(H, lipDeg);
  const down = descend(H, landDeg, knuckle, runout);
  return {
    kind: 'table',
    len: up.len + deck + down.len,
    lip: up.len,
    h: (x) => (x < up.len ? up.h(x) : x < up.len + deck ? H : down.h(x - up.len - deck)),
  };
}

/** Gap jump: take-off, open gap, then a landing mound. */
export function gap(H: number, lipDeg: number, gapLen: number, landH: number, landDeg: number, knuckle = 2.5, runout = 9): Feature {
  H *= JUMP_SIZE;
  landH *= JUMP_SIZE;
  gapLen *= DECK_SIZE;
  const up = riseArc(H, lipDeg);
  const down = descend(landH, landDeg, knuckle, runout);
  const cliff = 0.35;
  const face = 0.7;
  const top = 1.0;
  const a = up.len;
  const b = a + cliff;
  const c = b + gapLen;
  const d = c + face;
  const e = d + top;
  return {
    kind: 'gap',
    len: e + down.len,
    lip: up.len,
    open: gapLen,
    h: (x) => {
      if (x < a) return up.h(x);
      if (x < b) return H * (1 - (x - a) / cliff);
      if (x < c) return 0;
      if (x < d) return landH * smoothstep(0, 1, (x - c) / face);
      if (x < e) return landH;
      return down.h(x - e);
    },
  };
}

/** Drop: the trail eases up onto a ledge that ends in a near-vertical step. */
export function drop(H: number, runIn: number, rock = false): Feature {
  H *= DROP_SIZE;
  // A longer run-in too, so building up to the taller ledge is never a climb.
  runIn *= DROP_SIZE;
  const flat = 2.5;
  const wall = 0.22;
  return {
    kind: 'drop',
    rock,
    len: runIn + flat + wall,
    lip: runIn + flat,
    h: (x) => {
      if (x < runIn) return H * smoothstep(0, 1, x / runIn);
      if (x < runIn + flat) return H;
      return H * (1 - (x - runIn - flat) / wall);
    },
  };
}

/** Step-down: a lip with nothing after it but the hill falling away. */
export function kicker(H: number, lipDeg: number): Feature {
  const up = riseArc(H, lipDeg);
  const wall = 0.3;
  return {
    kind: 'kicker',
    len: up.len + wall,
    lip: up.len,
    h: (x) => (x < up.len ? up.h(x) : H * (1 - (x - up.len) / wall)),
  };
}

/** Rock roll: a slab the trail climbs onto and then plunges down, too steep to stand on. */
export function roll(H: number, runIn: number, angleDeg: number): Feature {
  const down = descend(H, angleDeg, 1.6, 3.5);
  return {
    kind: 'roll',
    rock: true,
    len: runIn + 1 + down.len,
    h: (x) => (x < runIn ? H * smoothstep(0, 1, x / runIn) : x < runIn + 1 ? H : down.h(x - runIn - 1)),
  };
}

/** A staircase of small ledges, like rock steps. */
export function steps(n: number, h: number, spacing: number): Feature {
  const wall = 0.25;
  return {
    kind: 'steps',
    rock: true,
    len: n * spacing,
    h: (x) => {
      const u = x % spacing;
      return u < spacing - wall ? h * smoothstep(0, 1, u / (spacing - wall)) : h * (1 - (u - (spacing - wall)) / wall);
    },
  };
}

/** Compression: the trail dips into a hole and climbs out. */
export function dip(depth: number, len: number): Feature {
  return { kind: 'dip', len, h: (x) => -depth * 0.5 * (1 - Math.cos((2 * Math.PI * x) / len)) };
}

export interface TerrainParams {
  seed: number;
  /** Fall-line gradient of the mountainside (rise/run), descending towards +Z. */
  slope: number;
  bigAmp: number;
  bigLen: number;
  detailAmp: number;
  valley: number;
  /**
   * Desert canyon: the trail keeps to a spine, cut away on both sides by terraced cliffs this deep (m),
   * with the far wall of the canyon rising beyond. Trails on it must stay within about 15 m of x = 0.
   */
  canyon?: number;
  /** Levelled clearings cut into the hill. */
  pads?: Pad[];
}

/** A round clearing, almost level, blending back into the hill over `blend` metres. */
export interface Pad {
  x: number;
  z: number;
  r: number;
  blend: number;
}

/** Fall of a pad towards +Z: enough to roll away from a standstill. */
const PAD_TILT = 0.05;

export interface TrackOptions {
  terrain: TerrainParams;
  /** Half width of the rideable tread. */
  halfWidth: number;
  /** Distance from the centreline at which the trail has fully blended into the hillside. */
  blendWidth: number;
  /** Amplitude of the ever-present small chatter on the tread (m). */
  chatter: number;
  /** Where the start line is and which way it faces (rad from +Z towards +X). */
  origin?: { x: number; z: number; heading: number };
  /** Trail built before the start line and past the end (m). */
  leadIn?: number;
  runOut?: number;
}

interface Segment {
  len: number;
  kappa: number;
  bank: number;
  /** Peak curvature of the natural snaking added to this segment. */
  wander: number;
}

export interface Bridge {
  s0: number;
  s1: number;
  depth: number;
  /** A bare chasm with sheer sides and no planks. */
  open?: boolean;
}

interface Marks {
  surf: { s: number; kind: SurfaceKind }[];
  rough: { s: number; v: number }[];
  camber: { s: number; v: number }[];
  width: { s: number; v: number }[];
  forest: { s: number; v: number }[];
}

export interface PlacedFeature {
  s: number;
  f: Feature;
}

const DS = 0.5;
const ES = 0.1;
const CELL = 4;
const SEARCH = 13;
const LEAD_IN = 16;
const RUN_OUT = 70;

export class TrackBuilder {
  private segs: Segment[] = [];
  private feats: PlacedFeature[] = [];
  private marks: Marks;
  private bridges: Bridge[] = [];
  private checkpoints: number[] = [];
  private s = 0;

  constructor(private opts: TrackOptions) {
    this.marks = {
      surf: [{ s: -1e9, kind: 'hardpack' }],
      rough: [{ s: -1e9, v: 0 }],
      camber: [{ s: -1e9, v: 0 }],
      width: [{ s: -1e9, v: opts.halfWidth }],
      forest: [{ s: -1e9, v: 1 }],
    };
  }

  get length(): number {
    return this.s;
  }

  /** Features sit `at` metres along; the straight stretches, and later ones shift, if they need more room. */
  straight(len: number, feats: [number, Feature][] = [], wander = 0): this {
    let end = -Infinity;
    for (const [at, f] of feats) {
      const from = Math.max(at, end + 5);
      this.feats.push({ s: this.s + from, f });
      end = from + f.len;
      len = Math.max(len, end + 2);
    }
    this.segs.push({ len, kappa: 0, bank: 0, wander });
    this.s += len;
    return this;
  }

  /** angleDeg > 0 turns left. bank 0..1 scales the berm. */
  turn(angleDeg: number, radius: number, bank = 1): this {
    const len = (Math.abs(angleDeg) * Math.PI * radius) / 180;
    this.segs.push({ len, kappa: Math.sign(angleDeg) / radius, bank, wander: 0 });
    this.s += len;
    return this;
  }

  surface(kind: SurfaceKind): this {
    this.marks.surf.push({ s: this.s, kind });
    return this;
  }

  /** Rock/root roughness amplitude (m) from here on. */
  rough(v: number): this {
    this.marks.rough.push({ s: this.s, v });
    return this;
  }

  /** Cross slope (rise per metre to the left) from here on. */
  camber(v: number): this {
    this.marks.camber.push({ s: this.s, v });
    return this;
  }

  /** Half width of the tread from here on. */
  width(v: number): this {
    this.marks.width.push({ s: this.s, v });
    return this;
  }

  /** Tree cover from here on: 0 open hillside, 1 full forest. */
  forest(v: number): this {
    this.marks.forest.push({ s: this.s, v });
    return this;
  }

  /** A gap jump over a chasm: fall short and there is nothing underneath. */
  chasm(runUp: number, f: Feature, depth: number): this {
    const lip = this.s + runUp + f.lip!;
    // The gap starts just past the lip and ends where the landing face rises.
    this.bridges.push({ s0: lip + 0.4, s1: lip + 0.4 + f.open!, depth, open: true });
    return this.straight(runUp + f.len + 2, [[runUp, f]]);
  }

  /** Position and heading at the end of what has been laid so far. */
  pose(): { x: number; z: number; th: number } {
    let { x, z, heading: th } = this.opts.origin ?? { x: 0, z: 0, heading: 0 };
    for (const { len, kappa } of this.segs) {
      const next = th + kappa * len;
      if (kappa === 0) {
        x += Math.sin(th) * len;
        z += Math.cos(th) * len;
      } else {
        x += (Math.cos(th) - Math.cos(next)) / kappa;
        z += (Math.sin(next) - Math.sin(th)) / kappa;
      }
      th = next;
    }
    return { x, z, th };
  }

  /**
   * Turn, straight, turn: the shortest way to a given place and heading. Features go on the straight,
   * measured from where it begins, and are left off if it turns out too short for them.
   */
  connect(x: number, z: number, heading: number, radius: number, bank = 1, feats: [number, Feature][] = [], wander = 0): this {
    const p = this.pose();
    const turnTo = (by: number, side: number): number => side * ((((side * by) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));
    let best: { a: number; len: number; b: number; total: number } | null = null;
    for (const s1 of [1, -1]) {
      for (const s2 of [1, -1]) {
        const dx = x + s2 * radius * Math.cos(heading) - p.x - s1 * radius * Math.cos(p.th);
        const dz = z - s2 * radius * Math.sin(heading) - p.z + s1 * radius * Math.sin(p.th);
        const d = Math.hypot(dx, dz);
        if (s1 !== s2 && d < 2 * radius) continue;
        const len = s1 === s2 ? d : Math.sqrt(d * d - 4 * radius * radius);
        const psi = Math.atan2(dx, dz) + (s1 === s2 ? 0 : s1 * Math.atan2(2 * radius, len));
        let a = turnTo(psi - p.th, s1);
        let b = turnTo(heading - psi, s2);
        // A full circle less a rounding error is no turn at all.
        if (Math.abs(a) > 6.28) a = 0;
        if (Math.abs(b) > 6.28) b = 0;
        const total = len + radius * (Math.abs(a) + Math.abs(b));
        if (!best || total < best.total) best = { a, len, b, total };
      }
    }
    const { a, len, b } = best!;
    const deg = 180 / Math.PI;
    if (Math.abs(a) > 1e-3) this.turn(a * deg, radius, bank);
    this.straight(len, feats.filter(([at, f]) => at + f.len < len - 4), wander);
    if (Math.abs(b) > 1e-3) this.turn(b * deg, radius, bank);
    return this;
  }

  /** Timber bridge over a gully. */
  bridge(len: number, depth: number, half = 1.1): this {
    const { surf, width } = this.marks;
    const k = surf[surf.length - 1].kind;
    const w = width[width.length - 1].v;
    this.bridges.push({ s0: this.s, s1: this.s + len, depth });
    this.surface('wood').width(half).straight(len).surface(k).width(w);
    return this;
  }

  checkpoint(): this {
    this.checkpoints.push(this.s);
    return this;
  }

  build(): Track {
    return new Track(this.opts, this.segs, this.feats, this.marks, this.bridges, this.checkpoints, this.s);
  }
}

function boxSmooth(a: Float64Array, half: number, passes: number): Float64Array {
  let src = a;
  for (let p = 0; p < passes; p++) {
    const out = new Float64Array(src.length);
    let sum = 0;
    const n = src.length;
    for (let i = -half; i <= half; i++) sum += src[clamp(i, 0, n - 1)];
    for (let i = 0; i < n; i++) {
      out[i] = sum / (2 * half + 1);
      sum += src[clamp(i + half + 1, 0, n - 1)] - src[clamp(i - half, 0, n - 1)];
    }
    src = out;
  }
  return src;
}

function stepValue<T extends { s: number }>(marks: T[], s: number): T {
  let m = marks[0];
  for (const k of marks) if (k.s <= s) m = k;
  return m;
}

export interface Locate {
  /** Distance along the trail; 0 is the start line. */
  s: number;
  /** Signed lateral offset, positive to the rider's left. */
  t: number;
  /** Absolute distance to the centreline. */
  d: number;
}

/** One trail's say in the height of a point: how firmly it holds the ground there, and where it wants it. */
export interface Tread extends Locate {
  /** 1 on the tread, falling to 0 where the trail has blended into the hill. */
  w: number;
  h: number;
}

export class Track {
  readonly length: number;
  readonly sMin: number;
  readonly sMax: number;
  readonly n: number;
  readonly halfWidth: number;
  readonly blendWidth: number;
  readonly checkpoints: number[];
  readonly features: PlacedFeature[];
  readonly px: Float64Array;
  readonly pz: Float64Array;
  readonly tx: Float64Array;
  readonly tz: Float64Array;
  readonly kappa: Float64Array;
  private bank: Float64Array;
  private camber: Float64Array;
  private rough: Float64Array;
  private width: Float64Array;
  private forest: Float64Array;
  private chop: Float64Array;
  private surf: Uint8Array;
  private elev: Float32Array;
  private grid = new Map<number, Int32Array>();
  private terrain: TerrainParams;
  private chatter: number;
  private loc: Locate = { s: 0, t: 0, d: 0 };

  constructor(
    opts: TrackOptions,
    segs: Segment[],
    feats: PlacedFeature[],
    marks: Marks,
    readonly bridges: Bridge[],
    checkpoints: number[],
    length: number,
  ) {
    this.terrain = opts.terrain;
    this.halfWidth = opts.halfWidth;
    this.blendWidth = opts.blendWidth;
    this.chatter = opts.chatter;
    this.length = length;
    this.checkpoints = checkpoints;
    this.features = feats;
    const leadIn = opts.leadIn ?? LEAD_IN;
    const origin = opts.origin ?? { x: 0, z: 0, heading: 0 };
    this.sMin = -leadIn;
    this.sMax = length + (opts.runOut ?? RUN_OUT);
    const n = Math.round((this.sMax - this.sMin) / DS) + 1;
    this.n = n;

    const kRaw = new Float64Array(n);
    const bRaw = new Float64Array(n);
    const cRaw = new Float64Array(n);
    const rRaw = new Float64Array(n);
    const wRaw = new Float64Array(n);
    const fRaw = new Float64Array(n);
    const seed = opts.terrain.seed;
    this.surf = new Uint8Array(n);
    let segIdx = 0;
    let segStart = 0;
    for (let i = 0; i < n; i++) {
      const s = this.sMin + i * DS;
      while (segIdx < segs.length - 1 && s >= segStart + segs[segIdx].len) {
        segStart += segs[segIdx].len;
        segIdx++;
      }
      const inside = s >= 0 && s < length;
      kRaw[i] = inside ? segs[segIdx].kappa : 0;
      if (inside && segs[segIdx].wander > 0) {
        // Natural lines snake, but run-ups, jumps and landings stay straight.
        let k = segs[segIdx].wander * clamp(vnoise(s / 13, 3.7, seed + 400) * 1.7, -1, 1);
        for (const { s: fs, f } of feats) if (f.lip !== undefined && s > fs - 12 && s < fs + f.len + 7) k = 0;
        kRaw[i] = k;
      }
      const wood = stepValue(marks.surf, s).kind === 'wood';
      wRaw[i] = stepValue(marks.width, s).v * (wood ? 1 : 1 + 0.14 * vnoise(s / 9, 8.1, seed + 401));
      fRaw[i] = stepValue(marks.forest, s).v;
      bRaw[i] = inside ? segs[segIdx].bank : 0;
      cRaw[i] = stepValue(marks.camber, s).v;
      rRaw[i] = stepValue(marks.rough, s).v;
      this.surf[i] = SURFACE_ORDER.indexOf(stepValue(marks.surf, s).kind);
    }
    // Snaking must not change where a segment points: remove each segment's net turn.
    let at = 0;
    for (const seg of segs) {
      const i0 = Math.ceil((at - this.sMin) / DS);
      const i1 = Math.min(n, Math.ceil((at + seg.len - this.sMin) / DS));
      at += seg.len;
      if (seg.wander <= 0) continue;
      let sum = 0;
      let count = 0;
      for (let i = i0; i < i1; i++) {
        sum += kRaw[i];
        if (kRaw[i] !== 0) count++;
      }
      for (let i = i0; i < i1; i++) if (kRaw[i] !== 0) kRaw[i] -= sum / count;
    }
    for (const { s, f } of feats) {
      if (!f.rock) continue;
      const from = f.kind === 'steps' ? s : s + f.len * 0.4;
      for (let i = Math.ceil((from - this.sMin) / DS); i <= (s + f.len + 0.6 - this.sMin) / DS; i++) this.surf[i] = SURFACE_ORDER.indexOf('rock');
    }
    this.kappa = boxSmooth(kRaw, 8, 2);
    const bankS = boxSmooth(bRaw, 8, 2);
    this.camber = boxSmooth(cRaw, 6, 2);
    this.rough = boxSmooth(rRaw, 4, 2);
    this.width = boxSmooth(wRaw, 3, 2);
    this.forest = boxSmooth(fRaw, 16, 2);
    // Braking bumps: riders dragging brakes into a corner chop the entry up.
    const chopRaw = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let ahead = 0;
      for (let j = i + 6; j < Math.min(n, i + 26); j++) ahead = Math.max(ahead, Math.abs(this.kappa[j]));
      chopRaw[i] = ahead > 1 / 22 && Math.abs(this.kappa[i]) < 1 / 30 ? 1 : 0;
    }
    this.chop = boxSmooth(chopRaw, 5, 2);
    this.bank = new Float64Array(n);
    for (let i = 0; i < n; i++) this.bank[i] = bankS[i] * clamp(this.kappa[i] * 22, -1, 1);

    this.px = new Float64Array(n);
    this.pz = new Float64Array(n);
    this.tx = new Float64Array(n);
    this.tz = new Float64Array(n);
    let th = origin.heading;
    let x = origin.x - Math.sin(th) * leadIn;
    let z = origin.z - Math.cos(th) * leadIn;
    for (let i = 0; i < n; i++) {
      this.px[i] = x;
      this.pz[i] = z;
      this.tx[i] = Math.sin(th);
      this.tz[i] = Math.cos(th);
      const kNext = this.kappa[Math.min(i + 1, n - 1)];
      const thMid = th + 0.25 * DS * (this.kappa[i] + (this.kappa[i] + kNext) * 0.5);
      x += Math.sin(thMid) * DS;
      z += Math.cos(thMid) * DS;
      th += 0.5 * DS * (this.kappa[i] + kNext);
    }

    // Bench the trail into the hillside: follow the terrain under the centreline, low-passed.
    const raw = new Float64Array(n);
    for (let i = 0; i < n; i++) raw[i] = this.natural(this.px[i], this.pz[i]);
    const base = boxSmooth(raw, 14, 2);

    const m = Math.round((this.sMax - this.sMin) / ES) + 1;
    this.elev = new Float32Array(m);
    for (let j = 0; j < m; j++) {
      const s = this.sMin + j * ES;
      const f = (s - this.sMin) / DS;
      const i = clamp(Math.floor(f), 0, n - 2);
      const u = f - i;
      const p0 = base[Math.max(i - 1, 0)];
      const p1 = base[i];
      const p2 = base[i + 1];
      const p3 = base[Math.min(i + 2, n - 1)];
      this.elev[j] = 0.5 * (2 * p1 + (p2 - p0) * u + (2 * p0 - 5 * p1 + 4 * p2 - p3) * u * u + (3 * p1 - p0 - 3 * p2 + p3) * u * u * u);
    }
    for (const { s, f } of feats) {
      const j0 = Math.ceil((s - this.sMin) / ES);
      const j1 = Math.floor((s + f.len - this.sMin) / ES);
      for (let j = j0; j <= j1 && j < m; j++) this.elev[j] += f.h(clamp(this.sMin + j * ES - s, 0, f.len));
    }

    // Spatial hash of centreline segments for nearest-point queries.
    const cells = new Map<number, number[]>();
    for (let i = 0; i < n - 1; i++) {
      const x0 = Math.floor((Math.min(this.px[i], this.px[i + 1]) - SEARCH) / CELL);
      const x1 = Math.floor((Math.max(this.px[i], this.px[i + 1]) + SEARCH) / CELL);
      const z0 = Math.floor((Math.min(this.pz[i], this.pz[i + 1]) - SEARCH) / CELL);
      const z1 = Math.floor((Math.max(this.pz[i], this.pz[i + 1]) + SEARCH) / CELL);
      for (let cx = x0; cx <= x1; cx++) {
        for (let cz = z0; cz <= z1; cz++) {
          const key = (cx + 8192) * 16384 + (cz + 8192);
          let list = cells.get(key);
          if (!list) cells.set(key, (list = []));
          list.push(i);
        }
      }
    }
    for (const [k, v] of cells) this.grid.set(k, Int32Array.from(v));
  }

  /** Fall-line gradient of the hill this trail is cut into. */
  get fall(): number {
    return this.terrain.slope;
  }

  /** The mountainside before any trail is cut: the hill, with its clearings levelled. */
  natural(x: number, z: number): number {
    let h = this.hill(x, z);
    const pads = this.terrain.pads;
    if (pads) {
      for (const p of pads) {
        const d = Math.hypot(x - p.x, z - p.z);
        if (d < p.r + p.blend) h = lerp(this.hill(p.x, p.z) - PAD_TILT * (z - p.z), h, smoothstep(p.r, p.r + p.blend, d));
      }
    }
    return h;
  }

  private hill(x: number, z: number): number {
    const T = this.terrain;
    return (
      (T.canyon ? canyonWalls(x, z, T.canyon, T.seed) : 0) -
      T.slope * z +
      T.valley * x * x +
      T.bigAmp * fbm(x / T.bigLen, z / T.bigLen, 3, T.seed) +
      T.bigAmp * 3 * vnoise(x / (T.bigLen * 3.1) + 9.1, z / (T.bigLen * 3.1) - 4.2, T.seed + 99)
    );
  }

  /**
   * Nearest point on the centreline within ~13 m. Uses a Phong-style projection (interpolated
   * tangents) so s and t vary smoothly across polyline vertices. Returns false if out of range.
   */
  locate(x: number, z: number, out: Locate): boolean {
    const key = (Math.floor(x / CELL) + 8192) * 16384 + (Math.floor(z / CELL) + 8192);
    const list = this.grid.get(key);
    if (!list) return false;
    const px = this.px;
    const pz = this.pz;
    let best = -1;
    let bestD = SEARCH * SEARCH;
    for (let k = 0; k < list.length; k++) {
      const i = list[k];
      const ax = px[i];
      const az = pz[i];
      const bx = px[i + 1] - ax;
      const bz = pz[i + 1] - az;
      let u = ((x - ax) * bx + (z - az) * bz) / (DS * DS);
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const dx = x - ax - bx * u;
      const dz = z - az - bz * u;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD) {
        bestD = d2;
        best = i;
      }
    }
    if (best < 0) return false;

    let i = best;
    let u = 0.5;
    const tx = this.tx;
    const tz = this.tz;
    for (let hop = 0; hop < 6; hop++) {
      const ax = px[i];
      const az = pz[i];
      const bx = px[i + 1] - ax;
      const bz = pz[i + 1] - az;
      const tax = tx[i];
      const taz = tz[i];
      const dtx = tx[i + 1] - tax;
      const dtz = tz[i + 1] - taz;
      for (let it = 0; it < 3; it++) {
        const cx = x - ax - bx * u;
        const cz = z - az - bz * u;
        const ttx = tax + dtx * u;
        const ttz = taz + dtz * u;
        const f = cx * ttx + cz * ttz;
        const df = -(bx * ttx + bz * ttz) + cx * dtx + cz * dtz;
        if (Math.abs(df) < 1e-9) break;
        u -= f / df;
        if (u < -2 || u > 3) break;
      }
      if (u < 0 && i > 0) {
        i--;
        u = 1;
      } else if (u > 1 && i < this.n - 2) {
        i++;
        u = 0;
      } else break;
    }
    u = clamp(u, 0, 1);
    const cx = x - (px[i] + (px[i + 1] - px[i]) * u);
    const cz = z - (pz[i] + (pz[i + 1] - pz[i]) * u);
    let ttx = tx[i] + (tx[i + 1] - tx[i]) * u;
    let ttz = tz[i] + (tz[i + 1] - tz[i]) * u;
    const tl = Math.hypot(ttx, ttz);
    ttx /= tl;
    ttz /= tl;
    out.s = this.sMin + (i + u) * DS;
    out.t = cx * ttz - cz * ttx;
    out.d = Math.hypot(cx, cz);
    return out.d < SEARCH;
  }

  private arr(a: Float64Array, s: number): number {
    const f = clamp((s - this.sMin) / DS, 0, this.n - 1.001);
    const i = Math.floor(f);
    return a[i] + (a[i + 1] - a[i]) * (f - i);
  }

  /** Height of the tread centreline (benched base + features). */
  elevAt(s: number): number {
    const f = clamp((s - this.sMin) / ES, 0, this.elev.length - 1.001);
    const j = Math.floor(f);
    return this.elev[j] + (this.elev[j + 1] - this.elev[j]) * (f - j);
  }

  curvatureAt(s: number): number {
    return this.arr(this.kappa, s);
  }

  /** Half width of the tread at s. */
  widthAt(s: number): number {
    return this.arr(this.width, s);
  }

  forestAt(s: number): number {
    return this.arr(this.forest, s);
  }

  /** Depth of the gully under a bridge at s (0 away from bridges). */
  gullyAt(s: number): number {
    for (const b of this.bridges) {
      const edge = b.open ? 0.5 : 2.2;
      if (s > b.s0 - 1 && s < b.s1 + 1) return b.depth * smoothstep(b.s0, b.s0 + edge, s) * (1 - smoothstep(b.s1 - edge, b.s1, s));
    }
    return 0;
  }

  roughAt(s: number): number {
    return this.arr(this.rough, s);
  }

  /** Cross slope at s, positive rising to the left. */
  camberAt(s: number): number {
    return this.arr(this.camber, s);
  }

  chopAt(s: number): number {
    return this.arr(this.chop, s);
  }

  bankAt(s: number): number {
    return this.arr(this.bank, s);
  }

  /** Centreline position and unit tangent at s. */
  pointAt(s: number, out: { x: number; y: number; z: number; tx: number; tz: number }): void {
    out.x = this.arr(this.px, s);
    out.z = this.arr(this.pz, s);
    let tx = this.arr(this.tx, s);
    let tz = this.arr(this.tz, s);
    const l = Math.hypot(tx, tz);
    tx /= l;
    tz /= l;
    out.tx = tx;
    out.tz = tz;
    out.y = this.elevAt(s);
  }

  /** Rock gardens have a line through them: stones are lower along a wandering path. */
  private lineEase(s: number, t: number): number {
    const line = 0.6 * this.widthAt(s) * vnoise(s / 6.5, 5.5, 77);
    return 0.42 + 0.58 * smoothstep(0.12, 0.55, Math.abs(t - line));
  }

  private treadHeight(x: number, z: number, s: number, t: number): number {
    let h = this.elevAt(s);
    const B = this.arr(this.bank, s);
    if (B !== 0) {
      const w = this.widthAt(s);
      const o0 = 0.5 * w;
      // The berm tops out just past the tread, then the bank falls away.
      const o = Math.min((B > 0 ? -t : t) + o0, w + o0 + 0.4);
      if (o > 0) h += (Math.abs(B) * 0.84 * o * o) / (2 * (w + o0));
    }
    h += this.arr(this.camber, s) * t;
    const r = this.arr(this.rough, s);
    if (r > 0.001) {
      if (this.surfaceKindAtS(s) === 'roots') h += r * 1.9 * rootField(x, z, 31);
      else h += r * this.lineEase(s, t) * Math.max(2.1 * stoneField(x, z, 1.6, 23), 1.35 * stoneField(x, z, 0.8, 31), 0.6 * stoneField(x, z, 0.4, 47));
    }
    // Bedrock is never flat.
    else if (this.surfaceKindAtS(s) === 'rock') h += 0.05 * fbm(x * 1.4, z * 1.4, 3, 63) + 0.04 * stoneField(x, z, 0.8, 31);
    const chop = this.arr(this.chop, s);
    if (chop > 0.01) {
      const line = 1 - smoothstep(0.5, 1.3, Math.abs(t));
      h += 0.03 * chop * line * (0.5 - 0.5 * Math.cos((2 * Math.PI * s) / 0.85));
    }
    if (this.gullyAt(s) < 0.01) h += this.chatter * vnoise(x * 1.3, z * 1.3, 5);
    return h;
  }

  /** Ease the tread up or down by `dy` around `at`, fading out over `span`: how two trails are made to meet. */
  grade(at: number, dy: number, span = 16): void {
    const j0 = Math.max(0, Math.ceil((at - span - this.sMin) / ES));
    const j1 = Math.min(this.elev.length - 1, Math.floor((at + span - this.sMin) / ES));
    for (let j = j0; j <= j1; j++) {
      const u = Math.abs(this.sMin + j * ES - at) / span;
      // Level over the crossing itself, then eased away.
      this.elev[j] += dy * (1 - smoothstep(0.2, 1, u));
    }
  }

  /** Small humps on the hillside away from the tread; they fade out before the coarse far terrain begins. */
  detail(x: number, z: number, d: number): number {
    const T = this.terrain;
    return T.detailAmp * (1 - smoothstep(8, 12, d)) * fbm(x / 5.5, z / 5.5, 2, T.seed + 7);
  }

  /** For hills carrying several trails: what this one makes of a point. False when it is out of reach. */
  tread(x: number, z: number, out: Tread): boolean {
    if (!this.locate(x, z, out)) return false;
    out.w = 1 - smoothstep(this.widthAt(out.s) + 0.3, this.blendWidth, out.d);
    out.h = out.w > 0 ? this.treadHeight(x, z, out.s, out.t) : 0;
    return true;
  }

  /** Terrain height at world (x, z). */
  heightAt(x: number, z: number): number {
    const g = this.natural(x, z);
    const L = this.loc;
    if (!this.locate(x, z, L)) return g;
    const wild = g + this.detail(x, z, L.d);
    const w = this.widthAt(L.s);
    const gully = this.gullyAt(L.s);
    if (gully > 0) {
      const floor = wild - gully * (1 - smoothstep(8, 12.5, L.d));
      if (L.d > w + 0.3) return floor;
      return lerp(this.treadHeight(x, z, L.s, L.t), floor, smoothstep(w + 0.05, w + 0.3, L.d));
    }
    const w0 = w + 0.3;
    if (L.d >= this.blendWidth) return wild;
    const tread = this.treadHeight(x, z, L.s, L.t);
    if (L.d <= w0) return tread;
    return lerp(tread, wild, smoothstep(w0, this.blendWidth, L.d));
  }

  normalAt(x: number, z: number, out: { x: number; y: number; z: number }): void {
    const e = 0.12;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    const nx = -dx;
    const ny = 2 * e;
    const nz = -dz;
    const l = Math.hypot(nx, ny, nz);
    out.x = nx / l;
    out.y = ny / l;
    out.z = nz / l;
  }

  surfaceAt(x: number, z: number): Surface {
    const L = this.loc;
    if (!this.locate(x, z, L) || L.d > this.widthAt(L.s) + 0.5) return SURFACES.offtrack;
    const i = clamp(Math.round((L.s - this.sMin) / DS), 0, this.n - 1);
    return SURFACES[SURFACE_ORDER[this.surf[i]]];
  }

  surfaceKindAtS(s: number): SurfaceKind {
    const i = clamp(Math.round((s - this.sMin) / DS), 0, this.n - 1);
    return SURFACE_ORDER[this.surf[i]];
  }

  /** Slow exhaustive nearest-distance query for scenery placement far from the trail. */
  distanceBrute(x: number, z: number): number {
    let best = Infinity;
    for (let i = 0; i < this.n; i += 2) {
      const dx = x - this.px[i];
      const dz = z - this.pz[i];
      const d = dx * dx + dz * dz;
      if (d < best) best = d;
    }
    return Math.sqrt(best);
  }
}
