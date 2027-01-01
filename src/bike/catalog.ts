/** Bikes, suspension, tyres, accessories and paint. Pure data: physics and rendering both read it. */

export type BikeStyle = 'dh' | 'enduro' | 'trail' | 'hardtail';

export interface BikeDef {
  id: string;
  name: string;
  kind: string;
  blurb: string;
  style: BikeStyle;
  /** Head angle in degrees with the design fork fitted. */
  head: number;
  chainstay: number;
  wheelbase: number;
  /** Bottom bracket height with rider aboard. */
  bb: number;
  wheelFront: number;
  wheelRear: number;
  rearTravel: number;
  /** Fork travel the frame was drawn around, and the most it is rated for. */
  designFork: number;
  maxFork: number;
  dualCrown: boolean;
  /** Without fork, shock, tyres and accessories. */
  mass: number;
  /** How strongly the linkage ramps up through its travel. */
  linkage: number;
  paint: Partial<Paint>;
  fork: string;
  shock: string;
  tyre: string;
}

const W29 = 0.372;
const W275 = 0.354;

export interface ForkDef {
  id: string;
  name: string;
  /** The real product this one is modelled on. */
  after: string;
  blurb: string;
  travel: number;
  dualCrown: boolean;
  /** Stanchion diameter (mm). */
  tube: number;
  mass: number;
  spring: 'air' | 'coil';
  progression: number;
  comp: number;
  reb: number;
}

export interface ShockDef {
  id: string;
  name: string;
  after: string;
  blurb: string;
  spring: 'air' | 'coil';
  mass: number;
  progression: number;
  comp: number;
  reb: number;
  /** Share of pedalling power that survives suspension bob at full travel. */
  pedal: number;
}

export interface TyreDef {
  id: string;
  name: string;
  blurb: string;
  mass: number;
  /** Grip multipliers per surface family, and rolling resistance multiplier. */
  hard: number;
  soft: number;
  roll: number;
}

export const FORKS: ForkDef[] = [
  { id: 'f40', name: 'Forge 40', after: 'Fox 40', blurb: 'Stiff 40 mm legs and heavy damping. Shrugs off big hits.', travel: 0.203, dualCrown: true, tube: 40, mass: 2.75, spring: 'air', progression: 0.6, comp: 520, reb: 990 },
  { id: 'bx38', name: 'Brawler 38', after: 'RockShox BoXXer', blurb: 'Lighter dual crown, supple off the top.', travel: 0.2, dualCrown: true, tube: 38, mass: 2.62, spring: 'air', progression: 0.5, comp: 440, reb: 920 },
  { id: 'dh38c', name: 'Norr DH38 Coil', after: 'Öhlins DH38 (coil)', blurb: 'Coil sprung. Most grip on chatter, least ramp-up at the end.', travel: 0.2, dualCrown: true, tube: 38, mass: 3.1, spring: 'coil', progression: 0.12, comp: 500, reb: 980 },
  { id: 'e38', name: 'Forge 38', after: 'Fox 38', blurb: 'The enduro standard: 170 mm on one stout crown.', travel: 0.17, dualCrown: false, tube: 38, mass: 2.18, spring: 'air', progression: 0.7, comp: 470, reb: 940 },
  { id: 'z38', name: 'Brawler Z', after: 'RockShox ZEB', blurb: '180 mm single crown. Slackens the bike and lifts the front.', travel: 0.18, dualCrown: false, tube: 38, mass: 2.25, spring: 'air', progression: 0.6, comp: 430, reb: 920 },
  { id: 't36', name: 'Forge 36', after: 'Fox 36', blurb: '150 mm. Light, precise and quickly used up on drops.', travel: 0.15, dualCrown: false, tube: 36, mass: 1.95, spring: 'air', progression: 0.85, comp: 450, reb: 930 },
];

export const SHOCKS: ShockDef[] = [
  { id: 'dhx', name: 'Forge DHX Coil', after: 'Fox DHX2', blurb: 'Linear and calm. Tracks the ground through rock gardens.', spring: 'coil', mass: 0.95, progression: 0.05, comp: 580, reb: 1360, pedal: 0.9 },
  { id: 'ttx', name: 'Norr TTX Coil', after: 'Öhlins TTX22', blurb: 'Firm low-speed damping. Holds you up in berms and on lips.', spring: 'coil', mass: 0.9, progression: 0.08, comp: 720, reb: 1470, pedal: 0.95 },
  { id: 'x2', name: 'Forge X2 Air', after: 'Fox Float X2', blurb: 'Ramps up hard at the end. Poppy off jumps, hard to bottom.', spring: 'air', mass: 0.68, progression: 0.75, comp: 540, reb: 1230, pedal: 0.95 },
  { id: 'viv', name: 'Brawler Vivid Air', after: 'RockShox Vivid', blurb: 'Big air can that feels close to a coil, with some ramp.', spring: 'air', mass: 0.73, progression: 0.42, comp: 550, reb: 1300, pedal: 0.92 },
  { id: 'slx', name: 'Brawler Deluxe', after: 'RockShox Super Deluxe', blurb: 'Light trail shock. Pedals best, overwhelmed first.', spring: 'air', mass: 0.5, progression: 0.6, comp: 420, reb: 1040, pedal: 1 },
];

export const TYRES: TyreDef[] = [
  { id: 'all', name: 'Gravity', blurb: 'Tall square knobs. Good everywhere.', mass: 2.5, hard: 1, soft: 1, roll: 1 },
  { id: 'soft', name: 'Mud spike', blurb: 'Digs into loose dirt and forest floor. Squirms on rock, rolls slowly.', mass: 2.6, hard: 0.9, soft: 1.17, roll: 1.3 },
  { id: 'fast', name: 'Semi-slick', blurb: 'Fast on hardpack. Little to hold you on loose ground or roots.', mass: 1.9, hard: 1.03, soft: 0.84, roll: 0.62 },
];

export const ACCESSORIES = [
  { id: 'plate', name: 'Number plate', mass: 0.05 },
  { id: 'guardF', name: 'Front mudguard', mass: 0.08 },
  { id: 'guardR', name: 'Rear mudguard', mass: 0.12 },
  { id: 'chainguide', name: 'Chain guide and bash guard', mass: 0.15 },
  { id: 'bottle', name: 'Bottle and cage', mass: 0.7 },
  { id: 'toolstrap', name: 'Strapped tube and tools', mass: 0.4 },
  { id: 'light', name: 'Bar light', mass: 0.2 },
  { id: 'camera', name: 'Helmet camera', mass: 0.15 },
  { id: 'neck', name: 'Neck brace', mass: 0.6 },
  { id: 'knees', name: 'Outer knee guards', mass: 0.5 },
] as const;
export type AccessoryId = (typeof ACCESSORIES)[number]['id'];

/** Every separately painted part, grouped as shown in the garage. */
export const PAINT_GROUPS = [
  { name: 'Frame', parts: [['frame', 'Front triangle'], ['swingarm', 'Rear triangle'], ['link', 'Linkage'], ['decal', 'Frame lettering'], ['seatpost', 'Seatpost'], ['saddle', 'Saddle']] },
  { name: 'Suspension', parts: [['lowers', 'Fork lowers'], ['stanchion', 'Fork stanchions'], ['crown', 'Fork crown'], ['spring', 'Shock spring or air can'], ['shock', 'Shock body']] },
  { name: 'Cockpit', parts: [['bars', 'Handlebar'], ['stem', 'Stem'], ['grips', 'Grips'], ['levers', 'Brake levers'], ['hoses', 'Brake hoses']] },
  { name: 'Wheels', parts: [['rimF', 'Front rim'], ['rimR', 'Rear rim'], ['hubs', 'Hubs'], ['spokes', 'Spokes'], ['tyres', 'Tyres'], ['rotors', 'Brake rotors'], ['calipers', 'Brake calipers']] },
  { name: 'Drivetrain', parts: [['cranks', 'Cranks'], ['ring', 'Chainring'], ['chain', 'Chain'], ['cassette', 'Cassette'], ['mech', 'Derailleur'], ['pedals', 'Pedals']] },
  { name: 'Accessories', parts: [['guards', 'Mudguards'], ['plate', 'Number plate'], ['number', 'Number'], ['bash', 'Bash guard'], ['bottle', 'Bottle'], ['strap', 'Tool strap'], ['light', 'Light and camera'], ['brace', 'Neck brace and knee guards']] },
  { name: 'Rider', parts: [['helmet', 'Helmet'], ['helmetTrim', 'Helmet lower'], ['peak', 'Helmet peak'], ['lens', 'Goggle lens'], ['jersey', 'Jersey'], ['jerseyTrim', 'Jersey lower'], ['jerseyBand', 'Jersey band'], ['pants', 'Trousers'], ['pantsTrim', 'Trouser stripe'], ['gloves', 'Gloves'], ['shoes', 'Shoes']] },
] as const;

export type PartId = (typeof PAINT_GROUPS)[number]['parts'][number][0];
export type Paint = Record<PartId, string>;

export const BASE_PAINT: Paint = {
  frame: '#2f4a3c', swingarm: '#2f4a3c', link: '#1b1b1d', decal: '#d9d2bf', seatpost: '#1b1b1d', saddle: '#141414',
  lowers: '#1b1b1d', stanchion: '#b98f3a', crown: '#1b1b1d', spring: '#c2622c', shock: '#26272a',
  bars: '#1b1b1d', stem: '#1b1b1d', grips: '#141414', levers: '#2a2b2e', hoses: '#111111',
  rimF: '#1e1e20', rimR: '#1e1e20', hubs: '#1e1e20', spokes: '#8d9095', tyres: '#1a1a1a', rotors: '#9da0a5', calipers: '#2a2b2e',
  cranks: '#1e1e20', ring: '#2a2b2e', chain: '#7c7a74', cassette: '#8b8b88', mech: '#26272a', pedals: '#26272a',
  guards: '#141414', plate: '#ece8de', number: '#17181a', bash: '#1b1b1d', bottle: '#c9c6bd', strap: '#4a4338', light: '#1b1b1d', brace: '#2a2b2e',
  helmet: '#d9d6cd', helmetTrim: '#1b1e22', peak: '#d9d6cd', lens: '#25323f', jersey: '#8f2f22', jerseyTrim: '#1d2126', jerseyBand: '#ded8ca', pants: '#2b2e33', pantsTrim: '#8f2f22', gloves: '#141414', shoes: '#19191a',
};

export const FINISHES = [
  { id: 'gloss', name: 'Gloss', roughness: 0.3, metalness: 0.05, clearcoat: 1 },
  { id: 'satin', name: 'Satin', roughness: 0.55, metalness: 0.05, clearcoat: 0 },
  { id: 'metallic', name: 'Metallic', roughness: 0.38, metalness: 0.65, clearcoat: 1 },
  { id: 'raw', name: 'Raw metal', roughness: 0.42, metalness: 0.95, clearcoat: 0 },
] as const;
export type FinishId = (typeof FINISHES)[number]['id'];

export const BIKES: BikeDef[] = [
  {
    id: 'anvil', name: 'Anvil', kind: 'Race downhill, 29"', style: 'dh',
    blurb: 'Long and slack. Steady at speed and in rough ground, slow to turn round tight corners.',
    head: 62.8, chainstay: 0.452, wheelbase: 1.305, bb: 0.345, wheelFront: W29, wheelRear: W29,
    rearTravel: 0.2, designFork: 0.203, maxFork: 0.203, dualCrown: true, mass: 9.6, linkage: 0.5,
    paint: { frame: '#c6cacd', swingarm: '#54575b', link: '#c6cacd', decal: '#c2342a', lowers: '#b0741c', stanchion: '#c08a2c', spring: '#e8591c',
      cranks: '#c2c5c8', ring: '#3d3f8c', chain: '#b08a3a', calipers: '#a63ab8', mech: '#22335c', rimF: '#141416', rimR: '#141416' }, fork: 'f40', shock: 'dhx', tyre: 'all',
  },
  {
    id: 'magpie', name: 'Magpie', kind: 'Bike park, mixed wheels', style: 'dh',
    blurb: 'Short back end on a smaller rear wheel. Flicks, whips and hops easily, moves around more when it gets fast.',
    head: 63.6, chainstay: 0.433, wheelbase: 1.238, bb: 0.35, wheelFront: W29, wheelRear: W275,
    rearTravel: 0.19, designFork: 0.2, maxFork: 0.203, dualCrown: true, mass: 9.7, linkage: 0.8,
    paint: { frame: '#c9c4b4', swingarm: '#23262a', decal: '#23262a', spring: '#23262a', stanchion: '#2a2a2c', lowers: '#c9c4b4' }, fork: 'bx38', shock: 'x2', tyre: 'all',
  },
  {
    id: 'drover', name: 'Drover', kind: 'Enduro, 29"', style: 'enduro',
    blurb: 'Pedals well and turns quicker than a downhill bike. Needs a tidier line through the big stuff.',
    head: 64, chainstay: 0.438, wheelbase: 1.25, bb: 0.345, wheelFront: W29, wheelRear: W29,
    rearTravel: 0.165, designFork: 0.17, maxFork: 0.18, dualCrown: false, mass: 8.6, linkage: 0.6,
    paint: { frame: '#54708a', swingarm: '#54708a', decal: '#1b1e22', link: '#c08a3a', stanchion: '#b98f3a' }, fork: 'e38', shock: 'viv', tyre: 'all',
  },
  {
    id: 'sprig', name: 'Sprig', kind: 'Trail, 27.5"', style: 'trail',
    blurb: 'Light, short and lively. Quickest to change direction and to get going; drops will use everything it has.',
    head: 65.4, chainstay: 0.428, wheelbase: 1.19, bb: 0.338, wheelFront: W275, wheelRear: W275,
    rearTravel: 0.145, designFork: 0.15, maxFork: 0.17, dualCrown: false, mass: 7.5, linkage: 0.7,
    paint: { frame: '#b5542b', swingarm: '#b5542b', decal: '#efe7d6', spring: '#1b1b1d', stanchion: '#2a2a2c' }, fork: 't36', shock: 'slx', tyre: 'all',
  },
  {
    id: 'gatepost', name: 'Gatepost', kind: 'Hardcore hardtail, 29"', style: 'hardtail',
    blurb: 'No rear suspension. Pumps and pedals better than anything here, and every rock reaches your knees.',
    head: 64.2, chainstay: 0.428, wheelbase: 1.215, bb: 0.33, wheelFront: W29, wheelRear: W29,
    rearTravel: 0.045, designFork: 0.15, maxFork: 0.17, dualCrown: false, mass: 7.2, linkage: 0.3,
    paint: { frame: '#8f8f8b', swingarm: '#8f8f8b', decal: '#26272a', saddle: '#5b3a24', grips: '#5b3a24', stanchion: '#2a2a2c' }, fork: 't36', shock: '', tyre: 'all',
  },
];

export interface Build {
  bike: string;
  fork: string;
  shock: string;
  tyre: string;
  finish: FinishId;
  number: string;
  accessories: AccessoryId[];
  paint: Paint;
}

export function bikeById(id: string): BikeDef {
  return BIKES.find((b) => b.id === id) ?? BIKES[0];
}

export function forksFor(b: BikeDef): ForkDef[] {
  return FORKS.filter((f) => f.travel <= b.maxFork + 1e-6 && (!f.dualCrown || b.dualCrown));
}

export function shocksFor(b: BikeDef): ShockDef[] {
  return b.style === 'hardtail' ? [] : SHOCKS;
}

export function defaultBuild(id: string): Build {
  const b = bikeById(id);
  return { bike: b.id, fork: b.fork, shock: b.shock, tyre: b.tyre, finish: b.id === 'gatepost' || b.id === 'anvil' ? 'raw' : 'gloss', number: '27', accessories: b.id === 'anvil' ? ['guardF', 'chainguide'] : b.dualCrown ? ['plate', 'guardF', 'chainguide'] : ['plate', 'guardF'], paint: { ...BASE_PAINT, ...b.paint } };
}

/** Accept anything that came out of storage and turn it into a valid build for the bike. */
export function sanitiseBuild(id: string, raw: unknown): Build {
  const d = defaultBuild(id);
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<Build>;
  const b = bikeById(d.bike);
  if (forksFor(b).some((f) => f.id === r.fork)) d.fork = r.fork!;
  if (shocksFor(b).some((s) => s.id === r.shock)) d.shock = r.shock!;
  if (TYRES.some((t) => t.id === r.tyre)) d.tyre = r.tyre!;
  if (FINISHES.some((f) => f.id === r.finish)) d.finish = r.finish!;
  if (typeof r.number === 'string') d.number = r.number.replace(/[^0-9A-Za-z]/g, '').slice(0, 3);
  if (Array.isArray(r.accessories)) d.accessories = ACCESSORIES.map((a) => a.id).filter((a) => r.accessories!.includes(a));
  const paint = r.paint as Record<string, unknown> | undefined;
  if (paint) for (const k of Object.keys(d.paint) as PartId[]) if (typeof paint[k] === 'string' && /^#[0-9a-f]{6}$/i.test(paint[k])) d.paint[k] = paint[k];
  return d;
}
