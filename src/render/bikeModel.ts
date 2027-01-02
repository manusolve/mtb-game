import * as THREE from 'three';
import { type BikeDef, type Build, FINISHES, FORKS, type PartId, SHOCKS, bikeById } from '../bike/catalog';
import { type BikeSpec, OFFSET, specFor } from '../bike/spec';
import type { BikeSim } from '../physics/bike';
import { CRANK } from '../physics/pose';
import { mulberry32 } from '../world/noise';
import { LINKAGES, Linkage } from './linkage';
import { V, barrel, box, merge, plate, rod, span, sweep, toothed } from './shapes';
import { grain, orangePeel } from './surface';
import { clothTexture } from './textures';

type Geo = THREE.BufferGeometry;

/** Most chain links ever drawn. */
const LINKS = 120;
const Z = V(0, 0, 1);
const ONE = V(1, 1, 1);

/** What moves on the bike, in the units the simulation uses. */
export interface BikePose {
  rearX: number;
  frontX: number;
  rearAngle: number;
  frontAngle: number;
  steer: number;
  crank: number;
}


function text(draw: string, size: number, colour: string, bg: string | null, w = 512, h = 128, weight = 'italic 800'): THREE.Texture {
  return clothTexture(
    (ctx) => {
      if (bg) {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, w, h);
      }
      ctx.fillStyle = colour;
      ctx.font = `${weight} ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(draw, w / 2, h * 0.53);
    },
    w,
    h,
  );
}

/** Tyre casing with real moulded knobs, in the wheel's own frame (axle along X). */
function tyreGeometry(R: number, tread: string): Geo {
  const minor = tread === 'fast' ? 0.029 : 0.031;
  const knob = tread === 'soft' ? 0.0085 : tread === 'fast' ? 0.0028 : 0.0072;
  const major = R - minor - knob;
  const casing = new THREE.TorusGeometry(major, minor, 20, 112);
  casing.rotateY(Math.PI / 2);
  const parts: Geo[] = [casing];
  const rnd = mulberry32(3);
  const rows = tread === 'soft' ? 46 : tread === 'fast' ? 84 : 58;
  // [angle round the casing, width, length, stagger]
  const cols: [number, number, number, number][] =
    tread === 'soft'
      ? [[-0.95, 0.009, 0.014, 0.5], [-0.32, 0.01, 0.011, 0], [0.32, 0.01, 0.011, 0.5], [0.95, 0.009, 0.014, 0]]
      : tread === 'fast'
        ? [[-1.0, 0.008, 0.016, 0.5], [-0.5, 0.007, 0.01, 0], [-0.15, 0.007, 0.012, 0.5], [0.15, 0.007, 0.012, 0], [0.5, 0.007, 0.01, 0.5], [1.0, 0.008, 0.016, 0]]
        : [[-1.02, 0.011, 0.022, 0.5], [-0.52, 0.009, 0.014, 0], [-0.17, 0.0095, 0.019, 0.5], [0.17, 0.0095, 0.019, 0.5], [0.52, 0.009, 0.014, 0], [1.02, 0.011, 0.022, 0.5]];
  for (let i = 0; i < rows; i++) {
    for (const [a, w, l, st] of cols) {
      const g = new THREE.BoxGeometry(w, knob * 2, l * (0.92 + rnd() * 0.1));
      g.translate(0, minor + knob * 0.1, 0);
      g.rotateZ(-a);
      g.translate(0, major, 0);
      g.rotateX(((i + st) / rows) * Math.PI * 2);
      parts.push(g);
    }
  }
  return merge(parts);
}

function rimGeometry(R: number): Geo {
  const r = R - 0.062;
  const pts = ([[-0.014, r + 0.012], [-0.015, r + 0.002], [-0.012, r - 0.01], [-0.005, r - 0.019], [0.005, r - 0.019], [0.012, r - 0.01], [0.015, r + 0.002], [0.014, r + 0.012], [0.011, r + 0.006], [-0.011, r + 0.006], [-0.014, r + 0.012]] as [number, number][]).map(([x, y]) => new THREE.Vector2(y, x));
  const g = new THREE.LatheGeometry(pts, 128);
  g.rotateZ(Math.PI / 2);
  return g;
}

function spokeGeometry(R: number): Geo {
  const parts: Geo[] = [];
  const r1 = R - 0.08;
  for (let i = 0; i < 32; i++) {
    const side = i % 2 ? 1 : -1;
    const cross = i % 4 < 2 ? 1 : -1;
    const a = (i / 32) * Math.PI * 2;
    const h = a + cross * 1.25;
    parts.push(rod(V(0.029 * side, Math.cos(h) * 0.027, Math.sin(h) * 0.027), V(0.003 * side, Math.cos(a) * r1, Math.sin(a) * r1), 0.0011, 0.0011, 4));
  }
  return merge(parts);
}

/** Brass-coloured spoke nipples seated in the rim, and the tyre valve. */
function nippleGeometry(R: number): Geo {
  const parts: Geo[] = [];
  const r1 = R - 0.08;
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    const side = i % 2 ? 0.003 : -0.003;
    parts.push(rod(V(side, Math.cos(a) * (r1 - 0.012), Math.sin(a) * (r1 - 0.012)), V(side, Math.cos(a) * (r1 + 0.002), Math.sin(a) * (r1 + 0.002)), 0.0022, 0.0026, 6));
  }
  const v = Math.PI / 32;
  const at = (r: number): THREE.Vector3 => V(0, Math.cos(v) * r, Math.sin(v) * r);
  parts.push(rod(at(r1 - 0.035), at(r1), 0.0032, 0.0032, 8), rod(at(r1 - 0.044), at(r1 - 0.035), 0.0045, 0.0045, 10), rod(at(r1 - 0.006), at(r1), 0.006, 0.006, 10));
  return merge(parts);
}

/** Graphics printed on the side walls of the rim, both sides. */
function rimDecals(R: number): Geo {
  const r = R - 0.062;
  const parts: Geo[] = [];
  for (const side of [-1, 1]) {
    for (const mid of [Math.PI / 2, -Math.PI / 2]) {
      const g = new THREE.PlaneGeometry(1, 1, 40, 1);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const a = mid - side * p.getX(i) * 0.9;
        const q = r - 0.004 + p.getY(i) * 0.014;
        p.setXYZ(i, side * 0.0158, Math.cos(a) * q, Math.sin(a) * q);
      }
      g.computeVertexNormals();
      parts.push(g);
    }
  }
  return merge(parts);
}

/** One outer and one inner chain link: side plates with waisted outline, pins and rollers. */
function linkGeometry(): Geo {
  const P = 0.0127;
  const parts: Geo[] = [];
  const outline: [number, number][] = [];
  for (let i = 0; i <= 8; i++) {
    const a = Math.PI / 2 + (i / 8) * Math.PI;
    outline.push([Math.cos(a) * 0.0046 - P / 2, Math.sin(a) * 0.0046]);
  }
  outline.push([0, -0.003]);
  for (let i = 0; i <= 8; i++) {
    const a = -Math.PI / 2 + (i / 8) * Math.PI;
    outline.push([Math.cos(a) * 0.0046 + P / 2, Math.sin(a) * 0.0046]);
  }
  outline.push([0, 0.003]);
  for (const [z, x] of [
    [0, 0.0036],
    [P, 0.0022],
  ]) {
    for (const s of [-1, 1]) parts.push(plate(outline.map(([a, b]) => [a + z, b] as [number, number]), 0.0009, x * s, [], 0));
    parts.push(barrel(0.0038, 0.0034, 0, 0, z - P / 2, 10), barrel(0.0017, 0.0092, 0, 0, z + P / 2, 8));
  }
  return merge(parts);
}

function rotorGeometry(r: number, x: number): Geo {
  const holes: [number, number, number][] = [];
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2;
    const q = r - 0.006 - (i % 3) * 0.004;
    holes.push([Math.cos(a) * q, Math.sin(a) * q, 0.0022]);
  }
  const outer: [number, number][] = Array.from({ length: 60 }, (_, i) => {
    const a = (i / 60) * Math.PI * 2;
    const k = r + 0.0012 * Math.sin(a * 10);
    return [Math.cos(a) * k, Math.sin(a) * k];
  });
  const ring = plate(outer, 0.0018, x, [[0, 0, r - 0.018], ...holes], 0);
  const arms: Geo[] = [ring];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    arms.push(rod(V(x, Math.cos(a) * 0.022, Math.sin(a) * 0.022), V(x, Math.cos(a + 0.45) * (r - 0.017), Math.sin(a + 0.45) * (r - 0.017)), 0.0028, 0.0028, 4));
  }
  return merge(arms);
}

function caliper(x: number, y: number, z: number, rx: number): Geo {
  const g = merge([box(0.036, 0.05, 0.034), box(0.04, 0.02, 0.02, 0, 0.024, 0), barrel(0.012, 0.044, 0, 0.004, 0)]);
  g.rotateX(rx);
  g.translate(x, y, z);
  return g;
}

/** Collects geometry by paint part so each moving group draws in a handful of calls. */
class Kit {
  private bins = new Map<PartId, Geo[]>();
  add(part: PartId, ...g: Geo[]): this {
    const l = this.bins.get(part);
    if (l) l.push(...g);
    else this.bins.set(part, g);
    return this;
  }
  flush(parent: THREE.Object3D, mats: Record<PartId, THREE.Material>): void {
    for (const [part, list] of this.bins) {
      const m = new THREE.Mesh(merge(list), mats[part]);
      m.userData.part = part;
      m.castShadow = m.receiveShadow = true;
      parent.add(m);
    }
    this.bins.clear();
  }
}

/** Section exponent for box tubes: flat sides with soft corners. */
const BOX = 0.42;

/** Side-view [y, z] of the frame's key points: seat mast top, top tube joint, foot of the down tube. */
const FRAMES: Record<string, { mast: [number, number]; join: [number, number]; foot: [number, number] }> = {
  anvil: { mast: [0.415, -0.083], join: [0.33, -0.058], foot: [0.012, 0.104] },
  magpie: { mast: [0.43, -0.088], join: [0.352, -0.062], foot: [0.03, 0.115] },
  drover: { mast: [0.455, -0.105], join: [0.378, -0.08], foot: [0.022, 0.085] },
  sprig: { mast: [0.462, -0.112], join: [0.39, -0.09], foot: [0.018, 0.07] },
  gatepost: { mast: [0.44, -0.155], join: [0.375, -0.132], foot: [0.012, 0.012] },
};

/** Maker's lettering on the tyre sidewalls, twice round on each side. */
function sidewallText(R: number, tread: string): Geo {
  const minor = tread === 'fast' ? 0.029 : 0.031;
  const major = R - minor - (tread === 'soft' ? 0.0085 : tread === 'fast' ? 0.0028 : 0.0072);
  const half = 0.0105;
  const parts: Geo[] = [];
  for (const side of [-1, 1]) {
    for (const mid of [0, Math.PI]) {
      const g = new THREE.PlaneGeometry(1, 1, 24, 4);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const a = mid - side * p.getX(i) * 0.56;
        const d = 0.004 + p.getY(i) * 2 * half;
        p.setXYZ(i, side * (Math.sqrt(minor * minor - d * d) + 0.0007), Math.cos(a) * (major + d), Math.sin(a) * (major + d));
      }
      g.computeVertexNormals();
      parts.push(g);
    }
  }
  return merge(parts);
}

const SURFACE: Partial<Record<PartId, [number, number]>> = {
  // roughness, metalness
  stanchion: [0.16, 0.75], spring: [0.4, 0.35], shock: [0.4, 0.5], link: [0.4, 0.5], crown: [0.42, 0.45], lowers: [0.3, 0.5],
  bars: [0.42, 0.3], stem: [0.38, 0.55], grips: [0.92, 0], levers: [0.35, 0.6], hoses: [0.6, 0], saddle: [0.72, 0], seatpost: [0.3, 0.5],
  rimF: [0.42, 0.3], rimR: [0.42, 0.3], hubs: [0.32, 0.7], spokes: [0.3, 0.8], tyres: [0.93, 0], rotors: [0.3, 0.9], calipers: [0.36, 0.55],
  cranks: [0.38, 0.45], ring: [0.36, 0.7], chain: [0.35, 0.85], cassette: [0.32, 0.85], mech: [0.42, 0.4], pedals: [0.45, 0.45],
  guards: [0.6, 0], bash: [0.55, 0], bottle: [0.4, 0], strap: [0.9, 0], light: [0.4, 0.3], number: [0.6, 0], plate: [0.55, 0], decal: [0.4, 0],
};

export class BikeModel {
  /** Origin at the bottom bracket, +Z forward, +X to the rider's left. */
  readonly group = new THREE.Group();
  spec!: BikeSpec;
  private build!: Build;
  private def!: BikeDef;
  private mats = {} as Record<PartId, THREE.MeshPhysicalMaterial>;
  private rearWheel!: THREE.Group;
  private frontWheel!: THREE.Group;
  private steer!: THREE.Group;
  private lowers!: THREE.Group;
  private cranks!: THREE.Group;
  private pedals: THREE.Group[] = [];
  private arm: THREE.Group | null = null;
  private stay: THREE.Group | null = null;
  private rocker: THREE.Group | null = null;
  private shockBody: THREE.Group | null = null;
  private shaft: THREE.Group | null = null;
  private coil: THREE.Group | null = null;
  private rearFixed!: THREE.Group;
  private linkage: Linkage | null = null;
  private chain!: THREE.InstancedMesh;
  private linkM = new THREE.Matrix4();
  private linkQ = new THREE.Quaternion();
  private linkP = V(0, 0, 0);
  private sidewall = new THREE.MeshStandardMaterial({ map: text('MACH SLAPPER', 100, '#e8c21c', null, 1024, 128), transparent: true, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 });
  private rimPaint = new THREE.MeshStandardMaterial({ map: text('MACH SLAPPER  ///  ALLOY', 74, '#e9e6df', null, 1024, 96), transparent: true, roughness: 0.45, polygonOffset: true, polygonOffsetFactor: -2 });
  private forkPaint = new THREE.MeshStandardMaterial({ transparent: true, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -2 });
  private wall = new THREE.MeshStandardMaterial({ color: 0x17130f, roughness: 0.68, normalMap: grain(40, 4), transparent: true, opacity: 0.85 });
  private springLen = 0.1;
  private mountP = V(0, 0, 0);
  private a = V(0, 0, 0);
  private b = V(0, 0, 0);
  private c = V(0, 0, 0);

  constructor(build: Build) {
    this.setBuild(build);
  }

  private clear(): void {
    this.group.traverse((o) => {
      if (o instanceof THREE.Mesh) o.geometry.dispose();
    });
    this.group.clear();
    this.pedals = [];
    this.arm = this.stay = this.rocker = this.shockBody = this.shaft = this.coil = null;
    this.linkage = null;
  }

  setBuild(build: Build): void {
    this.clear();
    this.build = build;
    this.def = bikeById(build.bike);
    this.spec = specFor(build);
    for (const k of Object.keys(build.paint) as PartId[]) this.mats[k] ??= new THREE.MeshPhysicalMaterial({ roughness: 0.5 });
    this.texture();
    this.repaint(build);
    this.buildWheels();
    this.buildFork();
    this.buildFrame();
    this.buildDrivetrain();
    this.group.traverse((o) => (o.frustumCulled = false));
    this.pose({ rearX: this.spec.rear.sag, frontX: this.spec.front.sag, rearAngle: 0, frontAngle: 0, steer: 0, crank: Math.PI / 2 });
  }

  /** Surface grain, so lacquer, rubber and metal catch the light differently. */
  private texture(): void {
    const rubber = grain(6, 2);
    const fine = grain(14, 14);
    const peel = orangePeel(2, 2);
    const set = (ids: PartId[], map: THREE.Texture, strength: number): void => {
      for (const id of ids) {
        this.mats[id].normalMap = map;
        this.mats[id].normalScale.set(strength, strength);
      }
    };
    set(['tyres'], rubber, 0.8);
    set(['grips', 'saddle', 'guards', 'strap', 'hoses'], fine, 0.7);
    set(['lowers', 'crown', 'stem', 'bars', 'cranks', 'calipers', 'mech', 'shock', 'link'], fine, 0.12);
    for (const id of ['frame', 'swingarm'] as const) {
      this.mats[id].clearcoatNormalMap = peel;
      this.mats[id].clearcoatNormalScale.set(0.25, 0.25);
    }
    // Brushed and anodised parts smear their highlights.
    for (const id of ['stanchion', 'rotors', 'ring', 'cassette'] as const) this.mats[id].anisotropy = 0.6;
  }

  /** Colours and finish only; no geometry is touched. */
  repaint(build: Build): void {
    this.build = build;
    const fin = FINISHES.find((f) => f.id === build.finish) ?? FINISHES[0];
    for (const k of Object.keys(build.paint) as PartId[]) {
      const m = this.mats[k];
      if (!m) continue;
      m.color.set(build.paint[k]);
      const s = SURFACE[k];
      if (k === 'frame' || k === 'swingarm') {
        m.roughness = fin.roughness;
        m.metalness = fin.metalness;
        m.clearcoat = fin.clearcoat;
        m.clearcoatRoughness = 0.08;
      } else if (s) {
        [m.roughness, m.metalness] = s;
      }
    }
  }

  // --- Wheels -----------------------------------------------------------------------------

  private buildWheels(): void {
    const { spec, build } = this;
    const make = (R: number, front: boolean): THREE.Group => {
      const g = new THREE.Group();
      const k = new Kit();
      const half = front ? 0.055 : 0.074;
      k.add('tyres', tyreGeometry(R, build.tyre));
      k.add(front ? 'rimF' : 'rimR', rimGeometry(R));
      k.add('spokes', spokeGeometry(R));
      k.add('cassette', nippleGeometry(R));
      // Six rotor bolts.
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        k.add('levers', barrel(0.0034, 0.006, half - 0.011, Math.cos(a) * 0.022, Math.sin(a) * 0.022, 8));
      }
      k.add('hubs', barrel(0.017, half * 2 - 0.012), barrel(0.03, 0.006, 0.029), barrel(0.03, 0.006, -0.029), barrel(0.021, 0.02, half - 0.012), barrel(0.021, 0.02, -half + 0.012));
      k.add('rotors', rotorGeometry(front ? 0.11 : 0.1, half - 0.012));
      if (!front) {
        const n = this.def.style === 'dh' ? 7 : 10;
        for (let i = 0; i < n; i++) k.add('cassette', plate(toothed(11 + i * 3, 0.02 + i * (this.def.style === 'dh' ? 0.0045 : 0.0066), 0.004), 0.0018, -0.062 + i * 0.0036, [], 0));
      }
      k.flush(g, this.mats);
      const logo = new THREE.Mesh(sidewallText(R, build.tyre), this.sidewall);
      logo.userData.part = 'tyres';
      const rimArt = new THREE.Mesh(rimDecals(R), this.rimPaint);
      rimArt.userData.part = front ? 'rimF' : 'rimR';
      // A slightly smoother band of casing between the tread and the rim.
      const walls = merge(
        [-1, 1].map((s) => {
          const major = R - 0.031 - (build.tyre === 'soft' ? 0.0085 : build.tyre === 'fast' ? 0.0028 : 0.0072);
          const w = new THREE.RingGeometry(major - 0.021, major + 0.012, 112, 1);
          w.rotateY((Math.PI / 2) * s);
          w.translate(s * 0.0295, 0, 0);
          return w;
        }),
      );
      const wall = new THREE.Mesh(walls, this.wall);
      wall.userData.part = 'tyres';
      g.add(wall, logo, rimArt);
      return g;
    };
    this.frontWheel = make(spec.wheelFront, true);
    this.rearWheel = make(spec.wheelRear, false);
    this.group.add(this.rearWheel);
  }

  // --- Fork and cockpit ---------------------------------------------------------------------

  private buildFork(): void {
    const { spec, build } = this;
    const fork = FORKS.find((f) => f.id === build.fork)!;
    const R = spec.wheelFront;
    // Group frame: origin at the axle at sag, +Y up the legs, +Z ahead of them.
    const base = new THREE.Group();
    base.position.set(0, spec.frontAxle.y, spec.frontAxle.z);
    base.rotation.x = -Math.atan2(-spec.forkAxis.z, spec.forkAxis.y);
    this.group.add(base);
    // Steering turns about the steerer, which sits behind the legs by the fork offset.
    const pivot = new THREE.Group();
    pivot.position.z = -OFFSET;
    base.add(pivot);
    this.steer = new THREE.Group();
    pivot.add(this.steer);
    const st = new THREE.Group();
    st.position.z = OFFSET;
    this.steer.add(st);

    const c = spec.crown;
    const r = fork.tube / 2000;
    const legX = 0.07 + r * 0.3;
    const zS = -OFFSET;
    const k = new Kit();
    const crownPlate = (y: number, thick: number, inner: number): Geo =>
      merge([
        ...[-1, 1].map((s) => rod(V(legX * s, y - thick / 2, 0), V(legX * s, y + thick / 2, 0), r + 0.007, r + 0.007, 20)),
        ...[-1, 1].map((s) => sweep([V(legX * s, y, 0), V(legX * 0.5 * s, y, zS * 0.6), V(0, y, zS)], [[0, 0.013, thick * 0.42], [1, 0.02, thick * 0.5]], 10, 8)),
        rod(V(0, y - thick / 2, zS), V(0, y + thick / 2, zS), inner, inner, 20),
      ]);
    const top = c + 0.13;
    for (const s of [-1, 1]) k.add('stanchion', rod(V(legX * s, 0.33 - spec.front.sag, 0), V(legX * s, fork.dualCrown ? top + 0.035 : c + 0.012, 0), r, r, 24));
    k.add('crown', crownPlate(c, fork.dualCrown ? 0.03 : 0.044, 0.027));
    if (fork.dualCrown) {
      k.add('crown', crownPlate(top + 0.012, 0.022, 0.024));
      for (const s of [-1, 1]) k.add('crown', rod(V(legX * s, top + 0.03, 0), V(legX * s, top + 0.041, 0), r + 0.002, r - 0.003, 20));
    } else for (const s of [-1, 1]) k.add('levers', rod(V(legX * s, c + 0.02, 0), V(legX * s, c + 0.034, 0), r - 0.003, r - 0.006, 16));
    k.add('crown', rod(V(0, c, zS), V(0, top + 0.03, zS), 0.0143, 0.0143, 16));

    // Stem and handlebar: swept back, risen and flared to the grips.
    const barY = top + 0.045;
    const barZ = zS + 0.044;
    k.add('stem', box(0.05, 0.034, 0.06, 0, barY - 0.004, zS + 0.024), rod(V(0, top + 0.026, zS), V(0, barY + 0.016, zS), 0.021, 0.021, 18), barrel(0.021, 0.052, 0, barY, barZ));
    k.add('levers', ...[-0.018, 0.018].flatMap((x) => [-0.012, 0.012].map((y) => rod(V(x, barY + y, barZ + 0.018), V(x, barY + y, barZ + 0.024), 0.0032, 0.0032, 6))));
    const barPath = [V(0, barY, barZ), V(0.07, barY, barZ), V(0.15, barY + 0.021, barZ - 0.004), V(0.25, barY + 0.026, barZ - 0.022), V(0.395, barY + 0.034, barZ - 0.062)];
    for (const s of [-1, 1]) {
      const pts = barPath.map((p) => V(p.x * s, p.y, p.z));
      k.add('bars', sweep(pts, [[0, 0.0158, 0.0158], [0.2, 0.0158, 0.0158], [0.5, 0.0118, 0.0118], [1, 0.0111, 0.0111]], 12, 26));
      const at = (x: number, dy = 0, dz = 0): THREE.Vector3 => {
        const u = (x - 0.25) / 0.145;
        return V(x * s, barY + 0.026 + 0.008 * u + dy, barZ - 0.022 - 0.04 * u + dz);
      };
      const ribs: Geo[] = [rod(at(0.265), at(0.394), 0.0152, 0.0152, 16)];
      for (let i = 0; i < 13; i++) ribs.push(rod(at(0.275 + i * 0.0085), at(0.279 + i * 0.0085), 0.0166, 0.0166, 14));
      ribs.push(rod(at(0.264), at(0.27), 0.0195, 0.0195, 16), rod(at(0.39), at(0.397), 0.0175, 0.017, 16));
      k.add('grips', ...ribs);
      // Brake: clamp, reservoir and a hooked one-finger blade.
      k.add('levers', rod(at(0.232), at(0.244), 0.017, 0.017, 14), sweep([at(0.236, -0.004, 0.014), at(0.215, -0.004, 0.026), at(0.17, -0.002, 0.034)], [[0, 0.008, 0.009], [1, 0.008, 0.0095]], 10, 8));
      k.add('levers', sweep([at(0.222, -0.006, 0.034), at(0.25, -0.01, 0.05), at(0.29, -0.012, 0.052), at(0.312, -0.011, 0.058)], [[0, 0.005, 0.0045], [0.7, 0.005, 0.0035], [1, 0.006, 0.004]], 8, 12));
      const hose = at(0.17, -0.002, 0.034);
      k.add(
        'hoses',
        s > 0
          ? sweep([hose, V(0.11, barY - 0.01, barZ + 0.06), V(0.095, c + 0.06, 0.055), V(legX + 0.018, c - 0.05, 0.012), V(legX + 0.02, 0.36, -0.018)], [[0, 0.0025, 0.0025], [1, 0.0025, 0.0025]], 6, 30)
          : sweep([hose, V(-0.1, barY - 0.02, barZ + 0.055), V(-0.05, c + 0.09, 0.02), V(-0.032, c + 0.05, zS - 0.01)], [[0, 0.0025, 0.0025], [1, 0.0025, 0.0025]], 6, 24),
      );
    }

    // Headset spacers, bar-end plugs, shifter and dropper lever with their cables.
    for (let i = 0; i < 3; i++) k.add(i === 1 ? 'levers' : 'crown', rod(V(0, top + 0.005 + i * 0.007, zS), V(0, top + 0.0108 + i * 0.007, zS), 0.023, 0.023, 24));
    for (const s of [-1, 1]) {
      const end = V(0.397 * s, barY + 0.034, barZ - 0.063);
      k.add('levers', rod(end, end.clone().add(V(0.012 * s, 0.0004, -0.003)), 0.0155, 0.014, 20));
      k.add('levers', box(0.022, 0.02, 0.028, 0.205 * s, barY + 0.004, barZ + 0.016), box(0.03, 0.006, 0.013, 0.225 * s, barY - 0.018, barZ + 0.006, 0.4));
      k.add('hoses', sweep([V(0.2 * s, barY + 0.004, barZ + 0.028), V(0.12 * s, barY - 0.035, barZ + 0.085), V(0.03 * s, c - 0.01, zS + 0.06), V(0.012 * s, c - 0.07, zS - 0.02)], [[0, 0.002, 0.002], [1, 0.002, 0.002]], 8, 30));
    }
    // Stem faceplate.
    k.add('stem', box(0.056, 0.036, 0.012, 0, barY, barZ + 0.019));

    if (build.accessories.includes('light')) {
      k.add('light', box(0.045, 0.032, 0.05, 0.062, barY + 0.03, barZ + 0.006), barrel(0.0195, 0.016, 0.062, barY, barZ));
      const lens = rod(V(0.062, barY + 0.03, barZ + 0.031), V(0.062, barY + 0.03, barZ + 0.034), 0.012, 0.012, 16);
      const m = new THREE.Mesh(lens, new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff2d8, emissiveIntensity: 2.2 }));
      st.add(m);
    }
    k.flush(st, this.mats);
    if (build.accessories.includes('plate')) {
      const board = new THREE.Group();
      const outline: [number, number][] = [[-0.07, 0.085], [0.07, 0.085], [0.082, 0.05], [0.062, -0.075], [0.04, -0.09], [-0.04, -0.09], [-0.062, -0.075], [-0.082, 0.05]];
      const g = plate(outline, 0.002);
      g.rotateY(Math.PI / 2);
      const b = new THREE.Mesh(g, this.mats.plate);
      b.userData.part = 'plate';
      b.castShadow = true;
      const num = new THREE.Mesh(
        new THREE.PlaneGeometry(0.15, 0.11),
        new THREE.MeshStandardMaterial({ map: text(build.number, build.number.length > 2 ? 78 : 104, '#ffffff', null, 176, 128), transparent: true, roughness: 0.6, color: build.paint.number }),
      );
      num.userData.part = 'number';
      num.position.z = 0.0032;
      board.add(b, num);
      board.position.set(0, barY - 0.05, barZ + 0.036);
      board.rotation.x = 0.12;
      this.numberMesh = num;
      st.add(board);
    } else this.numberMesh = null;

    // Lowers slide on the stanchions with the wheel.
    this.lowers = new THREE.Group();
    st.add(this.lowers);
    const l = new Kit();
    const R1 = r + 0.0065;
    for (const s of [-1, 1]) {
      l.add('lowers', sweep([V(legX * s, 0.372, 0), V(legX * s, 0.18, 0), V(legX * s, 0.02, 0.002), V(legX * s * 0.98, -0.03, 0.004)], [[0, R1, R1], [0.06, R1 - 0.001, R1 - 0.001], [0.5, R1 - 0.002, R1 - 0.001], [0.85, R1 - 0.003, R1 + 0.003], [1, R1 - 0.008, R1 - 0.006]], 18, 26));
      l.add('hoses', rod(V(legX * s, 0.37, 0), V(legX * s, 0.38, 0), R1 - 0.001, R1 - 0.003, 20));
      l.add('levers', barrel(0.0115, 0.012, (legX + R1 + 0.002) * s, 0, 0.002));
    }
    // Arch in front of the legs, over the tyre.
    const arch = Math.max(R + 0.022, 0.375);
    l.add('lowers', sweep([V(-legX, 0.335, 0.012), V(-legX * 0.86, arch, 0.022), V(0, arch + 0.024, 0.024), V(legX * 0.86, arch, 0.022), V(legX, 0.335, 0.012)], [[0, 0.02, 0.014], [0.3, 0.013, 0.011], [0.5, 0.014, 0.0115], [0.7, 0.013, 0.011], [1, 0.02, 0.014]], 12, 30));
    l.add('calipers', caliper(legX - 0.026, 0.118, -0.05, 0.42));
    l.add('lowers', box(0.012, 0.075, 0.03, legX - 0.006, 0.11, -0.028, 0.1));
    l.add('hubs', barrel(0.0075, 0.14));
    if (build.accessories.includes('guardF')) {
      const n = 14;
      const shell = (flip: number): Geo => {
        const g = new THREE.PlaneGeometry(1, 1, 8, n);
        const p = g.getAttribute('position');
        for (let i = 0; i < p.count; i++) {
          const u = p.getX(i) * 2;
          const v = p.getY(i) + 0.5;
          const a = 0.6 - v * 1.32;
          const w = 0.05 * (1 - 0.35 * Math.abs(v - 0.45) * 2 * (v < 0.45 ? 1 : 0.8));
          const q = R + 0.02 - 0.016 * u * u + flip;
          p.setXYZ(i, u * w, Math.cos(a) * q, Math.sin(a) * q);
        }
        g.computeVertexNormals();
        return g;
      };
      const under = shell(-0.0015);
      const ix = under.index!;
      for (let i = 0; i < ix.count; i += 3) {
        const t = ix.getX(i);
        ix.setX(i, ix.getX(i + 1));
        ix.setX(i + 1, t);
      }
      under.computeVertexNormals();
      l.add('guards', shell(0), under);
    }
    l.flush(this.lowers, this.mats);
    this.forkPaint.map?.dispose();
    this.forkPaint.map = text(fork.after.split(' ')[0].length > 2 ? 'MACH SLAPPER' : 'MS', 62, '#ffffff', null, 640, 112, '900');
    this.forkPaint.needsUpdate = true;
    for (const s of [-1, 1]) {
      const g = new THREE.CylinderGeometry(R1 + 0.0004, R1 + 0.0004, 0.2, 18, 1, true, (s * Math.PI) / 2 - 0.9, 1.8);
      // Lettering runs up the leg.
      const uv = g.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) {
        const u = uv.getX(i);
        uv.setXY(i, s > 0 ? uv.getY(i) : 1 - uv.getY(i), s > 0 ? 1 - u : u);
      }
      const m = new THREE.Mesh(g, this.forkPaint);
      m.userData.part = 'lowers';
      m.position.set(legX * s, 0.21, 0.001);
      this.lowers.add(m);
    }
    this.lowers.add(this.frontWheel);
  }

  private numberMesh: THREE.Mesh | null = null;

  // --- Frame ------------------------------------------------------------------------------

  private buildFrame(): void {
    const { spec, def, build } = this;
    const d = V(0, spec.forkAxis.y, spec.forkAxis.z);
    const n = V(0, -d.z, d.y);
    const steerAt = (t: number): THREE.Vector3 => V(0, spec.frontAxle.y, spec.frontAxle.z).addScaledVector(n, -OFFSET).addScaledVector(d, spec.crown + t);
    const hb = steerAt(0.018);
    const ht = steerAt(0.12);
    const k = new Kit();
    const hard = def.style === 'hardtail';
    const dh = def.style === 'dh';
    const shape = FRAMES[def.id];
    const seatTop = V(0, ...shape.mast);
    const join = V(0, ...shape.join);

    k.add('frame', sweep([hb, ht], [[0, 0.03, 0.03], [0.5, 0.0265, 0.0265], [1, 0.0275, 0.0275]], 20, 8));
    k.add('crown', rod(steerAt(0.012), steerAt(0.019), 0.0285, 0.0285, 20), rod(steerAt(0.12), steerAt(0.127), 0.0275, 0.0255, 20));
    // Bottom bracket shell.
    k.add('frame', barrel(0.029, 0.086, 0, 0, 0, 22));
    k.add('cranks', barrel(0.0245, 0.096, 0, 0, 0, 20));

    const dtTop = hb.clone().lerp(ht, 0.12);
    const ttTop = hb.clone().lerp(ht, 0.82);
    if (hard) {
      // Slender steel tubes with visible gussets.
      k.add('frame', sweep([V(0, 0.012, 0.012), dtTop], [[0, 0.019, 0.021], [1, 0.019, 0.021]], 18, 12));
      k.add('frame', sweep([join, ttTop], [[0, 0.0155, 0.0155], [1, 0.017, 0.017]], 18, 12));
      k.add('frame', sweep([V(0, 0.015, -0.005), seatTop], [[0, 0.0165, 0.0165], [1, 0.0165, 0.0165]], 18, 10));
      const g = dtTop.clone().lerp(ttTop, 0.5);
      k.add('frame', plate([[dtTop.z - 0.01, dtTop.y], [ttTop.z - 0.005, ttTop.y], [g.z - 0.075, g.y - 0.004], [dtTop.z - 0.1, dtTop.y - 0.075]], 0.005));
    } else {
      const L = LINKAGES[def.id];
      const mount = V(0, L.mount[0], L.mount[1]);
      const foot = V(0, ...shape.foot);
      // Straight box-section tubes: down tube to a machined block at the bottom bracket, top tube
      // to a low joint on the seat tube, with the seat mast standing proud above it.
      k.add('frame', sweep([foot, dtTop], [[0, 0.03, 0.026], [0.5, 0.028, 0.028], [1, 0.026, 0.035]], 28, 14, BOX));
      const run = dtTop.clone().sub(foot).normalize();
      const under = foot.clone().add(V(0, -run.z, run.y).multiplyScalar(0.024));
      const over = foot.clone().addScaledVector(run, 0.075).add(V(0, run.z, -run.y).multiplyScalar(0.022));
      k.add('frame', plate([[-0.03, -0.004], [-0.018, -0.027], [under.z, under.y], [foot.z + run.z * 0.03, foot.y + run.y * 0.03], [over.z, over.y], [0.012, 0.034], [-0.022, 0.022]], 0.056, 0, [], 0.004));
      k.add('frame', sweep([join, ttTop], [[0, 0.02, 0.0235], [0.5, 0.0205, 0.0245], [1, 0.025, 0.029]], 28, 14, BOX));
      const [ry, rz] = L.rockerPivot;
      k.add('frame', sweep([seatTop, join, V(0, ry, rz - 0.012), V(0, ry * 0.5, Math.min(rz, 0) - 0.006), V(0, 0.01, -0.004)], [[0, 0.0185, 0.0185], [0.35, 0.02, 0.021], [0.7, 0.02, 0.019], [1, 0.03, 0.022]], 20, 34, 0.85));
      // Head gusset closing the corner between the two tubes.
      const along = (from: THREE.Vector3, to: THREE.Vector3, m: number): THREE.Vector3 => from.clone().add(to.clone().sub(from).setLength(m));
      const g1 = along(ttTop, join, 0.085);
      const g2 = along(dtTop, foot, 0.095);
      k.add('frame', plate([[dtTop.z - 0.01, dtTop.y], [ttTop.z - 0.01, ttTop.y], [g1.z, g1.y], [g2.z, g2.y]], 0.034, 0, [], 0.004));
      // Weld beads.
      const bead = (at: THREE.Vector3, dir: THREE.Vector3, r: number): Geo => {
        const g = new THREE.TorusGeometry(r, 0.0022, 6, 28);
        g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 0, 1), dir.clone().normalize()));
        g.translate(at.x, at.y, at.z);
        return g;
      };
      k.add('frame', bead(along(join, ttTop, 0.02), ttTop.clone().sub(join), 0.0195));
      // Pivot bosses and shock mount ears: from the top tube on the Sprig, off the down tube on the rest.
      for (const [y, z, w] of [[ry, rz, 0.074], [L.pivot[0], L.pivot[1], 0.058]]) k.add('frame', barrel(0.021, w, 0, y, z, 24));
      const hung = def.id === 'sprig';
      const root = hung ? join.clone().lerp(ttTop, (mount.z - join.z) / (ttTop.z - join.z)) : foot.clone().lerp(dtTop, 0.06);
      const web: [number, number][] = hung
        ? [[root.z - 0.05, root.y - 0.004], [mount.z - 0.015, mount.y - 0.01], [mount.z + 0.015, mount.y - 0.01], [root.z + 0.05, root.y + 0.02]]
        : [[0.0, 0.012], [root.z + 0.012, root.y], [root.z + 0.04, root.y + 0.05], [mount.z + 0.014, mount.y + 0.013], [mount.z - 0.014, mount.y + 0.013]];
      for (const s of [-1, 1]) k.add('frame', plate(web, 0.008, 0.0225 * s));
      k.add('hubs', barrel(0.0075, 0.064, 0, mount.y, mount.z), barrel(0.012, 0.09, 0, L.pivot[0], L.pivot[1]), barrel(0.013, 0.084, 0, ry, rz));
      for (const [y, z] of [L.pivot, [ry, rz]]) for (const s of [-1, 1]) k.add('levers', barrel(0.0062, 0.005, 0.0465 * s, y, z, 6), barrel(0.0095, 0.002, 0.0448 * s, y, z, 20));
    }

    // Seatpost and saddle: low on the big bikes, up on a dropper on the others.
    const sd = seatTop.clone().sub(join).normalize();
    const saddleC = seatTop.clone().addScaledVector(sd, dh ? 0.09 : 0.1);
    k.add('seatpost', rod(seatTop.clone().addScaledVector(sd, -0.01), saddleC, 0.0152, 0.0152, 16));
    k.add('levers', rod(seatTop.clone().addScaledVector(sd, -0.004), seatTop.clone().addScaledVector(sd, 0.014), 0.0205, 0.0205, 18));
    k.add('seatpost', box(0.05, 0.016, 0.034, 0, saddleC.y + 0.006, saddleC.z));
    const rails = [-1, 1].map((s) => sweep([V(0.022 * s, saddleC.y + 0.03, saddleC.z - 0.1), V(0.022 * s, saddleC.y + 0.013, saddleC.z - 0.04), V(0.022 * s, saddleC.y + 0.013, saddleC.z + 0.04), V(0.012 * s, saddleC.y + 0.032, saddleC.z + 0.11)], [[0, 0.0035, 0.0035], [1, 0.0035, 0.0035]], 8, 14));
    k.add('levers', ...rails);
    k.add('saddle', sweep([V(0, saddleC.y + 0.052, saddleC.z - 0.135), V(0, saddleC.y + 0.04, saddleC.z - 0.05), V(0, saddleC.y + 0.038, saddleC.z + 0.05), V(0, saddleC.y + 0.034, saddleC.z + 0.135)], [[0, 0.05, 0.008], [0.12, 0.07, 0.015], [0.4, 0.05, 0.016], [0.7, 0.022, 0.015], [0.95, 0.018, 0.012], [1, 0.01, 0.006]], 18, 28));

    if (build.accessories.includes('bottle')) {
      const foot = V(0, ...shape.foot);
      const run = dtTop.clone().sub(foot).normalize();
      const off = V(0, run.z, -run.y).multiplyScalar(0.068);
      const a = foot.clone().lerp(dtTop, 0.36).add(off);
      const b = foot.clone().lerp(dtTop, 0.72).add(off);
      const u = b.clone().sub(a).normalize();
      k.add('bottle', sweep([a, b], [[0, 0.03, 0.03], [0.08, 0.034, 0.034], [0.7, 0.034, 0.034], [0.8, 0.029, 0.029], [1, 0.03, 0.03]], 20, 16), rod(b, b.clone().addScaledVector(u, 0.028), 0.02, 0.011, 14));
      k.add('hoses', ...[0.18, 0.5].map((t) => { const c = a.clone().lerp(b, t); return rod(c, c.clone().addScaledVector(u, 0.007), 0.0365, 0.0365, 20); }));
    }
    if (build.accessories.includes('toolstrap')) {
      const c = join.clone().lerp(ttTop, 0.36).add(V(0, 0.047, 0));
      k.add('strap', sweep([c.clone().add(V(0, 0.004, -0.055)), c.clone().add(V(0, 0.012, 0)), c.clone().add(V(0, 0.018, 0.055))], [[0, 0.022, 0.018], [0.2, 0.032, 0.026], [0.8, 0.03, 0.025], [1, 0.02, 0.016]], 14, 14));
      for (const z of [-0.02, 0.024]) k.add('hoses', box(0.069, 0.075, 0.018, 0, c.y - 0.008 + z * 0.12, c.z + z, -0.12));
    }

    k.flush(this.group, this.mats);
    this.addDecals(V(0, ...shape.foot), dtTop, hard);
    this.buildRear(hard);
  }

  /** The name, running up the middle of the down tube on both sides. */
  private addDecals(foot: THREE.Vector3, dtTop: THREE.Vector3, hard: boolean): void {
    const map = text(this.def.name.toUpperCase(), 112, '#ffffff', null, 640, 128, '900');
    const mat = this.mats.decal;
    mat.map?.dispose();
    mat.map = map;
    mat.transparent = true;
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -2;
    mat.needsUpdate = true;
    const dir = dtTop.clone().sub(foot).normalize();
    const c = foot.clone().lerp(dtTop, hard ? 0.5 : 0.47);
    const tube = hard ? 0.0205 : 0.0285;
    const h = hard ? 0.032 : 0.048;
    for (const s of [-1, 1]) {
      const g = new THREE.PlaneGeometry(h * 5, h, 1, 8);
      const p = g.getAttribute('position');
      // Wrap to the round tubes of the hardtail; box section is flat across the lettering.
      if (hard) for (let i = 0; i < p.count; i++) p.setZ(i, Math.sqrt(Math.max(0, tube * tube - p.getY(i) ** 2)) - tube);
      g.computeVertexNormals();
      const m = new THREE.Mesh(g, mat);
      m.userData.part = 'decal';
      // Local X runs down the tube on the left side and up it on the right, so both read forwards.
      const x = dir.clone().multiplyScalar(s > 0 ? -1 : 1);
      const z = V(s, 0, 0);
      m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, new THREE.Vector3().crossVectors(z, x), z));
      m.position.copy(c).setX(s * (tube + 0.0008));
      m.receiveShadow = true;
      this.group.add(m);
    }
  }

  private buildRear(hard: boolean): void {
    const { spec, def, build } = this;
    const ax = V(0, spec.rearAxle.y, spec.rearAxle.z);
    const R = spec.wheelRear;
    const axX = 0.079;
    const chainstay = (from: THREE.Vector3, r: number): Geo[] =>
      [-1, 1].map((s) => {
        const a = V(0.03 * s, from.y, from.z);
        return sweep([a, V(0.05 * s, a.y * 0.8 + ax.y * 0.2, a.z - 0.06), V(0.07 * s, a.y * 0.4 + ax.y * 0.6 - 0.004, ax.z * 0.62), V(axX * s, ax.y, ax.z)], [[0, r * 0.9, r * 1.6], [0.35, r * 0.72, r * 1.4], [0.8, r * 0.8, r * 1.15], [1, r * 0.7, r * 1.25]], 20, 22, hard ? 1 : BOX);
      });
    const dropouts = [-1, 1].map((s) => plate([[ax.z - 0.024, ax.y - 0.012], [ax.z - 0.01, ax.y + 0.026], [ax.z + 0.03, ax.y + 0.022], [ax.z + 0.04, ax.y - 0.012], [ax.z + 0.006, ax.y - 0.026]], 0.009, axX * s));

    this.rearFixed = new THREE.Group();
    this.group.add(this.rearFixed);
    const guard = (k: Kit): void => {
      if (!build.accessories.includes('guardR')) return;
      const g = new THREE.PlaneGeometry(1, 1, 8, 14);
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const u = p.getX(i) * 2;
        const v = p.getY(i) + 0.5;
        const a = 0.62 - v * 1.75;
        const q = R + 0.03 - 0.014 * u * u;
        p.setXYZ(i, u * 0.042 * (1 - 0.3 * v), ax.y + Math.cos(a) * q, ax.z + Math.sin(a) * q);
      }
      g.computeVertexNormals();
      const back = g.clone();
      const ix = back.index!;
      for (let i = 0; i < ix.count; i += 3) {
        const t = ix.getX(i);
        ix.setX(i, ix.getX(i + 1));
        ix.setX(i + 1, t);
      }
      back.computeVertexNormals();
      k.add('guards', g, back);
    };

    if (hard) {
      const k = new Kit();
      k.add('swingarm', ...chainstay(V(0, 0.004, -0.018), 0.0095), ...dropouts);
      for (const s of [-1, 1]) k.add('swingarm', sweep([V(0.012 * s, 0.372, -0.142), V(0.045 * s, 0.3, -0.2), V(0.068 * s, 0.16, -0.31), V(axX * s, ax.y + 0.012, ax.z)], [[0, 0.0075, 0.009], [1, 0.0075, 0.008]], 12, 20));
      k.add('swingarm', barrel(0.007, 0.085, 0, 0.27, -0.226, 10));
      k.add('calipers', caliper(axX - 0.03, ax.y + 0.075, ax.z + 0.075, -0.8));
      k.add('hubs', barrel(0.0075, 0.166, 0, ax.y, ax.z));
      guard(k);
      k.flush(this.rearFixed, this.mats);
      return;
    }

    const L = LINKAGES[def.id];
    this.linkage = new Linkage(L, [ax.y, ax.z]);
    const piv = V(0, L.pivot[0], L.pivot[1]);
    const inPivot = (g: THREE.Group, y: number, z: number): THREE.Group => {
      const inner = new THREE.Group();
      inner.position.set(0, -y, -z);
      g.add(inner);
      g.position.set(0, y, z);
      this.group.add(g);
      return inner;
    };

    // Swingarm.
    this.arm = new THREE.Group();
    const armK = new Kit();
    const dh = def.style === 'dh';
    armK.add('swingarm', ...chainstay(piv, dh ? 0.0165 : 0.0135), ...dropouts, barrel(0.0205, 0.062, 0, piv.y, piv.z));
    armK.add('swingarm', sweep([V(-0.045, piv.y - 0.002, piv.z - 0.062), V(0, piv.y + 0.002, piv.z - 0.05), V(0.045, piv.y - 0.002, piv.z - 0.062)], [[0, 0.014, 0.012], [1, 0.014, 0.012]], 10, 8));
    armK.add('calipers', caliper(axX - 0.03, ax.y + 0.07, ax.z + 0.082, -0.9));
    armK.add('hubs', barrel(0.0075, 0.166, 0, ax.y, ax.z), barrel(0.0095, 0.012, axX + 0.008, ax.y, ax.z), barrel(0.0095, 0.012, -axX - 0.008, ax.y, ax.z));
    armK.add('hoses', sweep([V(0.056, piv.y + 0.012, piv.z - 0.06), V(0.082, ax.y * 0.5 + piv.y * 0.5 + 0.02, ax.z * 0.6), V(axX - 0.01, ax.y + 0.055, ax.z + 0.12)], [[0, 0.0025, 0.0025], [1, 0.0025, 0.0025]], 6, 16));
    guard(armK);
    armK.flush(inPivot(this.arm, piv.y, piv.z), this.mats);

    // Seatstays: hung between axle and rocker, so the group is unit-free and re-aimed each frame.
    this.stay = new THREE.Group();
    const S = V(0, L.stay[0], L.stay[1]);
    const stK = new Kit();
    for (const s of [-1, 1]) stK.add('swingarm', sweep([V(axX * s, ax.y + 0.014, ax.z), V(0.076 * s, ax.y * 0.65 + S.y * 0.35, ax.z * 0.68 + S.z * 0.32), V(0.056 * s, ax.y * 0.22 + S.y * 0.78, ax.z * 0.22 + S.z * 0.78), V(0.038 * s, S.y, S.z)], [[0, 0.009, dh ? 0.02 : 0.015], [0.5, 0.009, dh ? 0.0235 : 0.0155], [1, 0.01, dh ? 0.0235 : 0.018]], 20, 22, BOX));
    stK.add('swingarm', sweep([V(-0.057, ax.y * 0.24 + S.y * 0.76, ax.z * 0.24 + S.z * 0.76), V(0.057, ax.y * 0.24 + S.y * 0.76, ax.z * 0.24 + S.z * 0.76)], [[0, 0.009, 0.013], [1, 0.009, 0.013]], 10, 4));
    stK.add('hubs', barrel(0.0095, 0.094, 0, S.y, S.z), barrel(0.0125, 0.178, 0, ax.y + 0.002, ax.z));
    stK.flush(inPivot(this.stay, ax.y, ax.z), this.mats);

    // Rocker plates either side.
    this.rocker = new THREE.Group();
    const rk = new Kit();
    const O = L.rockerPivot;
    const E = L.eye;
    const hull = roundedTriangle([[O[1], O[0]], [L.stay[1], L.stay[0]], [E[1], E[0]]], def.style === 'dh' ? 0.021 : 0.0175);
    const cx = (O[1] + L.stay[1] + E[1]) / 3;
    const cy = (O[0] + L.stay[0] + E[0]) / 3;
    for (const s of [-1, 1]) rk.add('link', plate(hull, 0.008, 0.0445 * s, [[cx, cy, 0.0095]], 0.002));
    rk.add('hubs', barrel(0.0085, 0.092, 0, E[0], E[1]), ...[-1, 1].flatMap((s) => [O, L.stay, E].map((q) => barrel(0.0115, 0.004, 0.051 * s, q[0], q[1]))));
    rk.flush(inPivot(this.rocker, O[0], O[1]), this.mats);

    this.buildShock();
  }

  private buildShock(): void {
    const shock = SHOCKS.find((s) => s.id === this.build.shock)!;
    const L = this.linkage!;
    L.solve(-this.spec.rear.sag);
    const full = L.shockLength;
    L.solve(this.spec.rear.travel - this.spec.rear.sag);
    const min = L.shockLength;
    this.mountP.set(0, L.def.mount[0], L.def.mount[1]);
    const big = shock.id !== 'slx';

    // Body: +Y from the frame mount towards the rocker.
    this.shockBody = new THREE.Group();
    const bodyLen = Math.min(min - 0.03, full * 0.56);
    const k = new Kit();
    const air = shock.spring === 'air';
    k.add('shock', barrel(0.0125, 0.024, 0, 0, 0), rod(V(0, 0.006, 0), V(0, 0.034, 0), 0.0185, 0.0205, 18));
    if (air) {
      k.add('shock', rod(V(0, 0.03, 0), V(0, bodyLen, 0), 0.0185, 0.0185, 22));
    } else {
      k.add('shock', rod(V(0, 0.03, 0), V(0, bodyLen, 0), 0.0165, 0.0165, 20));
      // Threaded preload collar.
      k.add('levers', rod(V(0, 0.046, 0), V(0, 0.053, 0), 0.0275, 0.0275, 24));
    }
    if (big) {
      // Piggyback reservoir with adjuster knobs.
      const z = -0.041;
      k.add('shock', box(0.024, 0.026, 0.045, 0, 0.022, z * 0.55), rod(V(0, 0.012, z), V(0, Math.min(0.11, bodyLen * 0.85), z), 0.0165, 0.0165, 18));
      k.add('spring', rod(V(0, 0.05, z), V(0, 0.062, z), 0.0169, 0.0169, 18));
      k.add('levers', barrel(0.006, 0.03, 0.008, 0.026, z * 0.5, 10));
    }
    k.flush(this.shockBody, this.mats);
    this.shockBody.position.copy(this.mountP);
    this.group.add(this.shockBody);

    // Shaft and eyelet: +Y from the rocker end back towards the body.
    this.shaft = new THREE.Group();
    const sk = new Kit();
    sk.add('shock', barrel(0.0125, 0.024), rod(V(0, 0.008, 0), V(0, 0.022, 0), 0.013, 0.016, 16));
    if (air) {
      const can = full * 0.46;
      sk.add('spring', sweep([V(0, 0.018, 0), V(0, can, 0)], [[0, 0.021, 0.021], [0.08, 0.0262, 0.0262], [0.9, 0.0262, 0.0262], [1, 0.0225, 0.0225]], 24, 20));
      sk.add('stanchion', rod(V(0, can * 0.6, 0), V(0, full - 0.06, 0), 0.0178, 0.0178, 20));
      sk.add('levers', rod(V(0.026, 0.05, 0), V(0.034, 0.05, 0), 0.004, 0.004, 8));
    } else {
      sk.add('stanchion', rod(V(0, 0.02, 0), V(0, full - bodyLen + 0.03, 0), 0.0058, 0.0058, 12));
      sk.add('levers', rod(V(0, 0.022, 0), V(0, 0.027, 0), 0.0275, 0.0275, 24));
      sk.add('saddle', rod(V(0, 0.027, 0), V(0, 0.045, 0), 0.0105, 0.0075, 12));
    }
    sk.flush(this.shaft, this.mats);
    this.group.add(this.shaft);

    if (!air) {
      // Coil wound over unit length, squeezed between the two collars.
      this.springLen = full - 0.08;
      const turns = 6.8;
      const steps = 150;
      class Helix extends THREE.Curve<THREE.Vector3> {
        constructor(private len: number) {
          super();
        }
        override getPoint(t: number, out = new THREE.Vector3()): THREE.Vector3 {
          const a = t * turns * Math.PI * 2;
          return out.set(Math.cos(a) * 0.0245, (t - 0.5) * this.len, Math.sin(a) * 0.0245);
        }
      }
      const g = new THREE.TubeGeometry(new Helix(this.springLen), steps, 0.0062, 10);
      const m = new THREE.Mesh(g, this.mats.spring);
      m.userData.part = 'spring';
      m.castShadow = true;
      this.coil = new THREE.Group();
      this.coil.add(m);
      this.group.add(this.coil);
    }
  }

  // --- Drivetrain ---------------------------------------------------------------------------

  private get ringR(): number {
    return this.def.style === 'dh' ? 0.071 : 0.062;
  }

  private buildDrivetrain(): void {
    const { build, def } = this;
    this.cranks = new THREE.Group();
    this.group.add(this.cranks);
    const k = new Kit();
    const holes: [number, number, number][] = Array.from({ length: 5 }, (_, i) => {
      const a = (i / 5) * Math.PI * 2;
      return [Math.cos(a) * this.ringR * 0.66, Math.sin(a) * this.ringR * 0.66, this.ringR * 0.2];
    });
    // The drive side is the rider's right.
    k.add('ring', plate(toothed(32, this.ringR, 0.006), 0.003, -0.051, holes, 0));
    k.add('cranks', barrel(0.0125, 0.136));
    for (const s of [-1, 1]) {
      const pts = [V(0.066 * s, 0, 0), V(0.072 * s, -CRANK * 0.5 * s, 0), V(0.079 * s, -CRANK * s, 0)];
      const g = sweep([V(0.066 * s, 0.016 * s, 0), ...pts.slice(1), V(0.08 * s, (-CRANK - 0.012) * s, 0)], [[0, 0.008, 0.017], [0.1, 0.0095, 0.018], [0.5, 0.0082, 0.0125], [0.94, 0.0085, 0.013], [1, 0.006, 0.009]], 12, 18);
      k.add('cranks', g);
    }
    k.flush(this.cranks, this.mats);
    for (const s of [-1, 1]) {
      const p = new THREE.Group();
      const pk = new Kit();
      const w = 0.098;
      const bars: Geo[] = [box(w, 0.013, 0.012, 0, 0, 0.044), box(w, 0.013, 0.012, 0, 0, -0.044), box(0.012, 0.013, 0.1, w / 2 - 0.006, 0, 0), box(0.012, 0.013, 0.1, -w / 2 + 0.006, 0, 0), barrel(0.0085, w), box(w, 0.009, 0.009, 0, 0, 0.022), box(w, 0.009, 0.009, 0, 0, -0.022)];
      pk.add('pedals', ...bars);
      const pins: Geo[] = [];
      for (const z of [-0.044, 0.044, -0.022, 0.022]) for (const x of [-0.042, -0.014, 0.014, 0.042]) for (const y of [-1, 1]) pins.push(rod(V(x, 0.005 * y, z), V(x, 0.0105 * y, z), 0.0016, 0.0016, 5));
      pk.add('levers', ...pins);
      pk.flush(p, this.mats);
      p.position.set(0.139 * s, -CRANK * s, 0);
      this.cranks.add(p);
      this.pedals.push(p);
    }

    const fixed = new Kit();
    if (build.accessories.includes('chainguide')) {
      const a0: [number, number][] = [];
      for (let i = 0; i <= 14; i++) {
        const a = -2.7 + (i / 14) * 1.75;
        a0.push([Math.cos(a) * (this.ringR + 0.014), Math.sin(a) * (this.ringR + 0.014)]);
      }
      for (let i = 14; i >= 0; i--) {
        const a = -2.7 + (i / 14) * 1.75;
        a0.push([Math.cos(a) * (this.ringR - 0.012), Math.sin(a) * (this.ringR - 0.012)]);
      }
      fixed.add('bash', plate(a0, 0.008, -0.061), box(0.026, 0.02, 0.034, -0.051, this.ringR + 0.012, -0.012, 0.15), plate([[-0.03, 0.02], [0.0, 0.035], [-0.004, this.ringR + 0.014], [-0.024, this.ringR + 0.014]], 0.004, -0.042));
    }
    if (def.id === 'magpie') {
      const [y, z] = LINKAGES.magpie.pivot;
      fixed.add('ring', plate(toothed(16, 0.026, 0.005).map(([pz, py]) => [pz + z + 0.01, py + y + 0.016]), 0.003, -0.051, [], 0));
    }
    fixed.flush(this.group, this.mats);

    // Chain runs: top, bottom to lower jockey, and the short loop through the cage.
    this.chain = new THREE.InstancedMesh(linkGeometry(), this.mats.chain, LINKS);
    this.chain.userData.part = 'chain';
    this.chain.castShadow = true;
    this.group.add(this.chain);
    // Derailleur hangs off the dropout and travels with the wheel.
    this.mech = new THREE.Group();
    const mk = new Kit();
    mk.add('mech', sweep([V(-0.083, -0.012, 0.004), V(-0.09, -0.034, -0.004), V(-0.078, -0.06, 0.016)], [[0, 0.007, 0.008], [0.5, 0.0095, 0.011], [1, 0.009, 0.011]], 12, 12));
    for (const x of [-0.068, -0.058]) mk.add('mech', plate([[0.004, -0.05], [0.026, -0.05], [0.052, -0.118], [0.032, -0.13], [0.024, -0.124]], 0.002, x));
    mk.add('ring', plate(toothed(12, 0.016, 0.004).map(([z, y]) => [z + 0.015, y - 0.062]), 0.0025, -0.063, [], 0), plate(toothed(12, 0.016, 0.004).map(([z, y]) => [z + 0.038, y - 0.114]), 0.0025, -0.063, [], 0));
    mk.flush(this.mech, this.mats);
    this.group.add(this.mech);
  }

  private mech!: THREE.Group;

  // --- Animation ------------------------------------------------------------------------

  poseFrom(sim: BikeSim, crank: number): void {
    this.pose({ rearX: sim.rear.x, frontX: sim.front.x, rearAngle: sim.rear.angle, frontAngle: sim.front.angle, steer: sim.barAngle, crank });
  }

  pose(s: BikePose): void {
    const { spec, a, b, c } = this;
    const dy = s.rearX - spec.rear.sag;
    let ay = spec.rearAxle.y + dy;
    let az = spec.rearAxle.z;
    if (this.linkage) {
      const L = this.linkage;
      const st = L.solve(dy);
      [ay, az] = st.axle;
      this.arm!.rotation.x = st.arm;
      this.rocker!.rotation.x = st.rocker;
      const g = this.stay!;
      g.position.set(0, ay, az);
      const a0 = Math.atan2(L.def.stay[0] - spec.rearAxle.y, L.def.stay[1] - spec.rearAxle.z);
      g.rotation.x = a0 - Math.atan2(st.stay[0] - ay, st.stay[1] - az);
      a.copy(this.mountP);
      b.set(0, st.eye[0], st.eye[1]);
      const ang = Math.atan2(b.z - a.z, b.y - a.y);
      this.shockBody!.rotation.x = ang;
      this.shaft!.position.copy(b);
      this.shaft!.rotation.x = ang + Math.PI;
      if (this.coil) {
        c.subVectors(b, a).normalize();
        a.addScaledVector(c, 0.053);
        b.addScaledVector(c, -0.027);
        span(this.coil, a, b, false);
        this.coil.scale.y = a.distanceTo(b) / this.springLen;
      }
    } else this.rearFixed.position.y = 0;
    if (!this.linkage) {
      ay = spec.rearAxle.y;
      // A hardtail has no travel: what the physics calls travel is tyre squash, so lift the wheel slightly.
      ay += Math.max(-0.01, Math.min(0.012, dy * 0.3));
    }
    this.rearWheel.position.set(0, ay, az);
    this.rearWheel.rotation.x = s.rearAngle;
    this.steer.rotation.y = s.steer;
    this.lowers.position.y = s.frontX - spec.front.sag;
    this.frontWheel.rotation.x = s.frontAngle;
    this.cranks.rotation.x = s.crank;
    for (const p of this.pedals) p.rotation.x = -s.crank;

    // Chain.
    this.mech.position.set(0, ay, az);
    const x = -0.051;
    const cog = 0.034;
    const R = this.ringR;
    const runs: [number, number, number, number][] =
      this.def.id === 'magpie'
        ? [
            [LINKAGES.magpie.pivot[0] + 0.044, LINKAGES.magpie.pivot[1] + 0.014, ay + cog, az],
            [LINKAGES.magpie.pivot[0] + 0.03, LINKAGES.magpie.pivot[1] + 0.034, 0.03, R],
          ]
        : [[R, -0.004, ay + cog, az]];
    runs.push([-R, 0.002, ay - 0.13, az + 0.036], [ay - 0.1, az + 0.046, ay - 0.05, az + 0.004]);
    // Lay links along each run; `travel` slides them on as the cranks turn.
    const pitch = 0.0254;
    const travel = ((((s.crank * R) % pitch) + pitch) % pitch);
    let n = 0;
    for (const [y0, z0, y1, z1] of runs) {
      a.set(x, y0, z0);
      b.set(x, y1, z1);
      const len = a.distanceTo(b);
      c.subVectors(b, a).divideScalar(len || 1);
      this.linkQ.setFromUnitVectors(Z, c);
      for (let d = travel; d < len && n < LINKS; d += pitch) {
        this.linkM.compose(this.linkP.copy(a).addScaledVector(c, d), this.linkQ, ONE);
        this.chain.setMatrixAt(n++, this.linkM);
      }
    }
    this.chain.count = n;
    this.chain.instanceMatrix.needsUpdate = true;
  }

  /** Which paint part a ray hits, for picking parts by clicking the bike. */
  pick(ray: THREE.Raycaster): PartId | null {
    for (const h of ray.intersectObject(this.group, true)) if (h.object.userData.part) return h.object.userData.part as PartId;
    return null;
  }

  setNumberColour(c: string): void {
    if (this.numberMesh) (this.numberMesh.material as THREE.MeshStandardMaterial).color.set(c);
  }
}

/** Convex outline of three circles of radius r, as [z, y] points. */
function roundedTriangle(p: [number, number][], r: number): [number, number][] {
  const pts: [number, number][] = [];
  for (const [z, y] of p) for (let i = 0; i < 16; i++) pts.push([z + Math.cos((i / 16) * Math.PI * 2) * r, y + Math.sin((i / 16) * Math.PI * 2) * r]);
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: [number, number], a: [number, number], b: [number, number]): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list: [number, number][]): [number, number][] => {
    const h: [number, number][] = [];
    for (const q of list) {
      while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], q) <= 0) h.pop();
      h.push(q);
    }
    h.pop();
    return h;
  };
  return [...half(pts), ...half([...pts].reverse())];
}

