/** Reads a crash off the ragdoll: what hit, how hard, and what that does to a person. */
import type { CrashReason } from './bike';
import { J } from './pose';

export interface Injury {
  part: string;
  harm: string;
  /** 1 bruised, 2 hurt, 3 broken. */
  level: 1 | 2 | 3;
}

interface Region {
  joints: number[];
  part: string;
  /** Impact speeds (m/s) at which each level starts, and what to call it. */
  grades: [number, string][];
}

const both = (l: number): number[] => [l, l + 1];
const limb = (part: string, joint: number, grades: Region['grades']): Region[] =>
  both(joint).map((j, i) => ({ joints: [j], part: `${i ? 'Right' : 'Left'} ${part}`, grades }));

const REGIONS: Region[] = [
  { joints: [J.head], part: 'Head', grades: [[4, 'knock, helmet scuffed'], [6.5, 'concussion'], [10, 'serious concussion, helmet split']] },
  { joints: [J.chest], part: 'Ribs', grades: [[4, 'bruised'], [6, 'cracked'], [8.5, 'broken']] },
  { joints: [J.hip], part: 'Pelvis', grades: [[4.5, 'bruised'], [7, 'badly bruised'], [10, 'fractured']] },
  ...limb('shoulder', J.shL, [[4, 'bruised'], [6, 'separated'], [8, 'broken collarbone']]),
  ...limb('elbow', J.elL, [[4, 'grazed'], [6.5, 'badly cut'], [9, 'broken']]),
  ...limb('wrist', J.haL, [[4, 'jarred'], [6, 'sprained'], [8, 'broken']]),
  ...limb('thigh', J.thL, [[5, 'dead leg'], [8, 'torn muscle'], [11, 'broken femur']]),
  ...limb('knee', J.knL, [[4, 'grazed'], [6.5, 'twisted'], [9, 'torn ligament']]),
  ...limb('ankle', J.foL, [[4.5, 'jarred'], [6.5, 'sprained'], [9, 'broken']]),
];

/** Worst first. Empty when the rider simply gets up. */
export function injuries(impacts: ArrayLike<number>, scraped: ArrayLike<number>, reason: CrashReason | null, limit = 6): Injury[] {
  const out: (Injury & { speed: number })[] = [];
  for (const r of REGIONS) {
    let speed = Math.max(...r.joints.map((j) => impacts[j]));
    // A flat landing goes up through the feet before anything else touches.
    if (reason === 'impact' && r.part.endsWith('ankle')) speed = Math.max(speed, 6.6);
    let level = 0;
    r.grades.forEach(([at], i) => {
      if (speed >= at) level = i + 1;
    });
    if (level) out.push({ part: r.part, harm: r.grades[level - 1][1], level: level as 1 | 2 | 3, speed });
  }
  let rash = 0;
  for (let i = 0; i < scraped.length; i++) rash = Math.max(rash, scraped[i]);
  if (rash > 1.5) out.push({ part: 'Skin', harm: rash > 6 ? 'heavy road rash' : 'grazes', level: rash > 6 ? 2 : 1, speed: 0 });
  return out
    .sort((a, b) => b.level - a.level || b.speed - a.speed)
    .slice(0, limit)
    .map(({ part, harm, level }) => ({ part, harm, level }));
}
