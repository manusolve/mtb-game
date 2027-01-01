import { ACCESSORIES, type Build, FORKS, SHOCKS, TYRES, bikeById, defaultBuild } from './catalog';

export interface SuspensionSpec {
  travel: number;
  sag: number;
  progression: number;
  comp: number;
  reb: number;
}

/** Everything the simulation needs to know about a built bike. SI units, bike frame at the BB. */
export interface BikeSpec {
  mass: number;
  wheelFront: number;
  wheelRear: number;
  wheelbase: number;
  /** Radians. */
  head: number;
  rearAxle: { y: number; z: number };
  frontAxle: { y: number; z: number };
  forkAxis: { y: number; z: number };
  front: SuspensionSpec;
  rear: SuspensionSpec;
  /** Mechanical trail (m): what makes the steering self-centre. */
  trail: number;
  bb: number;
  /** Axle to fork crown at sag, along the legs. */
  crown: number;
  reach: number;
  stack: number;
  gripHard: number;
  gripSoft: number;
  roll: number;
  pedal: number;
}

/** Fork offset; near enough constant across modern forks. */
export const OFFSET = 0.046;

export function specFor(build: Build): BikeSpec {
  const b = bikeById(build.bike);
  const fork = FORKS.find((f) => f.id === build.fork) ?? FORKS.find((f) => f.id === b.fork)!;
  const shock = b.style === 'hardtail' ? null : (SHOCKS.find((s) => s.id === build.shock) ?? SHOCKS.find((s) => s.id === b.shock)!);
  const tyre = TYRES.find((t) => t.id === build.tyre) ?? TYRES[0];

  // A longer fork than the frame was drawn for props the front up: slacker, taller, longer.
  const extra = fork.travel - b.designFork;
  const head = ((b.head - extra * 48) * Math.PI) / 180;
  const bb = b.bb + extra * 0.32;
  const wheelbase = b.wheelbase + extra * 0.4;
  const drop = (r: number): number => r - bb;
  const rearZ = -Math.sqrt(b.chainstay ** 2 - drop(b.wheelRear) ** 2);
  const mass =
    b.mass + fork.mass + tyre.mass + (shock?.mass ?? 0) + ACCESSORIES.reduce((m, a) => m + (build.accessories.includes(a.id) ? a.mass : 0), 0);
  const axle = { y: drop(b.wheelFront), z: rearZ + wheelbase };
  const d = { y: Math.sin(head), z: -Math.cos(head) };
  const frontSag = fork.travel * (fork.spring === 'coil' ? 0.27 : 0.24);
  // Crown sits a fixed length above the axle at full extension; the head tube runs up from there.
  const crown = fork.travel + (fork.dualCrown ? 0.425 : 0.4) - frontSag;
  const top = crown + 0.13;
  return {
    mass,
    crown,
    wheelFront: b.wheelFront,
    wheelRear: b.wheelRear,
    wheelbase,
    head,
    bb,
    reach: axle.z - OFFSET * d.y + d.z * top,
    stack: axle.y + OFFSET * d.z + d.y * top,
    rearAxle: { y: drop(b.wheelRear), z: rearZ },
    frontAxle: axle,
    forkAxis: d,
    front: { travel: fork.travel, sag: frontSag, progression: fork.progression, comp: fork.comp, reb: fork.reb },
    rear: shock
      ? { travel: b.rearTravel, sag: b.rearTravel * 0.3, progression: b.linkage * 0.6 + shock.progression, comp: shock.comp, reb: shock.reb }
      : // Tyre and frame flex only.
        { travel: b.rearTravel, sag: b.rearTravel * 0.33, progression: 0.3, comp: 700, reb: 700 },
    trail: (b.wheelFront * Math.cos(head) - OFFSET) / Math.sin(head),
    gripHard: tyre.hard,
    gripSoft: tyre.soft,
    roll: tyre.roll,
    pedal: shock ? 1 - (1 - shock.pedal * 0.98) * (b.rearTravel / 0.2) : 1.02,
  };
}

export const DEFAULT_SPEC = specFor(defaultBuild('anvil'));
