import { booter, run, layJumpLine } from './jumpline';
import { type Feature, type Pad, type TerrainParams, type Track, TrackBuilder, type TrackOptions, drop, roll, rollers, steps, table } from './track';

export type Grade = 'green' | 'blue' | 'red' | 'jump' | 'black' | 'double';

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
}

const RAD = Math.PI / 180;
/** Distance down the hill from the top clearing to the bottom one. */
const DROP_Z = 680;
const TOP: Pad = { x: 0, z: 0, r: 19, blend: 20 };
const BOTTOM: Pad = { x: 0, z: DROP_Z, r: 23, blend: 22 };
const HILL: TerrainParams = { seed: 137, slope: 0.18, bigAmp: 1.6, bigLen: 160, detailAmp: 0.35, valley: 0.00004, pads: [TOP, BOTTOM] };

/**
 * Lay a trail from the top clearing to the bottom one. `fan` is the direction it leaves and arrives
 * from (degrees, + = the side of +X), `lane` where its own section begins. Smoothing the corners moves
 * the far end a little, so the last leg is re-aimed until it lands where it should.
 */
interface Line extends Omit<TrackOptions, 'terrain'> {
  fan: number;
  lane: number;
  laneZ?: number;
  /** Radius of the corners that join the trail to the clearings. */
  radius?: number;
  /** Natural snaking on the joining straights. */
  wander?: number;
  /** Features on the first and last straights. */
  first?: [number, Feature][];
  last?: [number, Feature][];
}

function lay(line: Line, body: (b: TrackBuilder) => void): Track {
  const { fan, lane, laneZ = 105, radius = 24, wander = 0, first = [], last = [] } = line;
  const a = fan * RAD;
  const end = { x: BOTTOM.x + Math.sin(a) * 13, z: BOTTOM.z - Math.cos(a) * 13 };
  let ax = end.x;
  let az = end.z;
  let track: Track | null = null;
  for (let pass = 0; pass < 4; pass++) {
    const b = new TrackBuilder({ ...line, terrain: HILL, origin: { x: TOP.x + Math.sin(a) * 9, z: TOP.z + Math.cos(a) * 9, heading: a }, leadIn: 1, runOut: 5 });
    b.forest(0.3);
    b.connect(lane, laneZ, 0, radius, 1, first, wander);
    body(b);
    b.forest(0.5).connect(ax, az, -a, radius, 1, last, wander);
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

function green(): Track {
  return lay({ fan: -66, lane: -225, halfWidth: 1.7, blendWidth: 5, chatter: 0.003, wander: 1 / 70, first: [[70, rollers(3, 11, 0.2)]], last: [[40, rollers(3, 12, 0.2)]] }, (b) => {
    b.checkpoint();
    b.forest(0.35).turn(42, 30, 0.7);
    run(b, 16, rollers(3, 10, 0.2));
    b.turn(-84, 28, 0.7).straight(30).checkpoint();
    b.forest(0.8).turn(84, 28, 0.7);
    run(b, 16, rollers(2, 11, 0.24));
    b.turn(-84, 28, 0.7).checkpoint();
    b.straight(34).turn(84, 28, 0.7).forest(0.4);
    run(b, 16, table(0.4, 12, 3, 12));
    b.turn(-84, 28, 0.7).straight(26).checkpoint();
    b.turn(84, 28, 0.7).straight(20).turn(-42, 30, 0.7);
  });
}

function blue(): Track {
  return lay({ fan: -34, lane: -135, halfWidth: 1.4, blendWidth: 5, chatter: 0.005, wander: 1 / 60, first: [[50, rollers(3, 9, 0.3)]], last: [[30, table(0.5, 15, 3, 16)], [80, rollers(3, 9, 0.3)]] }, (b) => {
    b.checkpoint();
    b.forest(0.6).turn(45, 20, 0.9);
    run(b, 12, rollers(4, 9, 0.28));
    b.turn(-90, 19, 1).forest(1).straight(14).turn(85, 18, 1).checkpoint();
    run(b, 14, table(0.5, 15, 3, 16));
    b.turn(-80, 18, 1).straight(22).turn(85, 19, 1).forest(0.5);
    run(b, 14, table(0.7, 16, 4, 17));
    b.turn(-90, 18, 1).checkpoint();
    run(b, 14, drop(0.45, 9));
    b.turn(85, 18, 1).forest(0.9);
    run(b, 12, rollers(3, 9, 0.35));
    b.turn(-80, 19, 1).checkpoint();
    run(b, 14, table(0.6, 16, 3.5, 17));
    b.turn(85, 19, 1).straight(24).turn(-45, 20, 0.9);
  });
}

/** The jump line proper runs down the middle of the hill, in sight of the other trails. */
function jumps(): Track {
  return lay({ fan: 0, lane: -46, laneZ: 82, radius: 27, halfWidth: 2.1, blendWidth: 6, chatter: 0.002, last: [[16, booter(2.6, 8, 22)]] }, (b) => layJumpLine(b, false));
}

function flow(): Track {
  return lay({ fan: 34, lane: 130, halfWidth: 1.35, blendWidth: 5, chatter: 0.006, wander: 1 / 60, first: [[34, rollers(3, 9, 0.4)], [76, table(0.8, 18, 4, 18)]], last: [[24, table(0.9, 18, 4.5, 18)], [70, rollers(3, 9, 0.4)]] }, (b) => {
    b.checkpoint();
    b.forest(1).turn(-45, 18, 1);
    run(b, 12, rollers(3, 9, 0.45));
    b.turn(95, 17, 1);
    run(b, 14, table(0.9, 18, 4.5, 18));
    b.turn(-100, 17, 1).checkpoint();
    b.straight(12).turn(95, 16, 1).forest(0.55);
    run(b, 14, booter(1.5, 5, 18));
    b.turn(-90, 18, 1).checkpoint();
    run(b, 14, drop(0.7, 10));
    b.turn(90, 17, 1).forest(1);
    run(b, 12, rollers(4, 8, 0.45));
    b.turn(-95, 16, 1).checkpoint();
    run(b, 14, table(1, 18, 5, 18));
    b.turn(95, 17, 1).straight(16).turn(-50, 20, 1);
  });
}

function black(): Track {
  return lay({ fan: 66, lane: 235, radius: 20, halfWidth: 0.85, blendWidth: 5, chatter: 0.018, wander: 1 / 34, first: [[60, steps(3, 0.3, 4)], [120, drop(0.8, 9)]], last: [[40, drop(1, 9)], [90, rollers(3, 8, 0.4)]] }, (b) => {
    b.checkpoint();
    b.forest(1).width(0.8).surface('roots').rough(0.04).straight(40, [], 1 / 24);
    b.rough(0).surface('hardpack').turn(-50, 14, 0.6);
    run(b, 14, drop(0.9, 9), drop(1.2, 10, true));
    b.checkpoint();
    b.turn(95, 13, 0.7).width(0.9).surface('rock').rough(0.08).straight(44, [], 1 / 44);
    b.rough(0).surface('loose').turn(-90, 13, 0.7).checkpoint();
    run(b, 12, steps(4, 0.34, 4));
    b.width(0.8).turn(90, 12, 0.8);
    run(b, 12, roll(1.7, 7, 36));
    b.surface('roots').rough(0.045).straight(30, [], 1 / 34).checkpoint();
    b.rough(0).surface('hardpack').turn(-95, 13, 0.8).width(1.1);
    run(b, 16, drop(1.5, 11), table(1.3, 24, 5, 24));
    b.turn(50, 15, 0.7).checkpoint();
    b.width(0.9).surface('rock').rough(0.09).straight(34, [], 1 / 44).rough(0).surface('hardpack');
    b.turn(-50, 14, 0.7).straight(30, [[8, drop(1.1, 9)]]).turn(50, 15, 0.7);
  });
}

/** Graded gravel, wide enough for the truck, swinging round the outside of the trails. */
function uplift(): Track {
  return lay({ fan: 104, lane: 320, laneZ: 120, radius: 26, halfWidth: 2.7, blendWidth: 7, chatter: 0.004 }, (b) => {
    b.forest(0.35).surface('loose').straight(60).turn(-14, 90, 0.05).straight(60).turn(28, 90, 0.05).straight(90).turn(-28, 90, 0.05).straight(60).turn(14, 90, 0.05);
  });
}

/** Where trails cross or brush past, grade the later one in the list to meet the earlier. */
function levelCrossings(tracks: Track[]): void {
  const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
  const L = { s: 0, t: 0, d: 0 };
  tracks.forEach((b, i) => {
    for (const a of tracks.slice(0, i)) {
      let best: { s: number; d: number; to: number } | null = null;
      for (let s = 0; s <= b.length; s += 0.5) {
        b.pointAt(s, p);
        const close = a.locate(p.x, p.z, L) && L.d < a.widthAt(L.s) + b.widthAt(s) + 1;
        if (close && (!best || L.d < best.d)) best = { s, d: L.d, to: a.elevAt(L.s) };
        else if (!close && best) {
          b.grade(best.s, best.to - b.elevAt(best.s));
          best = null;
        }
      }
      // A stretch still close at the very end is a shared clearing, which is level already.
    }
  });
}

export function buildCentre(): Centre {
  const trails: CentreTrail[] = [
    { name: 'Buttercup', difficulty: 'Green', grade: 'green', track: green() },
    { name: 'Kingfisher', difficulty: 'Blue', grade: 'blue', track: blue() },
    { name: 'Airmail', difficulty: 'Red jump line', grade: 'jump', track: jumps() },
    { name: 'Fox Run', difficulty: 'Red', grade: 'red', track: flow() },
    { name: 'Old Nick', difficulty: 'Black diamond', grade: 'black', track: black() },
  ];
  const road = uplift();
  // The jump line is built to the inch, so everything else gives way to it.
  const [buttercup, kingfisher, airmail, foxRun, oldNick] = trails.map((t) => t.track);
  levelCrossings([airmail, foxRun, kingfisher, buttercup, oldNick, road]);
  return { trails, road, top: TOP, bottom: BOTTOM };
}
