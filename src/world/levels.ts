import { type Track, TrackBuilder, dip, drop, gap, roll, rollers, steps, table } from './track';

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
  /** Two tints for the bushes in the undergrowth. */
  scrub: [number, number];
  /** 1 to stand crags and dead snags on the hillside, 0 for none. */
  outcrops: number;
  farMountains: number;
  snow: number;
}

export interface LevelDef {
  id: string;
  name: string;
  difficulty: string;
  grade: 'flow' | 'black' | 'double';
  description: string;
  /** Medal times in seconds: gold, silver, bronze. */
  medals: [number, number, number];
  theme: Theme;
  seed: number;
  build: () => Track;
}

/** Flow trail: wide, smooth and fast, all berms, rollers and jumps you can roll. */
function bluebell(): Track {
  const b = new TrackBuilder({
    terrain: { seed: 29, slope: 0.17, bigAmp: 2.2, bigLen: 130, detailAmp: 0.4, valley: 0.00012 },
    halfWidth: 1.25,
    blendWidth: 5,
    chatter: 0.006,
  });
  b.forest(0.5).width(1.6).straight(40);
  b.straight(40, [[8, rollers(3, 9, 0.35)]]);
  b.forest(1).width(1.3).turn(60, 20, 1).straight(12).turn(-110, 17, 1);
  b.straight(44, [[8, table(0.8, 18, 4, 20)]]);
  b.checkpoint();
  b.turn(100, 16, 1).straight(10).turn(-90, 16, 1);
  b.straight(50, [[6, rollers(4, 8, 0.4)]]);
  b.turn(70, 18, 1);
  b.straight(34, [[8, drop(0.6, 9)]]);
  b.checkpoint();
  b.forest(0.55).turn(-80, 20, 1).straight(8).turn(85, 17, 1);
  b.straight(76, [
    [8, table(0.8, 18, 4.5, 20)],
    [46, table(0.9, 18, 5, 20)],
  ]);
  b.turn(-105, 17, 1);
  b.checkpoint();
  b.forest(1).straight(46, [[6, rollers(3, 10, 0.5)]]);
  b.turn(95, 16, 1).straight(10).turn(-75, 19, 1);
  b.straight(36, [[8, drop(0.8, 10)]]);
  b.turn(60, 22, 0.9);
  b.checkpoint();
  // Home straight.
  b.forest(0.45).width(1.7).turn(-45, 26, 0.9);
  b.straight(90, [
    [10, table(0.9, 18, 5.5, 20)],
    [54, rollers(3, 9, 0.4)],
  ]);
  return b.build();
}

/** Hand-cut forest singletrack: roots, tight trees, rock, with a few built jumps between. */
function pinewood(): Track {
  const b = new TrackBuilder({
    terrain: { seed: 11, slope: 0.21, bigAmp: 2.6, bigLen: 120, detailAmp: 0.45, valley: 0.00015 },
    halfWidth: 0.75,
    blendWidth: 5,
    chatter: 0.018,
  });
  b.forest(0.6).width(1.1).straight(34, [], 1 / 50);
  // Straight into the trees and onto roots.
  b.forest(1).width(0.65).surface('roots').rough(0.04);
  b.straight(46, [], 1 / 17);
  b.turn(58, 14, 0.35).straight(20, [], 1 / 34);
  b.rough(0).surface('hardpack').turn(-96, 12, 0.7);
  b.straight(30, [[8, drop(0.8, 9)]]);
  b.checkpoint();
  // First rock garden, pinched between boulders.
  b.width(0.85).surface('rock').rough(0.07);
  b.straight(38, [], 1 / 50);
  b.rough(0).surface('hardpack').turn(72, 14, 0.6);
  b.width(0.7).straight(15);
  b.width(0.72).straight(26, [], 1 / 32);
  b.turn(-64, 13, 0.5);
  // Two drops back to back.
  b.width(0.95).straight(56, [
    [7, drop(1.0, 9)],
    [31, drop(1.3, 10, true)],
  ]);
  b.checkpoint();
  // Off-camber rooty traverse.
  b.width(0.7).surface('roots').rough(0.045).camber(-0.09);
  b.turn(52, 20, 0).straight(48, [], 1 / 34);
  b.camber(0).rough(0).surface('loose');
  // Sweeping switchbacks.
  b.turn(-128, 10, 0.8).straight(17).turn(122, 10, 0.8).straight(14).turn(-92, 11, 0.8);
  b.surface('hardpack').width(1.5);
  b.straight(66, [
    [8, table(1.1, 24, 4.5, 24)],
    [38, table(1.3, 25, 5, 25)],
  ]);
  b.checkpoint();
  // Rock roll into a second, bigger garden.
  b.width(0.8).turn(64, 14, 0.6);
  b.straight(26, [[5, roll(1.6, 7, 36)]]);
  b.surface('rock').rough(0.09).straight(44, [], 1 / 44);
  b.rough(0).surface('hardpack').turn(48, 16, 0.5);
  b.width(0.75).straight(38, [[6, steps(4, 0.32, 4)]]);
  b.turn(-110, 11, 0.8);
  b.surface('roots').rough(0.04).straight(42, [], 1 / 30);
  b.checkpoint();
  // Last pitch: drop, hip, sprint.
  b.rough(0).surface('hardpack').width(1.0).turn(84, 14, 0.8);
  b.straight(40, [[9, drop(1.5, 11)]]);
  b.turn(-45, 20, 0.7);
  b.forest(0.45).width(1.6);
  b.straight(78, [
    [10, table(1.5, 26, 6, 26)],
    [48, rollers(2, 8, 0.45)],
  ]);
  return b.build();
}

/** Race track: exposed ridge, steep natural rock, then the woods. */
function blackRidge(): Track {
  const b = new TrackBuilder({
    terrain: { seed: 53, slope: 0.33, bigAmp: 3.4, bigLen: 110, detailAmp: 0.6, valley: -0.0002 },
    halfWidth: 0.8,
    blendWidth: 5,
    chatter: 0.026,
  });
  // Open ridge, loose over hard, straight into slabs.
  b.forest(0.35).width(1.2).surface('loose');
  b.straight(40, [[20, drop(1.0, 9, true)]], 1 / 60);
  b.width(0.85).turn(58, 16, 0.3);
  b.surface('rock').rough(0.11).straight(54, [], 1 / 40);
  b.rough(0).surface('loose').turn(-118, 11, 0.6);
  b.checkpoint();
  // Staircase, then a roll you cannot see down.
  b.width(0.8).straight(60, [
    [5, steps(5, 0.42, 4)],
    [32, roll(2.3, 8, 41)],
  ]);
  b.turn(82, 13, 0.5);
  b.surface('rock').rough(0.12).width(0.9).straight(40, [], 1 / 38);
  b.rough(0).surface('loose');
  // Three drops, each bigger than the last.
  b.width(1.0).turn(-60, 15, 0.6);
  b.straight(92, [
    [6, drop(1.1, 8, true)],
    [34, drop(1.5, 10, true)],
    [64, drop(1.9, 12, true)],
  ]);
  b.checkpoint();
  // Into the dark: off-camber roots between trunks.
  b.forest(1).width(0.85).surface('loose').straight(14);
  b.width(0.8).turn(66, 20, 0.45);
  b.width(0.75).straight(10).surface('roots').rough(0.04).camber(0.06).straight(50, [], 1 / 44);
  b.camber(0).rough(0).surface('loose').turn(-134, 10, 0.8);
  b.straight(18).turn(126, 10, 0.8).straight(15).turn(-116, 10, 0.8);
  b.width(0.8).straight(12).bridge(17, 2.4, 0.65);
  b.checkpoint();
  // The gap, compression, straight into the steepest garden.
  b.surface('hardpack').width(1.3).turn(46, 20, 0.7);
  b.straight(64, [
    [12, gap(1.4, 24, 4.5, 1.2, 27)],
    [45, dip(0.5, 12)],
  ]);
  b.width(0.9).surface('rock').rough(0.12).turn(34, 21, 0).straight(52, [], 1 / 38);
  b.rough(0).surface('loose').turn(-88, 13, 0.7);
  b.checkpoint();
  b.width(0.7).surface('roots').rough(0.045).straight(36, [[8, steps(4, 0.36, 4.5)]], 1 / 32);
  b.rough(0).surface('loose').width(0.9).turn(104, 12, 0.8);
  b.straight(54, [[8, drop(2.2, 13, true)]]);
  b.width(1.3).turn(-50, 28, 1);
  // Out of the woods and into the arena.
  b.forest(0.45).surface('hardpack').width(1.6);
  b.straight(84, [
    [12, table(1.7, 26, 6.5, 28)],
    [52, drop(1.4, 11)],
  ]);
  return b.build();
}

export const LEVELS: LevelDef[] = [
  {
    id: 'bluebell',
    name: 'Bluebell Run',
    difficulty: 'Red / blue flow',
    grade: 'flow',
    description: 'A smooth, fast flow trail through summer woods. Big berms, rollers, friendly jumps and two small drops. No rock gardens, no roots.',
    medals: [68, 78, 94],
    seed: 3,
    theme: {
      skyTop: 0x2a74c9,
      skyHorizon: 0xd3e8f2,
      clouds: 0.34,
      fog: 0xbcd6dc,
      haze: 0.0036,
      sunColor: 0xfff4dc,
      sunIntensity: 6.2,
      sunDir: [0.3, 0.68, 0.5],
      ambient: 1.45,
      exposure: 1.2,
      dirt: 0xeac49a,
      litter: 0xd2c29a,
      turf: 0xc2da8c,
      rock: 0xc4c4be,
      dust: 0xa8895f,
      grassiness: 0.95,
      stoniness: 0,
      grassTint: 0xaac47e,
      hillForest: 0.85,
      speciesMix: 0.6,
      foliage: [0xaccc94, 0xe4eca4],
      rockDensity: 0.04,
      scrub: [0x7fa04a, 0xb4c862],
      outcrops: 0,
      farMountains: 0x52708a,
      snow: 0.25,
    },
    build: bluebell,
  },
  {
    id: 'pinewood',
    name: 'Pinewood Flow',
    difficulty: 'Black',
    grade: 'black',
    description: 'Hand-cut singletrack through old pines. Roots, two rock gardens and a run of drops, with sweeping corners and built jumps to catch your breath on.',
    medals: [94, 108, 126],
    seed: 1,
    theme: {
      skyTop: 0x2f6db8,
      skyHorizon: 0xc6dcea,
      clouds: 0.42,
      fog: 0xb4cbd8,
      haze: 0.0048,
      sunColor: 0xfff0d8,
      sunIntensity: 6,
      sunDir: [0.42, 0.56, 0.62],
      ambient: 1.35,
      exposure: 1.2,
      dirt: 0xe0c09c,
      litter: 0xd8c0a0,
      turf: 0xc4d096,
      rock: 0xc4c4be,
      dust: 0x9a846a,
      grassiness: 0.88,
      stoniness: 0.15,
      grassTint: 0xb4bc88,
      hillForest: 0.8,
      speciesMix: 0.62,
      foliage: [0xb4bca0, 0xdcdcaa],
      rockDensity: 0.4,
      scrub: [0x5f7c40, 0x93a456],
      outcrops: 0,
      farMountains: 0x4c6070,
      snow: 0.35,
    },
    build: pinewood,
  },
  {
    id: 'blackridge',
    name: 'Black Ridge',
    difficulty: 'Double black',
    grade: 'double',
    description: 'Off an exposed ridge and straight down. Rock steps, blind rolls, three stacked drops, off-camber roots and a gap you have to commit to.',
    medals: [96, 110, 130],
    seed: 2,
    theme: {
      skyTop: 0x3a5f96,
      skyHorizon: 0xf0cfa4,
      clouds: 0.58,
      fog: 0xd9b999,
      haze: 0.004,
      sunColor: 0xffc68c,
      sunIntensity: 6.4,
      sunDir: [-0.55, 0.34, 0.62],
      ambient: 1.25,
      exposure: 0.95,
      dirt: 0xd8ccba,
      litter: 0xb4aa94,
      turf: 0xe0d0a0,
      rock: 0xb8b2ac,
      dust: 0xa08c76,
      grassiness: 0.62,
      stoniness: 0.75,
      grassTint: 0xd6c492,
      hillForest: 0.6,
      speciesMix: 0.85,
      foliage: [0xa8b488, 0xe6d79a],
      rockDensity: 1.8,
      // Heather and dry bracken.
      scrub: [0x8a5a78, 0xc09a4c],
      outcrops: 1,
      farMountains: 0x625c66,
      snow: 0.6,
    },
    build: blackRidge,
  },
];
