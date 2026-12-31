import { type Track, TrackBuilder, dip, drop, gap, kicker, rollers, steps, table } from './track';

export interface Theme {
  skyTop: number;
  skyHorizon: number;
  /** Cloud cover, 0..1. */
  clouds: number;
  fog: number;
  /** Exponential haze density. */
  haze: number;
  sunColor: number;
  sunIntensity: number;
  /** Direction towards the sun. */
  sunDir: [number, number, number];
  ambient: number;
  exposure: number;
  /** Tints for the four ground textures, and airborne dust. */
  dirt: number;
  litter: number;
  turf: number;
  rock: number;
  dust: number;
  grassiness: number;
  stoniness: number;
  grassTint: number;
  /** Tree cover away from the trail. */
  hillForest: number;
  /** Share of spruce; the rest are tall pines. */
  speciesMix: number;
  foliage: [number, number];
  rockDensity: number;
  farMountains: number;
  snow: number;
}

export interface LevelDef {
  id: string;
  name: string;
  difficulty: string;
  grade: 'blue' | 'black';
  description: string;
  /** Medal times in seconds: gold, silver, bronze. */
  medals: [number, number, number];
  theme: Theme;
  seed: number;
  build: () => Track;
}

/** Bike-park jump trail: machine-built, wide, bermed, with sections that each have a rhythm. */
function pinewood(): Track {
  const b = new TrackBuilder({
    terrain: { seed: 11, slope: 0.17, bigAmp: 2.2, bigLen: 150, detailAmp: 0.35, valley: 0.00015 },
    halfWidth: 1.9,
    blendWidth: 8.5,
    chatter: 0.012,
  });
  // Off the ramp, rollers to get moving, first berm.
  b.forest(0.55).straight(58, [[22, rollers(3, 9, 0.5)]], 1 / 90);
  b.forest(1).turn(50, 18);
  // Warm-up tables.
  b.straight(74, [
    [8, table(1.0, 23, 4.5, 22)],
    [42, table(1.2, 24, 5, 23)],
  ]);
  b.turn(-105, 15);
  b.checkpoint();
  // Tight woods: narrower, snaking, roots showing through.
  b.width(1.3).surface('roots').rough(0.02);
  b.straight(62, [], 1 / 26);
  b.rough(0).surface('hardpack').bridge(14, 1.6);
  b.width(1.7).straight(14);
  b.turn(110, 15);
  b.width(1.9).straight(80, [
    [8, drop(0.9, 14)],
    [44, table(1.4, 25, 6, 24)],
  ]);
  b.checkpoint();
  // The snake: five linked berms down the fall line.
  b.turn(-90, 13).turn(82, 12).turn(-86, 12).turn(80, 13).turn(-46, 18);
  // Clearing with the biggest rhythm so far.
  b.forest(0.35).surface('loose');
  b.straight(96, [
    [12, table(1.6, 26, 7, 25)],
    [52, rollers(4, 9, 0.55)],
  ]);
  b.forest(1).surface('hardpack');
  b.turn(-62, 20);
  b.checkpoint();
  b.width(1.5).straight(52, [[12, table(1.2, 24, 5, 23)]]);
  b.turn(118, 14);
  // Pump section into a drop.
  b.straight(76, [
    [4, rollers(5, 8.5, 0.5)],
    [54, drop(1.1, 14)],
  ]);
  b.width(1.3).straight(40, [], 1 / 24);
  b.turn(-100, 15);
  b.width(1.9).straight(66, [
    [10, table(1.3, 25, 5.5, 24)],
    [40, dip(0.45, 14)],
  ]);
  b.turn(74, 26);
  b.checkpoint();
  b.straight(48, [[8, rollers(4, 9, 0.5)]], 1 / 80);
  b.turn(-30, 40);
  // Motorway to the line: three hits in the open.
  b.forest(0.3).width(2.4);
  b.straight(140, [
    [12, table(1.7, 26, 7.5, 26)],
    [54, table(1.9, 27, 8, 26)],
    [102, table(1.3, 24, 6, 24)],
  ]);
  return b.build();
}

/** Race track: open ridge at the top, steep tech in the woods, fast finish. */
function blackRidge(): Track {
  const b = new TrackBuilder({
    terrain: { seed: 53, slope: 0.32, bigAmp: 3.2, bigLen: 140, detailAmp: 0.5, valley: -0.0002 },
    halfWidth: 1.6,
    blendWidth: 7,
    chatter: 0.02,
  });
  // Open ridge: loose, wide, wind-blown, straight down.
  b.forest(0.02).width(2.3).surface('loose');
  b.straight(62, [[30, drop(1.0, 12)]], 1 / 60);
  b.turn(65, 14, 0.4);
  // First rock garden traverses the open face.
  b.width(1.9).surface('rock').rough(0.1);
  b.straight(54, [], 1 / 45);
  b.rough(0).surface('loose');
  b.turn(-135, 10, 0.5);
  b.checkpoint();
  b.straight(54, [
    [8, steps(3, 0.45, 5)],
    [31, drop(1.5, 14)],
  ]);
  b.turn(108, 12, 0.4);
  // Into the trees: off-camber roots, tight and dark.
  b.forest(1).width(1.3).surface('roots').rough(0.045).camber(0.1);
  b.straight(64, [], 1 / 30);
  b.camber(0).rough(0).surface('hardpack');
  b.turn(-78, 13, 0.8);
  b.checkpoint();
  // The gap, then the compression.
  b.width(1.7).straight(72, [
    [12, gap(1.4, 24, 5, 1.2, 26)],
    [50, dip(0.5, 13)],
  ]);
  b.turn(40, 22, 0.6);
  b.width(1.5).surface('rock').rough(0.13);
  b.straight(62, [], 1 / 45);
  b.rough(0).surface('loose');
  b.turn(65, 12, 0.5);
  b.checkpoint();
  b.straight(44, [[9, drop(2.0, 16)]]);
  b.turn(-128, 10, 0.7);
  b.surface('hardpack').bridge(16, 2.2, 1.0);
  b.straight(48, [[6, rollers(4, 9, 0.55)]]);
  b.turn(100, 11, 0.7);
  b.checkpoint();
  // Switchbacks down the steepest pitch.
  b.width(1.3).surface('roots').rough(0.03);
  b.straight(34, [[6, steps(4, 0.35, 4.5)]]);
  b.rough(0).surface('loose').turn(-120, 8, 0.6).straight(24).turn(118, 8, 0.6);
  b.surface('hardpack').width(1.7).straight(46, [[12, kicker(1.0, 20)]]);
  b.turn(-32, 22, 0.6);
  b.checkpoint();
  // Out of the woods into the arena.
  b.forest(0.12).width(2.3);
  b.straight(100, [
    [14, table(1.8, 26, 7, 28)],
    [62, drop(1.2, 12)],
  ]);
  return b.build();
}

export const LEVELS: LevelDef[] = [
  {
    id: 'pinewood',
    name: 'Pinewood Flow',
    difficulty: 'Blue',
    grade: 'blue',
    description: 'A bike-park flow line through tall pines. Linked berms, roller sets you can pump for speed, two jump lines and a big table before the finish.',
    medals: [84, 94, 110],
    seed: 1,
    theme: {
      skyTop: 0x2f6db8,
      skyHorizon: 0xc6dcea,
      clouds: 0.42,
      fog: 0xb4cbd8,
      haze: 0.0042,
      sunColor: 0xfff0d8,
      sunIntensity: 4.4,
      sunDir: [0.5, 0.72, -0.35],
      ambient: 0.75,
      exposure: 0.95,
      dirt: 0xc9a27c,
      litter: 0xd8c0a0,
      turf: 0xc4d096,
      rock: 0xc4c4be,
      dust: 0xb59a7a,
      grassiness: 0.72,
      stoniness: 0.15,
      grassTint: 0xb9cc86,
      hillForest: 0.8,
      speciesMix: 0.62,
      foliage: [0xa9c08e, 0xe2e8a8],
      rockDensity: 0.4,
      farMountains: 0x55708a,
      snow: 0.35,
    },
    build: pinewood,
  },
  {
    id: 'blackridge',
    name: 'Black Ridge',
    difficulty: 'Double black',
    grade: 'black',
    description: 'A race track on an open ridge. Loose chutes, two rock gardens, off-camber roots, rock steps, a two-metre drop and a gap you have to commit to.',
    medals: [80, 92, 110],
    seed: 2,
    theme: {
      skyTop: 0x3a5f96,
      skyHorizon: 0xf0cfa4,
      clouds: 0.58,
      fog: 0xd9b999,
      haze: 0.0036,
      sunColor: 0xffc68c,
      sunIntensity: 4.6,
      sunDir: [-0.66, 0.4, -0.45],
      ambient: 0.7,
      exposure: 0.95,
      dirt: 0xb8a088,
      litter: 0xc8b090,
      turf: 0xd8c48c,
      rock: 0xb8b2ac,
      dust: 0xb8a48c,
      grassiness: 0.62,
      stoniness: 0.75,
      grassTint: 0xe6cf92,
      hillForest: 0.25,
      speciesMix: 0.85,
      foliage: [0xa8b488, 0xe6d79a],
      rockDensity: 1.5,
      farMountains: 0x6d6a80,
      snow: 0.6,
    },
    build: blackRidge,
  },
];
