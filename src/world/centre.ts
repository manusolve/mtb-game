import { booter, run } from './jumpline';
import { type Feature, type Pad, type SurfaceKind, type TerrainParams, type Track, TrackBuilder, type TrackOptions, drop, gap, roll, rollers, steps, table } from './track';

export type Grade = 'green' | 'blue' | 'red' | 'jump' | 'black' | 'double' | 'triple';

export interface CentreTrail {
  name: string;
  difficulty: string;
  grade: Grade;
  track: Track;
}

/** A hill with several trails on it, one clearing at the top, one at the bottom, and a road between them. */
export interface Centre {
  trails: CentreTrail[];
  /** Runs top to bottom like the trails; the truck drives it the other way. */
  road: Track;
  top: Pad;
  bottom: Pad;
  park: { x: number; z: number; heading: number };
  props: Prop[];
}

const RAD = Math.PI / 180;
/** Distance down the hill from the top clearing to the bottom one. */
const DROP_Z = 700;
const TOP: Pad = { x: 0, z: 0, r: 19, blend: 20 };
const BOTTOM: Pad = { x: 0, z: DROP_Z, r: 23, blend: 22 };
/** Where the uplift truck waits, at the foot of the road and clear of where the trails come in. */
const PARK = { x: 13, z: DROP_Z + 8, heading: Math.PI / 2 };
const HILL: TerrainParams = { seed: 137, slope: 0.18, bigAmp: 1.4, bigLen: 170, detailAmp: 0.35, valley: 0.00003, pads: [TOP, BOTTOM] };

/**
 * Every trail has a lane of its own down the hill and never heads back up it, which is what keeps
 * them from crossing each other or climbing. Lanes run left to right in this order, the road outermost.
 */
interface Line extends Omit<TrackOptions, 'terrain'> {
  /** Direction the trail leaves the top clearing and reaches the bottom one (degrees, + = the side of +X). */
  fan: number;
  /** The x the trail winds about. */
  lane: number;
  /** Where its winding starts and stops, down the hill. */
  from: number;
  to: number;
  /** How far off the fall line each traverse heads (degrees). */
  swing: number;
  /** Corner radius and how much the corners are banked. */
  radius: number;
  bank?: number;
  /** What the whole of it is laid in, where that is not the usual packed dirt. */
  surface?: SurfaceKind;
}

type Leg = (b: TrackBuilder) => void;

/** Lay a trail from the top clearing to the bottom one, taking the legs in turn until the hill runs out. */
function lay(line: Line, legs: Leg[]): Track {
  const { fan, lane, from, to, swing, radius, bank = 1 } = line;
  const a = fan * RAD;
  const end = { x: BOTTOM.x + Math.sin(a) * 13, z: BOTTOM.z - Math.cos(a) * 13 };
  let ax = end.x;
  let az = end.z;
  let track: Track | null = null;
  // Smoothing the corners moves the far end a little, so the last leg is re-aimed until it lands.
  for (let pass = 0; pass < 4; pass++) {
    const b = new TrackBuilder({ ...line, terrain: HILL, origin: { x: TOP.x + Math.sin(a) * 9, z: TOP.z + Math.cos(a) * 9, heading: a }, leadIn: 1, runOut: 5 });
    b.forest(0.3).surface(line.surface ?? 'hardpack');
    b.connect(lane, from, 0, 24, bank);
    let side = lane < 0 ? 1 : -1;
    for (let i = 0; b.pose().z < to; i++) {
      const p = b.pose();
      side = p.x > lane + 6 ? -1 : p.x < lane - 6 ? 1 : -side;
      const by = side * swing - p.th / RAD;
      if (Math.abs(by) > 2) b.turn(by, radius, bank);
      legs[i % legs.length](b);
    }
    b.forest(0.5).connect(ax, az, -a, 24, bank);
    track = b.build();
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    track.pointAt(track.length, p);
    const ex = end.x - p.x;
    const ez = end.z - p.z;
    if (Math.hypot(ex, ez) < 0.2) break;
    ax += ex;
    az += ez;
  }
  return track!;
}

/** A leg that is a straight just long enough for its features. */
const built = (space: number, ...feats: Feature[]): Leg => (b) => run(b, space, ...feats);
const plain = (len: number, forest: number): Leg => (b) => {
  b.forest(forest).straight(len);
};

/** Wide and gentle, long sweepers through the meadow. */
function green(): Track {
  return lay({ fan: -66, lane: -200, from: 150, to: 500, swing: 38, radius: 30, halfWidth: 1.7, blendWidth: 5, chatter: 0.003 }, [
    built(16, rollers(3, 11, 0.2)),
    plain(34, 0.7),
    built(16, table(0.45, 12, 3, 12), rollers(2, 11, 0.22)),
    plain(30, 0.35),
  ]);
}

/** Rollers and small tabletops joined by berms. */
function blue(): Track {
  return lay({ fan: -34, lane: -88, from: 120, to: 530, swing: 48, radius: 20, halfWidth: 1.4, blendWidth: 5, chatter: 0.005 }, [
    built(12, rollers(4, 9, 0.28)),
    built(13, table(0.6, 15, 3, 16)),
    plain(22, 0.9),
    built(13, table(0.75, 16, 4, 17), rollers(3, 9, 0.35)),
    built(12, drop(0.45, 9)),
  ]);
}

/** The jump line runs straight down the middle of the hill, in sight of the others. */
function jumps(): Track {
  return lay({ fan: 0, lane: 0, from: 85, to: 500, swing: 24, radius: 30, halfWidth: 2.1, blendWidth: 6, chatter: 0.002 }, [
    built(11, booter(1.8, 5.5, 18.5), booter(2.1, 6.5, 20)),
    built(12, booter(2.3, 7, 22)),
    built(11, rollers(4, 11, 0.6), booter(2.5, 7.5, 22)),
    built(13, booter(2.6, 8, 22.5), booter(2.7, 8.5, 23)),
  ]);
}

function flow(): Track {
  return lay({ fan: 34, lane: 92, from: 120, to: 530, swing: 50, radius: 18, halfWidth: 1.35, blendWidth: 5, chatter: 0.006 }, [
    built(12, rollers(3, 9, 0.45)),
    built(13, table(0.9, 18, 4.5, 18)),
    built(13, booter(1.5, 5, 18)),
    built(13, drop(0.7, 10)),
    built(13, table(1, 18, 5, 18), rollers(3, 9, 0.4)),
  ]);
}

/** Tight, rough and steep-stepped: always down, never back up. */
function black(): Track {
  const surface = (kind: 'roots' | 'rock', rough: number, width: number, len: number): Leg => (b) => {
    b.forest(1).width(width).surface(kind).rough(rough).straight(len, [], 1 / 44);
    b.rough(0).surface('hardpack').width(0.9);
  };
  return lay({ fan: 66, lane: 198, from: 150, to: 500, swing: 34, radius: 14, bank: 0.7, halfWidth: 0.85, blendWidth: 5, chatter: 0.018 }, [
    built(14, drop(0.9, 11), drop(1.2, 13, true)),
    surface('rock', 0.08, 0.9, 36),
    built(13, steps(4, 0.34, 4)),
    surface('roots', 0.045, 0.8, 34),
    built(16, drop(1.5, 14, true), gap(0.9, 22, 3, 0.7, 24)),
    built(14, roll(1.2, 13, 34)),
    surface('rock', 0.09, 0.9, 30),
    built(16, table(1.3, 24, 5, 24)),
  ]);
}

/** A tarmac service road with flat corners, round the outside of the trails. */
function uplift(): Track {
  const leg: Leg = (b) => {
    b.forest(0.35).straight(70);
  };
  return lay({ fan: 98, lane: 288, from: 110, to: 540, swing: 12, radius: 60, bank: 0, surface: 'tarmac', halfWidth: 2.7, blendWidth: 7, chatter: 0 }, [leg]);
}

/** Something built in a clearing. `heading` turns it about its middle; `solid` is what a bike runs into. */
export interface Prop {
  kind: 'shelter' | 'map' | 'table' | 'tent' | 'rack' | 'flag';
  x: number;
  z: number;
  heading: number;
  solid: [number, number, number][];
}

const prop = (kind: Prop['kind'], x: number, z: number, heading: number, r: number, at: [number, number][] = [[0, 0]]): Prop => {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  return { kind, x, z, heading, solid: at.map(([u, v]) => [x + u * c + v * s, z - u * s + v * c, r]) };
};

const CORNERS = (w: number, d: number): [number, number][] => [[-w, -d], [w, -d], [-w, d], [w, d]];

/** The trail head behind the start, and the base area where the trails come in. Kept clear of the riding lines. */
const PROPS: Prop[] = [
  prop('shelter', -2, -14, 0, 0.16, CORNERS(3, 1.6)),
  prop('map', 6, -12, -0.4, 0.12, [[-0.9, 0], [0.9, 0]]),
  prop('table', -11, -9, 0.7, 0.9),
  prop('rack', 11, -7, -0.9, 0.35, [[-1, 0], [0, 0], [1, 0]]),
  prop('flag', -16, 2, 0, 0.1),
  prop('flag', 16, -2, 0, 0.1),
  prop('tent', -13, DROP_Z + 11, 0.6, 0.1, CORNERS(1.7, 1.7)),
  prop('tent', -5, DROP_Z + 17, 0.2, 0.1, CORNERS(1.7, 1.7)),
  prop('table', 4, DROP_Z + 16, 0.4, 0.9),
  prop('rack', -18, DROP_Z + 13, 1.0, 0.35, [[-1, 0], [0, 0], [1, 0]]),
  prop('map', 12, DROP_Z + 18, -2.6, 0.12, [[-0.9, 0], [0.9, 0]]),
  prop('flag', 8, DROP_Z + 20, 0, 0.1),
  prop('flag', -21, DROP_Z + 6, 0, 0.1),
];

/** Timing points on a trail centre trail, spread down it and kept off the jumps. */
export const CHECKPOINTS = 4;

function mark(track: Track): Track {
  track.checkpoints.length = 0;
  for (let i = 1; i <= CHECKPOINTS; i++) {
    let s = (track.length * i) / (CHECKPOINTS + 1);
    for (const { s: fs, f } of track.features) if (s > fs - 8 && s < fs + f.len + 6) s = fs + f.len + 6;
    track.checkpoints.push(s);
  }
  return track;
}

export function buildCentre(): Centre {
  return {
    trails: [
      { name: 'Buttercup', difficulty: 'Green', grade: 'green', track: mark(green()) },
      { name: 'Kingfisher', difficulty: 'Blue', grade: 'blue', track: mark(blue()) },
      { name: 'Airmail', difficulty: 'Red jump line', grade: 'jump', track: mark(jumps()) },
      { name: 'Fox Run', difficulty: 'Red', grade: 'red', track: mark(flow()) },
      { name: 'Old Nick', difficulty: 'Black diamond', grade: 'black', track: mark(black()) },
    ],
    road: uplift(),
    top: TOP,
    bottom: BOTTOM,
    park: PARK,
    props: PROPS,
  };
}
