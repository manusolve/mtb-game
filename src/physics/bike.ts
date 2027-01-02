/**
 * Downhill bike dynamics.
 *
 * The bike + rider is a 6-DOF rigid body carried on two independently suspended wheels, plus
 * one extra degree of freedom: the rider's mass sliding along the bike's up axis on their legs.
 * That extra DOF is what makes pumping, pre-loading and bunny-hopping emerge from the physics
 * rather than being scripted: extending the legs through a trough or down a backside raises tyre
 * load where the ground normal points forward, and the work done by the legs becomes speed.
 *
 * Units are SI. Axes of the bike frame: +X left, +Y up, +Z forward; origin at the bottom bracket.
 */
import { Vector3 } from 'three';
import { type BikeSpec, DEFAULT_SPEC, type SuspensionSpec } from '../bike/spec';
import type { Surface } from '../world/track';
import { JOINTS, riderPose } from './pose';
import { Ragdoll } from './ragdoll';

export interface Terrain {
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, out: { x: number; y: number; z: number }): void;
  surfaceAt(x: number, z: number): Surface;
  /**
   * Optional solid obstacles: trunks, boulders, posts. Returns penetration depth and outward normal.
   * `y` is the lowest point of whatever is being tested, so it can pass over things it clears.
   */
  obstacleAt?(x: number, z: number, radius: number, out: Obstacle, y?: number): boolean;
}

export type ObstacleKind = 'tree' | 'rock' | 'post' | 'truck' | 'soft';

export interface Obstacle {
  nx: number;
  nz: number;
  pen: number;
  /** What was hit. Soft things (tape and its stakes) shove and slow the bike but never crash it. */
  kind?: ObstacleKind;
}

export interface Controls {
  /** -1 (left) .. +1 (right). */
  steer: number;
  /** Rider weight shift: -1 (back) .. +1 (forward). Pitches the bike in the air. */
  lean: number;
  /** 0..1 pedalling effort. */
  pedal: number;
  /** 0..1 front and rear brake levers. */
  brakeFront: number;
  brakeRear: number;
  /** -1 (crouch / absorb / pre-load) .. +1 (extend / push / pop). */
  pump: number;
  /** -1..+1: kick the rear wheel out to the left / right. Whips in the air, slides on the ground. */
  flick: number;
}

export function neutralControls(): Controls {
  return { steer: 0, lean: 0, pedal: 0, brakeFront: 0, brakeRear: 0, pump: 0, flick: 0 };
}

export type CrashReason = 'fall' | 'impact' | 'otb' | 'sideways' | 'tree' | 'rock' | 'post' | 'truck' | 'out';

export type SimEvent =
  | { type: 'takeoff' }
  | {
      type: 'land';
      impact: number;
      airTime: number;
      /** Straight line from where the back tyre left the ground to where it came down (m), as a tape would measure it. */
      distance: number;
      /** Highest the back tyre got above the take-off point (m). */
      height: number;
      whip: number;
      /** Whole flips made: positive backwards, negative forwards. */
      flips: number;
    }
  | { type: 'crash'; reason: CrashReason };

export const G = 9.81;
export const M_RIDER = 78;
const I_WHEEL = 0.16;
/** Combined centre of mass in the bike frame with the rider in the neutral attack position. */
const COM_Y = 0.665;
const COM_Z = 0.075;
/** Centre of mass of the bare bike, used once the rider has parted company with it. */
const BIKE_COM_Y = 0.26;
const BIKE_COM_Z = 0.14;
/** Extra leg damping when the rider is soaking up the trail rather than pushing. */
const LEG = 1100;
const K_BUMP = 250000;
export const S_MIN = -0.3;
export const S_MAX = 0.1;
const CD_A = 0.42;
const RHO = 1.2;
const MAX_LEAN = (57 * Math.PI) / 180;
/** Share of the tyres' grip a rider will lean on, leaving some for bumps and braking. */
const LEAN_GRIP = 0.7;
/** Side grip above the surface's own friction: arcade bite, so corners can be carved hard. */
const CORNER_GRIP = 1.6;
/** After touchdown the suspension and legs return slowly for this long, so the bike does not spring back up. */
const SETTLE = 0.9;
/** Tightest turn at walking pace (1/m), and the fastest the bike will be swung round (rad/s). */
const SLOW_CURVE = 1 / 2.9;
const YAW_LIMIT = 2.2;
/** Bar angle taken off per rad/s of unasked-for swing. */
const SWING_EASE = 0.22;
/** Most a tape or stake can slow the bike (m/s^2): enough to hold a brush, not a full-speed hit. */
const SOFT_HOLD = 15;
/** Share of the turn given up under full braking. */
const BRAKE_EASE = 0.42;
/** Most side force (in multiples of tyre grip) the lean may use to turn about the tyre contacts. */
const PIVOT_CAP = 6;
/** Bar angle (rad) shown for full stick: slow, and at speed. */
const BAR_SLOW = 0.62;
const BAR_FAST = 0.44;
/** Yaw of a full whip held at the end of the stick (rad). */
const WHIP_MAX = 1.52;
/** Holding the stick this long at a full whip commits to a spin (s). */
const SPIN_COMMIT = 0.12;
const SPIN_RATE = 7.5;
/** Touching down further than this out of line with travel, either way round, throws the rider (rad). */
const SIDEWAYS = 1.05;
/** Nose-down angle against the slope, back wheel up, from which there is no recovering (rad). */
const OTB_ANGLE = 0.65;

/** Angle wrapped to -PI..PI. */
const wrap = (a: number): number => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));
const N_SAMPLES = 9;
const SAMPLE_STEP = (17.5 * Math.PI) / 180;
const SAMPLE_COS: number[] = [];
const SAMPLE_SIN: number[] = [];
for (let k = 0; k < N_SAMPLES; k++) {
  SAMPLE_COS.push(Math.cos((k - 4) * SAMPLE_STEP));
  SAMPLE_SIN.push(Math.sin((k - 4) * SAMPLE_STEP));
}

function springCurve(w: Wheel, x: number): number {
  const { travel, progression } = w.sus;
  const r = x / travel;
  let f = w.k * x * (1 + progression * r * r * r);
  if (x > travel) f += K_BUMP * (x - travel);
  return f;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Saturating tyre curve: unit initial slope, peak of 1, falling to ~0.9 when fully sliding. */
function tyreCurve(x: number): number {
  return Math.sin(1.3 * Math.atan(0.769 * x));
}

export class Wheel {
  /** Suspension compression (m). */
  x = 0;
  /** Wheel angular velocity (rad/s) and accumulated rotation for rendering. */
  spin = 0;
  angle = 0;
  grounded = false;
  locked = false;
  /** Ground normal force (N). */
  load = 0;
  /** Sideways sliding speed (m/s) once the tyre has let go; 0 while gripping. */
  slide = 0;
  nx = 0;
  ny = 1;
  nz = 0;
  /** Contact point in world space. */
  cx = 0;
  cy = 0;
  cz = 0;
  surface: Surface | null = null;
  readonly k: number;
  constructor(
    readonly front: boolean,
    readonly sus: SuspensionSpec,
    /** Spring rate that gives the intended sag under `staticLoad`. */
    staticLoad: number,
    readonly r: number,
  ) {
    this.k = staticLoad / (sus.sag * (1 + sus.progression * (sus.sag / sus.travel) ** 3));
  }
}

/** Points on bike and rider (bike frame) that end the run if they touch the ground. */
const BODY_POINTS: [number, number, number, boolean][] = [
  [0, 1.2, 0.38, true],
  [0, 0.72, -0.12, true],
  [0.38, 0.72, 0.52, false],
  [-0.38, 0.72, 0.52, false],
];

/** Hard points of the bare bike that hit the ground in a crash: x, y, z. */
const WRECK_POINTS: [number, number, number][] = [
  [0.4, 0.72, 0.47],
  [-0.4, 0.72, 0.47],
  [0.07, 0.52, -0.3],
  [-0.07, 0.52, -0.3],
  [0.19, -0.1, 0.12],
  [-0.19, 0.1, -0.12],
  [0, -0.06, 0],
];

export class BikeSim {
  // Rigid body state (world space). Position is the combined centre of mass.
  px = 0;
  py = 0;
  pz = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  qx = 0;
  qy = 0;
  qz = 0;
  qw = 1;
  wx = 0;
  wy = 0;
  wz = 0;
  /** Rider offset along the bike's up axis from the neutral stance, and its rate. */
  s = 0;
  sd = 0;
  /** Rider fore/aft weight shift (m). */
  shift = 0;
  /** Steering angle at the bars (rad, + = left). */
  steer = 0;
  /** Bar angle as shown: what the rider's hands are doing, which at speed is far more than `steer`. */
  barAngle = 0;
  /** 0..1 how far into an out-of-the-saddle sprint the rider is. */
  sprint = 0;
  /** Extra help staying composed in the air and on landing. */
  airHelp = false;
  crank = 0;
  spec!: BikeSpec;
  rear!: Wheel;
  front!: Wheel;
  private M = 0;
  private RM = 0;
  private iPitch = 30;
  private iYaw = 9;
  private iRoll = 13;
  /** Steering quickness relative to a neutral bike: short wheelbase and little trail turn in faster. */
  private agility = 1;

  crashed = false;
  crashReason: CrashReason | null = null;
  /** Free-flying rider after a crash. */
  readonly ragdoll = new Ragdoll();
  /** Crank angle as drawn, so the ragdoll starts exactly where the rider was. */
  crankPose = Math.PI / 2;
  private pose = Array.from({ length: JOINTS }, () => new Vector3());

  // Telemetry for rendering, audio and HUD.
  speed = 0;
  leanAngle = 0;
  airborne = false;
  airTime = 0;
  loadFactor = 1;
  /** Total ground force in units of body weight. */
  gForce = 1;
  pedalling = false;
  /** Yaw of the bike relative to its direction of travel (rad). Keeps counting through spins. */
  whipAngle = 0;
  /** Rolling backwards, tail first. */
  fakie = false;
  /** 0..1 how exposed the rider is to going over the bars: steep ground with the weight not back. */
  exposure = 0;
  private slopePitch = 0;
  private spinHold = 0;
  private spinAngle: number | null = null;
  private airBase = 0;
  /** Flip in progress: how far round (rad, + = backwards) and where it is meant to stop. */
  private flip = 0;
  private flipTarget: number | null = null;
  private flipHold = 0;
  private neutralAt = 0;
  private clock = 0;
  events: SimEvent[] = [];

  private steerIn = 0;
  /** Grip of the ground under the tyres, smoothed: what the rider expects to be able to lean on. */
  private feelMu = 0.9;
  /** Bank of the ground across the bike (rad, + = higher on the right, supporting a left turn). */
  private feelBank = 0;
  /** Bunny hop: seconds since the legs fired, or -1. */
  private hopT = -1;
  private hopPower = 0;
  private sinceCrouch = 1;
  private crouchTime = 0;
  /** Seconds until touchdown, and the pitch of the ground there. */
  private landIn = 9;
  private landPitch = 0;
  private spotTimer = 0;
  private sCmd = 0;
  /** Time left settling after a landing. */
  private settle = 0;
  private fuFilt = 0;
  private overload = 0;
  private maxWhip = 0;
  /** Where the back tyre last touched, and where it is now: its lowest point in the air, the contact on the ground. */
  private takeoff = { x: 0, y: 0, z: 0 };
  private tyre = { x: 0, y: 0, z: 0 };
  private peak = 0;
  /** A landing waiting for the back wheel to come down before it can be measured. */
  private pending: { impact: number; airTime: number; whip: number; flips: number; wait: number } | null = null;
  private flying = false;
  private nTmp = { x: 0, y: 1, z: 0 };
  private obs: Obstacle = { nx: 0, nz: 0, pen: 0 };
  // Rotation matrix (columns are the bike's left, up and forward axes in world space).
  private lx = 1;
  private ly = 0;
  private lz = 0;
  private ux = 0;
  private uy = 1;
  private uz = 0;
  private fx = 0;
  private fy = 0;
  private fz = 1;
  // Force / torque accumulators.
  private Fx = 0;
  private Fy = 0;
  private Fz = 0;
  private Tx = 0;
  private Ty = 0;
  private Tz = 0;

  constructor(
    private terrain: Terrain,
    spec: BikeSpec = DEFAULT_SPEC,
  ) {
    this.setSpec(spec);
  }

  setSpec(spec: BikeSpec): void {
    this.spec = spec;
    this.M = M_RIDER + spec.mass;
    this.RM = M_RIDER / this.M;
    const load = this.M * G;
    const front = (load * (COM_Z - spec.rearAxle.z)) / spec.wheelbase;
    this.front = new Wheel(true, spec.front, front / spec.forkAxis.y, spec.wheelFront);
    this.rear = new Wheel(false, spec.rear, load - front, spec.wheelRear);
    // Wheels are the bike's far-flung mass, so its share of inertia goes with wheelbase squared.
    const k = (spec.mass / 16) * (spec.wheelbase / 1.27) ** 2;
    this.iPitch = 24 + 6 * k;
    this.iYaw = 4 + 5 * k;
    this.iRoll = 11 + 2 * (spec.mass / 16);
    this.agility = clamp((1.27 / spec.wheelbase) ** 1.6 * (0.133 / spec.trail) ** 0.6, 0.7, 1.4);
  }

  setTerrain(t: Terrain): void {
    this.terrain = t;
  }

  /** Place the bike on the ground at (x, z) facing along (dirX, dirZ), rolling at `speed`. */
  reset(x: number, z: number, dirX: number, dirZ: number, speed: number): void {
    const t = this.terrain;
    const dl = Math.hypot(dirX, dirZ);
    dirX /= dl;
    dirZ /= dl;
    const rxw = x + dirX * this.spec.rearAxle.z;
    const rzw = z + dirZ * this.spec.rearAxle.z;
    const fxw = x + dirX * this.spec.frontAxle.z;
    const fzw = z + dirZ * this.spec.frontAxle.z;
    const hr = t.heightAt(rxw, rzw);
    const hf = t.heightAt(fxw, fzw);
    let Fx = fxw - rxw;
    let Fy = hf - hr;
    let Fz = fzw - rzw;
    const fl = Math.hypot(Fx, Fy, Fz);
    Fx /= fl;
    Fy /= fl;
    Fz /= fl;
    // left = up x forward, flattened to horizontal
    const Lx = dirZ;
    const Lz = -dirX;
    // up = forward x left
    const Ux = Fy * Lz - Fz * 0;
    const Uy = Fz * Lx - Fx * Lz;
    const Uz = Fx * 0 - Fy * Lx;
    this.setBasis(Lx, 0, Lz, Ux, Uy, Uz, Fx, Fy, Fz);
    const bbH = this.spec.bb;
    const ox = rxw + Fx * -this.spec.rearAxle.z + Ux * bbH;
    const oy = hr + Fy * -this.spec.rearAxle.z + Uy * bbH;
    const oz = rzw + Fz * -this.spec.rearAxle.z + Uz * bbH;
    this.px = ox + Ux * COM_Y + Fx * COM_Z;
    this.py = oy + Uy * COM_Y + Fy * COM_Z;
    this.pz = oz + Uz * COM_Y + Fz * COM_Z;
    this.vx = Fx * speed;
    this.vy = Fy * speed;
    this.vz = Fz * speed;
    this.wx = this.wy = this.wz = 0;
    this.s = this.sd = this.sCmd = this.shift = this.steer = this.steerIn = 0;
    this.barAngle = this.sprint = 0;
    this.hopT = -1;
    this.sinceCrouch = 1;
    this.feelBank = 0;
    this.landIn = 9;
    this.spotTimer = 0;
    this.settle = 0;
    this.rear.x = this.spec.rear.sag;
    this.front.x = this.spec.front.sag;
    for (const w of [this.rear, this.front]) {
      w.spin = speed / w.r;
      w.grounded = true;
      w.locked = false;
      w.load = 0;
      w.slide = 0;
      w.nx = 0;
      w.ny = 1;
      w.nz = 0;
    }
    this.crashed = false;
    this.crashReason = null;
    this.airborne = false;
    this.flying = false;
    this.pending = null;
    this.airTime = 0;
    this.loadFactor = 1;
    this.fuFilt = this.M * G;
    this.overload = 0;
    this.maxWhip = 0;
    this.whipAngle = this.exposure = this.slopePitch = this.spinHold = this.clock = 0;
    this.flip = this.flipHold = this.neutralAt = 0;
    this.flipTarget = null;
    this.spinAngle = null;
    this.fakie = false;
    this.speed = speed;
    this.events.length = 0;
  }

  private setBasis(lx: number, ly: number, lz: number, ux: number, uy: number, uz: number, fx: number, fy: number, fz: number): void {
    // Rotation matrix with columns (l, u, f) -> quaternion.
    const tr = lx + uy + fz;
    let qw: number, qx: number, qy: number, qz: number;
    if (tr > 0) {
      const S = Math.sqrt(tr + 1) * 2;
      qw = 0.25 * S;
      qx = (uz - fy) / S;
      qy = (fx - lz) / S;
      qz = (ly - ux) / S;
    } else if (lx > uy && lx > fz) {
      const S = Math.sqrt(1 + lx - uy - fz) * 2;
      qw = (uz - fy) / S;
      qx = 0.25 * S;
      qy = (ux + ly) / S;
      qz = (fx + lz) / S;
    } else if (uy > fz) {
      const S = Math.sqrt(1 + uy - lx - fz) * 2;
      qw = (fx - lz) / S;
      qx = (ux + ly) / S;
      qy = 0.25 * S;
      qz = (fy + uz) / S;
    } else {
      const S = Math.sqrt(1 + fz - lx - uy) * 2;
      qw = (ly - ux) / S;
      qx = (fx + lz) / S;
      qy = (fy + uz) / S;
      qz = 0.25 * S;
    }
    this.qx = qx;
    this.qy = qy;
    this.qz = qz;
    this.qw = qw;
    this.updateAxes();
  }

  private updateAxes(): void {
    const { qx: x, qy: y, qz: z, qw: w } = this;
    this.lx = 1 - 2 * (y * y + z * z);
    this.ly = 2 * (x * y + z * w);
    this.lz = 2 * (x * z - y * w);
    this.ux = 2 * (x * y - z * w);
    this.uy = 1 - 2 * (x * x + z * z);
    this.uz = 2 * (y * z + x * w);
    this.fx = 2 * (x * z + y * w);
    this.fy = 2 * (y * z - x * w);
    this.fz = 1 - 2 * (x * x + y * y);
  }

  /** Bike-frame point -> world position. */
  toWorld(x: number, y: number, z: number, out: { x: number; y: number; z: number }): void {
    const cy = y - (this.crashed ? BIKE_COM_Y : COM_Y + this.RM * this.s);
    const cz = z - (this.crashed ? BIKE_COM_Z : COM_Z + this.RM * this.shift);
    out.x = this.px + this.lx * x + this.ux * cy + this.fx * cz;
    out.y = this.py + this.ly * x + this.uy * cy + this.fy * cz;
    out.z = this.pz + this.lz * x + this.uz * cy + this.fz * cz;
  }

  get forward(): { x: number; y: number; z: number } {
    return { x: this.fx, y: this.fy, z: this.fz };
  }

  get up(): { x: number; y: number; z: number } {
    return { x: this.ux, y: this.uy, z: this.uz };
  }

  step(dt: number, c: Controls): void {
    if (this.crashed) {
      this.stepWreck(dt);
      return;
    }
    this.updateAxes();
    const { lx, ly, lz, ux, uy, uz, fx, fy, fz } = this;

    // --- Rider inputs -> actuators -------------------------------------------------------
    // Hands are unhurried at walking pace and quick at speed, and always ease into the new angle.
    this.clock += dt;
    // Hands are unhurried at walking pace and quicker at speed, and always ease into the new angle.
    const pace = smoothstep(2, 9, this.speed);
    // Riding backwards everything answers late.
    const clumsy = this.fakie ? 0.3 : 1;
    const quick = (5 + 6.5 * pace) * this.agility * clumsy;
    const ease = (c.steer - this.steerIn) * (1 - Math.exp((-dt * this.agility * clumsy) / (0.095 - 0.075 * pace)));
    this.steerIn += clamp(ease, -quick * dt, quick * dt);
    const brakeF = clamp(c.brakeFront, 0, 1);
    const brakeR = clamp(c.brakeRear, 0, 1);
    const stick = clamp(c.lean, -1, 1);
    // The hips can go a long way back off the saddle, but not so far forward.
    const shiftTarget = clamp(stick * (stick < 0 ? 0.24 : 0.16) - 0.15 * brakeF + 0.05 * clamp(c.pedal, 0, 1), -0.3, 0.2);
    this.shift += (shiftTarget - this.shift) * (1 - Math.exp(-dt * 9));

    // Horizontal heading frame.
    let hx = fx;
    let hz = fz;
    const hl = Math.hypot(hx, hz);
    if (hl > 1e-4) {
      hx /= hl;
      hz /= hl;
    } else {
      hx = ux > 0 ? -1 : 1;
      hz = 0;
    }
    // Horizontal left, and the "upright" axis perpendicular to the bike's forward axis.
    const sx = hz;
    const sz = -hx;
    const kx = fy * sz;
    const ky = fz * sx - fx * sz;
    const kz = -fy * sx;
    const lean = Math.atan2(ux * sx + uz * sz, ux * kx + uy * ky + uz * kz);
    // Mid-flip "which way is up" means nothing.
    const flipping = this.flipTarget !== null && Math.abs(this.flipTarget - this.flip) > 0.5;
    this.leanAngle = flipping ? 0 : lean;
    const vf = this.vx * hx + this.vz * hz;
    const speed = Math.hypot(this.vx, this.vy, this.vz);
    this.speed = speed;
    const load = this.loadFactor;
    if (this.rear.grounded || this.front.grounded) {
      if (vf < -1.2) this.fakie = true;
      else if (vf > 0.3) this.fakie = false;
      const w = this.front.grounded ? this.front : this.rear;
      const slope = Math.atan2(-(w.nx * hx + w.nz * hz), Math.max(0.2, w.ny));
      this.slopePitch += (slope - this.slopePitch) * (1 - Math.exp(-dt * 10));
    }
    // Weight back takes the danger out of a steep; sitting neutral or forward does not.
    const steep = smoothstep(0.24, 0.48, -this.slopePitch);
    this.exposure = this.fakie ? 0 : steep * clamp(0.6 + (stick > 0 ? 0.4 * stick : 1.0 * stick), 0, 1);
    const wobble = this.fakie ? smoothstep(1, 9, -vf) : 0;

    // Steering: the rider asks for a path curvature, leans the bike towards the matching lean
    // angle, and the bars follow the curvature that keeps the current lean in balance.
    const v2 = Math.max(vf * vf, 0.25);
    this.feelGround(dt, sx, sz);
    // Braking needs some of the grip, so a braked turn runs a little wider instead of spinning out.
    const braked = 1 - BRAKE_EASE * Math.max(brakeF, brakeR);
    const kWant = -this.steerIn * this.maxCurvature(-this.steerIn, v2) * braked;
    const leanTarget = clamp(Math.atan((vf * vf * kWant) / G), -MAX_LEAN, MAX_LEAN);
    const blend = smoothstep(1.5, 4.5, vf);
    const kBal = (G * Math.tan(clamp(lean, -1.1, 1.1))) / Math.max(vf * vf, 2.25);
    const kCmd = kWant + (kBal - kWant) * blend;
    let steerTarget = Math.atan(this.spec.wheelbase * kCmd);

    // Bike origin (bottom bracket) and velocity bookkeeping.
    const comY = COM_Y + this.RM * this.s;
    const comZ = COM_Z + this.RM * this.shift;
    const ox = this.px - ux * comY - fx * comZ;
    const oy = this.py - uy * comY - fy * comZ;
    const oz = this.pz - uz * comY - fz * comZ;
    // Frame velocity offset caused by the rider moving on the bike.
    const rvx = -ux * this.RM * this.sd;
    const rvy = -uy * this.RM * this.sd;
    const rvz = -uz * this.RM * this.sd;

    // Counter-steer into a rear slide, as the front wheel's trail would.
    {
      const ry = this.spec.rearAxle.y - comY;
      const rz = this.spec.rearAxle.z - comZ;
      const rxw = ux * ry + fx * rz;
      const ryw = uy * ry + fy * rz;
      const rzw = uz * ry + fz * rz;
      const pvx = this.vx + this.wy * rzw - this.wz * ryw;
      const pvy = this.vy + this.wz * rxw - this.wx * rzw;
      const pvz = this.vz + this.wx * ryw - this.wy * rxw;
      const vl = pvx * lx + pvy * ly + pvz * lz;
      const vfw = pvx * fx + pvy * fy + pvz * fz;
      if (vfw > 2) {
        const beta = Math.atan2(vl, vfw);
        const dead = 0.07;
        steerTarget += 0.9 * (beta - clamp(beta, -dead, dead)) * load;
      }
    }
    // Leant over, the same bar angle turns the bike harder. Ease the bars when it swings faster than asked.
    if (vf > 1) {
      const over = this.wy - kCmd * vf;
      if (over * kCmd > 0) steerTarget -= clamp(SWING_EASE * over, -0.4, 0.4) * load * (1 - smoothstep(5.5, 9, vf));
    }
    // A trailing front wheel hunts from side to side, worse with speed.
    steerTarget += wobble * 0.09 * (Math.sin(this.clock * 13) + 0.6 * Math.sin(this.clock * 7.3));
    steerTarget = clamp(steerTarget, -0.72, 0.72);
    this.steer += (steerTarget - this.steer) * (1 - Math.exp((-dt * this.agility) / 0.03));
    const barReach = BAR_SLOW + (BAR_FAST - BAR_SLOW) * smoothstep(3, 14, vf);
    // In a whip the bars are turned back against the swing.
    const turnDown = this.flying ? clamp(c.flick, -1, 1) * 0.5 : 0;
    const barTarget = clamp(this.steer - this.steerIn * barReach + turnDown, -0.72, 0.72);
    this.barAngle += (barTarget - this.barAngle) * (1 - Math.exp(-dt / 0.035));

    // Drivetrain and brakes.
    const pedal = clamp(c.pedal, 0, 1);
    const pitchUp = Math.asin(clamp(fy, -1, 1));
    let drive = 0;
    // The freewheel gives nothing going backwards.
    if (pedal > 0.02 && !this.fakie) {
      drive = Math.min((1300 * pedal) / Math.max(vf, 0.5), 500 * pedal);
      drive *= 1 - smoothstep(15, 19, vf);
      // Ease off as the front wheel lifts rather than looping out.
      drive *= 0.15 + 0.85 * smoothstep(0, 110, this.front.load);
    }
    this.pedalling = pedal > 0.02 && this.rear.grounded;
    const sprinting = pedal > 0.3 && this.rear.grounded && vf < 17;
    this.sprint += ((sprinting ? pedal : 0) - this.sprint) * (1 - Math.exp(-dt / 0.18));
    if (pedal > 0.02) this.crank += dt * clamp((vf / this.rear.r) * 0.55, 8, 14);
    // Fingers feel the tyres: each lever stops short of locking its wheel and only spends grip that
    // cornering has left over. Only the rear lever pulled all the way, on purpose, skids.
    const cornering = Math.min(1, Math.tan(Math.min(1.2, Math.abs(lean - this.feelBank))) / (this.feelMu * 1.35));
    const hold = 0.88 * Math.sqrt(Math.max(0.03, 1 - cornering * cornering));
    // The rider eases off the front brake as the rear wheel goes light, sooner in a corner, where the
    // rear needs weight on it to follow the front round.
    const otb = this.rear.grounded || !this.front.grounded ? smoothstep(15 + 130 * cornering, 170 + 330 * cornering, this.rear.load) : 0.15;
    // On a steep with the weight forward there is no saving a handful of front brake.
    const ease2 = otb + (1 - otb) * smoothstep(0.1, 0.55, this.exposure);
    const brakeTqF = Math.min(brakeF * 335 * (this.front.grounded ? ease2 : 1), this.gripTorque(this.front, hold));
    const brakeTqR = brakeR > 0.9 ? brakeR * 200 : Math.min(brakeR * 200, this.gripTorque(this.rear, hold));

    this.Fx = this.Fy = this.Fz = 0;
    this.Tx = this.Ty = this.Tz = 0;

    const flick = clamp(c.flick, -1, 1);
    this.wheelForces(this.rear, dt, ox, oy, oz, rvx, rvy, rvz, drive * this.spec.pedal * this.rear.r, brakeTqR, 1 - 0.55 * Math.abs(flick));
    this.wheelForces(this.front, dt, ox, oy, oz, rvx, rvy, rvz, 0, brakeTqF, 1);

    const totalN = this.rear.load + this.front.load;
    this.gForce = totalN / (this.M * G);
    this.loadFactor += (clamp(totalN / (0.4 * this.M * G), 0, 1) - this.loadFactor) * (1 - Math.exp(-dt / 0.04));

    // --- Rider on their legs ---------------------------------------------------------------
    const Fu = this.Fx * ux + this.Fy * uy + this.Fz * uz;
    this.fuFilt += (Fu - this.fuFilt) * (1 - Math.exp(-dt / 0.07));
    const pump = clamp(c.pump, -1, 1);
    const settling = this.settling(pump);
    let sTarget = pump > 0 ? pump * (S_MAX - 0.01) : pump * -(S_MIN + 0.03);
    // Legs reach for the ground just before touchdown, so there is more of them to land on.
    if (this.flying && this.landIn < 0.25 && Math.abs(pump) < 0.1) sTarget = S_MAX - 0.02;
    this.updateHop(dt, pump);
    const hop = this.hopT >= 0 ? this.hopPower : 0;
    const tuck = hop > 0 && !this.rear.grounded && this.hopT > 0.08;
    // Same legs as pumping. A hop fires them as hard as they go, then folds them so the bike
    // comes up under the rider, and reaches for the ground again on the way down.
    if (tuck) sTarget = this.vy > -1.1 ? -0.24 * hop : 0;
    else if (hop > 0) sTarget = S_MAX - 0.01;
    // Legs move the body at a finite rate, which also spreads each push through the compression.
    const rate = 2.2 + 1.3 * hop;
    this.sCmd += clamp(sTarget - this.sCmd, -rate * dt, rate * dt);
    let legs = this.fuFilt * this.RM + 9000 * (this.sCmd - this.s) - (560 + LEG * (1 - Math.max(Math.abs(pump), hop))) * this.sd;
    // Pulling up needs hands and hooked feet, so it is far weaker than pushing down.
    legs = clamp(legs, -260 - 440 * hop, 2600 + 900 * hop);
    // Coming back up after a landing is slow and deliberate rather than a spring.
    if (settling > 0) legs -= 3200 * settling * Math.max(this.sd, 0);
    if (this.s > S_MAX) legs -= 60000 * (this.s - S_MAX) + 700 * Math.max(this.sd, 0);
    else if (this.s < S_MIN) legs += 60000 * (S_MIN - this.s) - 700 * Math.min(this.sd, 0);
    const sdd = legs * (1 / M_RIDER + 1 / this.spec.mass) - Fu / this.spec.mass;
    this.sd += sdd * dt;
    this.s += this.sd * dt;

    // --- Gravity and aerodynamic drag ----------------------------------------------------
    this.Fy -= this.M * G;
    const cda = CD_A - 0.25 * clamp(-this.s, 0, 0.3);
    const drag = 0.5 * RHO * cda * speed;
    this.Fx -= drag * this.vx;
    this.Fy -= drag * this.vy;
    this.Fz -= drag * this.vz;

    // --- Rider body torques --------------------------------------------------------------
    const wRoll = this.wx * fx + this.wy * fy + this.wz * fz;
    const wYaw = this.wx * ux + this.wy * uy + this.wz * uz;
    const wPitch = this.wx * lx + this.wy * ly + this.wz * lz;
    const leanIn = clamp(c.lean, -1, 1);
    const air = 1 - load;

    // On the ground: balance (stands in for counter-steering and hip movement).
    // Positive rotation about the forward axis tips the bike to the right, i.e. reduces lean.
    const ag = this.agility;
    let tRoll = -clamp(5800 * ag * (leanTarget - lean) + 800 * Math.sqrt(ag) * wRoll, -690 * ag, 690 * ag) * load;
    let tYaw = flick * 280 * load;
    let tPitch = leanIn * 260 * load;
    if (this.fakie) {
      // Nothing settles going backwards: the bike rocks under the rider. A hard flick swings it back round.
      tRoll = tRoll * 0.65 + 130 * wobble * Math.sin(this.clock * 5.3) * load;
      if (Math.abs(flick) > 0.8) tYaw += flick * 420 * load;
    }
    // Front wheel slamming into something on a steep, weight forward: the back keeps coming.
    if (this.exposure > 0 && this.front.grounded) tPitch += 900 * this.exposure * smoothstep(0.75, 1, this.front.x / this.front.sus.travel) * load;
    // Lean about the tyres, not the rider's middle: rolling about the centre of mass alone would
    // swing both tyres outwards. The body moves inwards instead, by no more than grip allows.
    if (tRoll !== 0 && Math.abs(vf) > 1) {
      const height = this.spec.bb + comY;
      const cap = PIVOT_CAP * this.feelMu * totalN;
      const side = clamp((this.M * height * tRoll) / this.iRoll, -cap, cap) * smoothstep(1, 3, Math.abs(vf));
      this.Fx -= lx * side;
      this.Fz -= lz * side;
    }
    // Hopping: hips go back and the bars come up first, so the front leads and the rear follows.
    if (hop > 0 && this.hopT < 0.16 && this.rear.grounded) tPitch -= 330 * hop * load;

    // With one wheel on the ground the rider moves their hips to keep the bike level with the
    // slope (stops rear-wheel bucks turning into a trip over the bars). Pulling the stick
    // overrides it, so manuals and nose-wheelies are still the rider's call.
    {
      const one = this.rear.grounded !== this.front.grounded;
      const w = this.rear.grounded ? this.rear : this.front;
      if (one && Math.abs(vf) > 1 && hop === 0) {
        const slopePitch = Math.atan2(-(w.nx * hx + w.nz * hz), Math.max(0.2, w.ny));
        // Hanging off the back on a steep, the rider can still hold it; over the front they can't.
        const hold = leanIn < 0 ? Math.max(1 + leanIn, smoothstep(0.24, 0.48, -slopePitch)) : 1 - leanIn;
        const gain = hold * Math.min(1, load * 3) * (1 - 0.9 * this.exposure);
        tPitch -= (clamp(900 * (slopePitch - pitchUp), -380, 380) + clamp(260 * wPitch, -650, 650)) * gain;
      }
    }

    // In the air: body english. Whip and spin with the flick stick, tuck/extend to pitch, and
    // by default follow the arc of the jump and straighten up for landing.
    const vh = Math.hypot(this.vx, this.vz);
    const grounded = this.rear.grounded || this.front.grounded;
    let raw = 0;
    if (vh > 1.5) raw = Math.atan2(this.vz * hx - this.vx * hz, this.vx * hx + this.vz * hz);
    // Counted on past half a turn in the air, so a spin reads as one.
    const whip = flipping ? this.whipAngle : vh <= 1.5 ? 0 : grounded ? wrap(raw) : this.whipAngle + wrap(raw - this.whipAngle);
    this.whipAngle = whip;
    const slip = wrap(raw - (this.fakie ? Math.PI : 0));
    // On the ground an unasked-for slide is caught with hips and bars. Flicking or yanking the rear
    // brake is asking for it.
    if (vh > 2 && brakeR <= 0.9 && grounded) {
      const loose = slip - clamp(slip, -0.06, 0.06);
      const catchIt = this.fakie ? 0.45 : 1;
      tYaw -= catchIt * clamp(1500 * loose + (loose !== 0 ? 90 * wYaw : 0), -260, 260) * load * (1 - Math.min(1, Math.abs(flick) * 2));
    }
    // Which way round the bike left the ground: 0 nose first, a half turn if already backwards.
    const base = Math.PI * Math.round((this.flying ? this.airBase : whip) / Math.PI);
    if (!this.flying) {
      this.airBase = base;
      this.spinHold = 0;
      this.spinAngle = null;
      this.flip = this.flipHold = 0;
      this.flipTarget = null;
    }
    if (Math.abs(leanIn) < 0.5) this.neutralAt = this.clock;
    if (this.flying) this.updateFlip(dt, leanIn, wPitch);
    if (air > 0.01 && flipping) {
      // Hands and hips only steady the other two axes while the bike goes over.
      const rate = clamp(((this.flipTarget! - this.flip) / Math.max(0.25, Math.min(this.landIn, 1.1) - 0.1)) * 1.5, -8.5, 8.5);
      tPitch = clamp((-rate - wPitch) * this.iPitch * 18, -900, 900) * air;
      tRoll = -clamp(135 * wRoll, -420, 420) * air;
      tYaw = -clamp(112 * wYaw, -360, 360) * air;
      this.spotLanding(dt);
    } else if (air > 0.01) {
      // Air help: firmer hands and hips, and less of the rider's own pitch input.
      const help = this.airHelp ? 1.8 : 1;
      const rel = whip - base;
      let target = base + flick * WHIP_MAX;
      const full = Math.abs(flick) > 0.9;
      if (this.flying && full && rel * flick > 1.25) this.spinHold += dt;
      if (this.spinHold > SPIN_COMMIT) {
        if (full) {
          this.spinAngle = (this.spinAngle ?? whip) + Math.sign(flick) * SPIN_RATE * dt;
          // No further ahead of the bike than it can follow.
          this.spinAngle = clamp(this.spinAngle, whip - 1.2, whip + 1.2);
          target = this.spinAngle;
        } else {
          // Let go and the rider brings it round to the nearest straight, either way up the trail.
          this.spinAngle = null;
          target = Math.PI * Math.round(whip / Math.PI);
        }
      }
      const spinning = this.spinHold > SPIN_COMMIT;
      if (vh > 1.5) {
        // Holding a line or a whip is a spring; a spin is driven round at a set rate.
        // Asked for, a whip is thrown far harder than the bike is held straight; coming back is damped more.
        const out = Math.abs(target - base) > 0.1;
        const back = Math.abs(rel) > 0.3;
        const stiff = out ? 1600 : back ? 900 : 640;
        const limit = (out ? 320 : back ? 300 : 240) * help;
        const damp = out ? 180 : back ? 170 : 112;
        const torque = spinning
          ? clamp((clamp((target - whip) * 9, -8, 8) + (this.spinAngle === null ? 0 : Math.sign(flick) * 2) - wYaw) * this.iYaw * 16, -300 * help, 300 * help)
          : clamp(stiff * help * (target - whip), -limit, limit) - clamp(damp * wYaw, -360, 360);
        tYaw += torque * air;
      }
      // A whip lays the bike over flat; a spin stays upright.
      const table = spinning ? 0.1 : this.airHelp ? 0.55 : 0.85;
      const rollTarget = -table * flick - (this.airHelp ? 0.1 : 0.3) * this.steerIn;
      // Steadying a roll is stronger than starting one, or a wheel leaving the ground mid-lean would tip the bike over.
      tRoll -= (clamp(470 * help * (rollTarget - lean), -130 * help, 130 * help) + clamp(135 * wRoll, -420, 420)) * air;
      const arc = vh > 1.5 ? Math.atan2(this.vy, vh) : pitchUp;
      // Follow the arc at first, then match the ground being landed on, rear wheel a touch early.
      this.spotLanding(dt);
      const ready = this.landIn < 0.6 ? 1 - smoothstep(0.2, 0.6, this.landIn) : 0;
      const way = vh > 1.5 ? Math.cos(whip) : 1;
      const level = (clamp(arc * 0.85, -0.75, 0.6) * (1 - ready) + clamp(this.landPitch + 0.05, -0.85, 0.5) * ready) * way;
      const pitchTarget = level - leanIn * (this.airHelp ? 0.25 : 0.5);
      tPitch -= (clamp(750 * help * (pitchTarget - pitchUp), -220 * help, 220 * help) + clamp(240 * wPitch, -600, 600)) * air;
      if (Math.abs(rel) > this.maxWhip) this.maxWhip = Math.abs(rel);
    }
    this.Tx += lx * tPitch + ux * tYaw + fx * tRoll;
    this.Ty += ly * tPitch + uy * tYaw + fy * tRoll;
    this.Tz += lz * tPitch + uz * tYaw + fz * tRoll;

    // --- Integrate ---------------------------------------------------------------------
    this.vx += (this.Fx / this.M) * dt;
    this.vy += (this.Fy / this.M) * dt;
    this.vz += (this.Fz / this.M) * dt;
    this.px += this.vx * dt;
    this.py += this.vy * dt;
    this.pz += this.vz * dt;
    this.integrateRotation(dt, this.iPitch, this.iYaw, this.iRoll);

    // --- Air / landing bookkeeping -----------------------------------------------------
    const bothOff = !this.rear.grounded && !this.front.grounded;
    this.settle = Math.max(0, this.settle - dt);
    this.measureJump(dt, bothOff, whip);
    if (this.crashed) return;
    this.airborne = this.flying;

    this.checkCrash(dt, totalN);
  }

  /**
   * Jumps are measured by the back tyre, lip to landing. If the front comes down first the landing is
   * held until the back wheel follows it, and the first frame of contact is wound back to the instant
   * the tyre met the ground.
   */
  /**
   * Holding the stick all the way back or forward in the air commits to a flip, if there is air for one.
   * It has to be pushed there for this jump: a rider already hanging off the back down a steep is not asking.
   */
  private updateFlip(dt: number, lean: number, wPitch: number): void {
    this.flip -= wPitch * dt;
    const full = Math.abs(lean) > 0.9 && this.clock - this.neutralAt < this.airTime + 0.4;
    const way = lean < 0 ? 1 : -1;
    this.flipHold = full ? this.flipHold + dt : 0;
    if (this.flipTarget === null) {
      if (this.flipHold > 0.1 && this.landIn > 0.6) this.flipTarget = way * 2 * Math.PI;
    } else if (full && way * this.flipTarget > 0 && Math.abs(this.flipTarget - this.flip) < 1 && this.landIn > 0.8) {
      this.flipTarget += way * 2 * Math.PI;
    }
  }

  private measureJump(dt: number, bothOff: boolean, whip: number): void {
    const { rear, tyre, takeoff } = this;
    // A wheel can be flagged as down for a step before it carries anything; its contact point is stale until then.
    const down = rear.grounded && rear.load > 0;
    if (down) {
      tyre.x = rear.cx;
      tyre.y = rear.cy;
      tyre.z = rear.cz;
    } else {
      const { rearAxle, wheelRear } = this.spec;
      this.toWorld(0, rearAxle.y + rear.x - rear.sus.sag, rearAxle.z, tyre);
      tyre.y -= wheelRear;
      if (this.airTime > 0) this.peak = Math.max(this.peak, tyre.y - takeoff.y);
    }
    if (bothOff && !this.pending) {
      this.airTime += dt;
      if (!this.flying && this.airTime > 0.12) {
        this.flying = true;
        this.maxWhip = Math.abs(whip - this.airBase);
        this.events.push({ type: 'takeoff' });
      }
      return;
    }
    if (this.flying) {
      const off = Math.abs(wrap(whip));
      if (Math.min(off, Math.PI - off) > SIDEWAYS * (this.airHelp ? 1.2 : 1) && Math.hypot(this.vx, this.vz) > 4) {
        this.crash('sideways');
        return;
      }
      // Come down well short of, or past, a whole turn and there is no saving it.
      if (this.flipTarget !== null && Math.abs(wrap(this.flip)) > 1.2) {
        this.crash('fall');
        return;
      }
      const n = rear.grounded ? rear : this.front;
      const closing = Math.max(0, -(this.vx * n.nx + this.vy * n.ny + this.vz * n.nz));
      this.pending = { impact: closing, airTime: this.airTime, whip: this.maxWhip, flips: Math.round(this.flip / (2 * Math.PI)), wait: 0 };
      this.flying = false;
      // Only real jumps: chatter over steps needs the suspension quick to recover.
      if (this.airTime > 0.3) this.settle = SETTLE;
    }
    const p = this.pending;
    if (p) {
      p.wait += dt;
      if (down || p.wait > 0.5) {
        // Only part of the step that made contact was spent in the air.
        const into = down ? Math.min(dt, rear.x / Math.max(p.impact, 0.5)) : 0;
        const dx = tyre.x - this.vx * into - takeoff.x;
        const dy = tyre.y - this.vy * into - takeoff.y;
        const dz = tyre.z - this.vz * into - takeoff.z;
        this.events.push({ type: 'land', impact: p.impact, airTime: p.airTime, distance: Math.hypot(dx, dy, dz), height: this.peak, whip: p.whip, flips: p.flips });
        this.pending = null;
      } else return;
    }
    this.airTime = 0;
    // The bike can roll on with the back wheel up (a nose wheelie); the jump starts where the back tyre left.
    if (down) {
      takeoff.x = tyre.x;
      takeoff.y = tyre.y;
      takeoff.z = tyre.z;
      this.peak = 0;
    }
  }

  /** Where the current flight comes down: how soon, and the slope there along the direction of travel. */
  private spotLanding(dt: number): void {
    this.landIn -= dt;
    this.spotTimer -= dt;
    if (this.spotTimer > 0) return;
    this.spotTimer = 0.04;
    this.landIn = 9;
    const vh = Math.hypot(this.vx, this.vz);
    if (vh < 1.5) return;
    const t = this.terrain;
    for (let a = 0.04; a < 1.2; a += 0.04) {
      const x = this.px + this.vx * a;
      const z = this.pz + this.vz * a;
      if (this.py + this.vy * a - 0.5 * G * a * a - this.spec.bb - COM_Y > t.heightAt(x, z)) continue;
      const dx = (this.vx / vh) * 0.7;
      const dz = (this.vz / vh) * 0.7;
      this.landIn = a;
      this.landPitch = Math.atan2(t.heightAt(x + dx, z + dz) - t.heightAt(x - dx, z - dz), 1.4);
      return;
    }
  }

  /** Tightest curvature (1/m) the rider will ask for turning to a side (+ = left) at speed^2 `v2`. */
  maxCurvature(side: number, v2 = Math.max(this.speed * this.speed, 0.25)): number {
    const bank = this.feelBank * Math.sign(side);
    const lean = clamp(Math.atan(this.feelMu * CORNER_GRIP * LEAN_GRIP) + 0.9 * bank, 0.3, MAX_LEAN);
    return Math.min(SLOW_CURVE * (1.27 / this.spec.wheelbase), YAW_LIMIT / Math.sqrt(v2), (G * Math.tan(lean)) / v2);
  }

  private wheelMu(w: Wheel): number {
    const f = w.surface;
    if (!f) return 0.9;
    const soft = f.kind === 'loose' || f.kind === 'offtrack' || f.kind === 'roots';
    return f.mu * (soft ? this.spec.gripSoft : this.spec.gripHard);
  }

  /** Brake torque that uses `share` of the grip a wheel has right now. */
  private gripTorque(w: Wheel, share: number): number {
    return w.grounded ? share * this.wheelMu(w) * w.load * w.r : 60;
  }

  private feelGround(dt: number, sx: number, sz: number): void {
    const { rear, front } = this;
    if (!rear.grounded && !front.grounded) return;
    const k = 1 - Math.exp(-dt * 12);
    this.feelMu += (Math.min(this.wheelMu(rear), this.wheelMu(front)) - this.feelMu) * k;
    const kb = 1 - Math.exp(-dt * 5);
    const nx = rear.nx + front.nx;
    const nz = rear.nz + front.nz;
    const bank = Math.atan2(nx * sx + nz * sz, rear.ny + front.ny);
    this.feelBank += (clamp(bank, -0.6, 0.6) - this.feelBank) * kb;
  }

  /** 0..1 how firmly a recent landing is being held down. Hopping or working the stick overrides it. */
  private settling(pump: number): number {
    if (this.hopT >= 0 || Math.abs(pump) > 0.5) return 0;
    // Not until the hit itself has been taken, or it would stiffen the compression.
    return smoothstep(0, 0.4, this.settle) * smoothstep(0.08, 0.14, SETTLE - this.settle);
  }

  /** A quick release from a crouch is a hop; a slower push is just a pump. */
  private updateHop(dt: number, pump: number): void {
    if (pump < -0.5) {
      this.crouchTime = this.sinceCrouch > 0 ? 0 : this.crouchTime + dt;
      this.sinceCrouch = 0;
    } else this.sinceCrouch += dt;
    if (this.hopT >= 0) {
      this.hopT += dt;
      const down = this.hopT > 0.3 && this.rear.grounded;
      if (down || this.hopT > 1.2 || pump < -0.5) this.hopT = -1;
    } else if (pump > 0.5 && this.sinceCrouch < 0.1 && this.s < -0.06 && this.rear.grounded) {
      this.hopT = 0;
      // Get properly low first and the whole push is there; a dab at it gives a small hop.
      this.hopPower = smoothstep(0, 0.24, -this.s) * clamp(0.3 + this.crouchTime * 2, 0, 1);
      this.sinceCrouch = 1;
    }
  }

  private wheelForces(
    w: Wheel,
    dt: number,
    ox: number,
    oy: number,
    oz: number,
    rvx: number,
    rvy: number,
    rvz: number,
    driveTq: number,
    brakeTq: number,
    gripScale: number,
  ): void {
    const { lx, ly, lz, ux, uy, uz, fx, fy, fz } = this;
    const t = this.terrain;
    // Suspension axis and fully-extended axle position.
    let dy: number, dz: number, ay: number, az: number;
    if (w.front) {
      dy = this.spec.forkAxis.y;
      dz = this.spec.forkAxis.z;
      ay = this.spec.frontAxle.y - dy * w.sus.sag;
      az = this.spec.frontAxle.z - dz * w.sus.sag;
    } else {
      dy = 1;
      dz = 0;
      ay = this.spec.rearAxle.y - w.sus.sag;
      az = this.spec.rearAxle.z;
    }
    const Dx = ux * dy + fx * dz;
    const Dy = uy * dy + fy * dz;
    const Dz = uz * dy + fz * dz;
    const Ax = ox + ux * ay + fx * az;
    const Ay = oy + uy * ay + fy * az;
    const Az = oz + uz * ay + fz * az;

    // Axle direction (wheel's left). The front wheel is steered about the fork axis.
    let axx = lx;
    let axy = ly;
    let axz = lz;
    if (w.front) {
      const cs = Math.cos(this.steer);
      const sn = Math.sin(this.steer);
      // (fork axis) x (left)
      const cxx = Dy * lz - Dz * ly;
      const cxy = Dz * lx - Dx * lz;
      const cxz = Dx * ly - Dy * lx;
      axx = lx * cs + cxx * sn;
      axy = ly * cs + cxy * sn;
      axz = lz * cs + cxz * sn;
    }

    // In-plane "down" and "tangent" directions to sample the tyre's lower arc.
    const nd = w.nx * axx + w.ny * axy + w.nz * axz;
    let dwx = -w.nx + nd * axx;
    let dwy = -w.ny + nd * axy;
    let dwz = -w.nz + nd * axz;
    const dl = Math.hypot(dwx, dwy, dwz) || 1;
    dwx /= dl;
    dwy /= dl;
    dwz /= dl;
    const twx = axy * dwz - axz * dwy;
    const twy = axz * dwx - axx * dwz;
    const twz = axx * dwy - axy * dwx;

    const conv = w.ny / Math.max(0.3, Dx * w.nx + Dy * w.ny + Dz * w.nz);
    let xReq = -1e9;
    let bx = 0;
    let by = 0;
    let bz = 0;
    for (let k = 0; k < N_SAMPLES; k++) {
      // Centre sample first so we can skip the rest when well clear of the ground.
      const idx = k === 0 ? 4 : k <= 4 ? k - 1 : k;
      const cs = SAMPLE_COS[idx] * w.r;
      const sn = SAMPLE_SIN[idx] * w.r;
      const sxp = Ax + dwx * cs + twx * sn;
      const syp = Ay + dwy * cs + twy * sn;
      const szp = Az + dwz * cs + twz * sn;
      const pen = t.heightAt(sxp, szp) - syp;
      const xi = pen * conv;
      if (xi > xReq) {
        xReq = xi;
        bx = sxp;
        by = syp;
        bz = szp;
      }
      if (k === 0 && pen < -1.5) break;
    }

    // Suspension: the (massless) wheel follows the ground; it can only extend as fast as the
    // spring can push through the rebound damper.
    const prev = w.x;
    const settling = this.settling(0);
    const reb = w.sus.reb * (1 + 4 * settling);
    const extendRate = springCurve(w, prev) / (0.7 * reb) + 0.4 * (1 - 0.6 * settling);
    let x = Math.max(xReq, prev - extendRate * dt, 0);
    const wasGrounded = w.grounded;
    let Fs = 0;
    if (x > xReq + 1e-5) {
      w.grounded = false;
    } else {
      w.grounded = true;
      const xd = (x - prev) / dt;
      let damp: number;
      if (xd >= 0) damp = xd < 1.2 ? w.sus.comp * xd : w.sus.comp * (1.2 + 0.35 * (xd - 1.2));
      else damp = reb * xd;
      if (x > w.sus.travel) damp += 2500 * Math.max(xd, 0);
      Fs = Math.max(0, springCurve(w, x) + damp);
    }
    if (x > w.sus.travel + 0.06) x = w.sus.travel + 0.06;
    w.x = x;

    if (!w.grounded || Fs <= 0) {
      // Free wheel: brakes and bearing drag only. Reaction torque pitches the bike.
      const before = w.spin;
      let spin = before;
      if (brakeTq > 0) {
        const d = (brakeTq / I_WHEEL) * dt;
        spin = Math.abs(spin) <= d ? 0 : spin - Math.sign(spin) * d;
      }
      spin += (driveTq / I_WHEEL) * dt * 0.3;
      spin *= 1 - 0.05 * dt;
      w.spin = spin;
      w.angle += spin * dt;
      const react = (-I_WHEEL * (spin - before)) / dt;
      this.Tx += axx * react;
      this.Ty += axy * react;
      this.Tz += axz * react;
      w.load = 0;
      w.slide = 0;
      w.locked = false;
      // Forget the old ground normal slowly so the next touchdown samples sensibly.
      const r = 1 - Math.exp(-dt * 3);
      w.nx += (0 - w.nx) * r;
      w.ny += (1 - w.ny) * r;
      w.nz += (0 - w.nz) * r;
      const nl = Math.hypot(w.nx, w.ny, w.nz);
      w.nx /= nl;
      w.ny /= nl;
      w.nz /= nl;
      return;
    }

    const n = this.nTmp;
    t.normalAt(bx, bz, n);
    if (!wasGrounded) {
      w.nx = n.x;
      w.ny = n.y;
      w.nz = n.z;
    } else {
      const r = 1 - Math.exp(-dt * 60);
      w.nx += (n.x - w.nx) * r;
      w.ny += (n.y - w.ny) * r;
      w.nz += (n.z - w.nz) * r;
      const nl = Math.hypot(w.nx, w.ny, w.nz);
      w.nx /= nl;
      w.ny /= nl;
      w.nz /= nl;
    }
    const nx = n.x;
    const ny = n.y;
    const nz = n.z;
    const Fn = Fs / Math.max(0.45, nx * Dx + ny * Dy + nz * Dz);
    w.load = Fn;

    // Contact point and its velocity.
    const cx = bx + Dx * x;
    const cy = by + Dy * x;
    const cz = bz + Dz * x;
    w.cx = cx;
    w.cy = cy;
    w.cz = cz;
    const rx = cx - this.px;
    const ry = cy - this.py;
    const rz = cz - this.pz;
    const vcx = this.vx + this.wy * rz - this.wz * ry + rvx;
    const vcy = this.vy + this.wz * rx - this.wx * rz + rvy;
    const vcz = this.vz + this.wx * ry - this.wy * rx + rvz;

    // Tyre frame on the ground plane: longitudinal = axle x normal, lateral = normal x long.
    let tlx = axy * nz - axz * ny;
    let tly = axz * nx - axx * nz;
    let tlz = axx * ny - axy * nx;
    const tll = Math.hypot(tlx, tly, tlz) || 1;
    tlx /= tll;
    tly /= tll;
    tlz /= tll;
    const ttx = ny * tlz - nz * tly;
    const tty = nz * tlx - nx * tlz;
    const ttz = nx * tly - ny * tlx;
    const vLong = vcx * tlx + vcy * tly + vcz * tlz;
    const vLat = vcx * ttx + vcy * tty + vcz * ttz;

    const surf = t.surfaceAt(cx, cz);
    w.surface = surf;
    const mu = this.wheelMu(w);
    const cap = mu * Fn;

    // Longitudinal: assume the tyre rolls without slipping and find the force that requires;
    // if that exceeds the available grip the tyre slips (spins up or locks).
    const before = w.spin;
    const wGround = vLong / w.r;
    const ref = Math.abs(before) > 0.05 ? before : wGround;
    const brakeDir = Math.tanh(ref / 0.6);
    const stick = (driveTq - brakeTq * brakeDir - (I_WHEEL * (wGround - before)) / dt) / w.r;
    let Flong: number;
    let spin: number;
    if (Math.abs(stick) <= cap) {
      Flong = stick;
      spin = wGround;
    } else {
      Flong = Math.sign(stick) * cap;
      spin = before + (dt * (driveTq - brakeTq * brakeDir - Flong * w.r)) / I_WHEEL;
      if (brakeTq > 0 && spin * wGround <= 0) spin = 0;
    }
    w.spin = spin;
    w.angle += spin * dt;
    const react = (-I_WHEEL * (spin - before)) / dt;
    this.Tx += axx * react;
    this.Ty += axy * react;
    this.Tz += axz * react;

    let Flat: number;
    const vTan = Math.hypot(vLong, vLat);
    w.locked = brakeTq > 0 && spin === 0 && vTan > 0.4;
    if (w.locked) {
      // A locked tyre has no preferred direction: kinetic friction opposes the slide.
      const fk = 0.82 * cap * gripScale;
      Flong = (-fk * vLong) / vTan;
      Flat = (-fk * vLat) / vTan;
      w.slide = vTan;
    } else {
      const alpha = Math.atan2(vLat, Math.max(Math.abs(vLong), 2));
      const sg = clamp(-(axx * nx + axy * ny + axz * nz), -0.77, 0.77);
      const camber = sg / Math.sqrt(1 - sg * sg);
      const muLat = mu * gripScale * CORNER_GRIP;
      const demand = (-13 * alpha + 0.95 * camber) / muLat;
      const used = Flong / cap;
      Flat = muLat * Fn * tyreCurve(demand) * Math.sqrt(Math.max(0, 1 - 0.85 * used * used));
      w.slide = Math.abs(demand) > 2.2 ? Math.abs(vLat) : 0;
    }
    Flong -= surf.rr * this.spec.roll * Fn * Math.tanh(vLong / 0.5);

    const Fwx = nx * Fn + tlx * Flong + ttx * Flat;
    const Fwy = ny * Fn + tly * Flong + tty * Flat;
    const Fwz = nz * Fn + tlz * Flong + ttz * Flat;
    this.Fx += Fwx;
    this.Fy += Fwy;
    this.Fz += Fwz;
    this.Tx += ry * Fwz - rz * Fwy;
    this.Ty += rz * Fwx - rx * Fwz;
    this.Tz += rx * Fwy - ry * Fwx;
  }

  private integrateRotation(dt: number, ip: number, iy: number, ir: number): void {
    const { lx, ly, lz, ux, uy, uz, fx, fy, fz } = this;
    // Angular velocity and torque in the body frame (x = left/pitch, y = up/yaw, z = fwd/roll).
    let bx = this.wx * lx + this.wy * ly + this.wz * lz;
    let by = this.wx * ux + this.wy * uy + this.wz * uz;
    let bz = this.wx * fx + this.wy * fy + this.wz * fz;
    const tx = this.Tx * lx + this.Ty * ly + this.Tz * lz;
    const ty = this.Tx * ux + this.Ty * uy + this.Tz * uz;
    const tz = this.Tx * fx + this.Ty * fy + this.Tz * fz;
    const ax = (tx - (by * bz * ir - bz * by * iy)) / ip;
    const ay = (ty - (bz * bx * ip - bx * bz * ir)) / iy;
    const az = (tz - (bx * by * iy - by * bx * ip)) / ir;
    bx += ax * dt;
    by += ay * dt;
    bz += az * dt;
    this.wx = lx * bx + ux * by + fx * bz;
    this.wy = ly * bx + uy * by + fy * bz;
    this.wz = lz * bx + uz * by + fz * bz;
    // q += 0.5 * (w ⊗ q) dt
    const { qx, qy, qz, qw } = this;
    const hx = 0.5 * dt * this.wx;
    const hy = 0.5 * dt * this.wy;
    const hz = 0.5 * dt * this.wz;
    let nqx = qx + hx * qw + hy * qz - hz * qy;
    let nqy = qy - hx * qz + hy * qw + hz * qx;
    let nqz = qz + hx * qy - hy * qx + hz * qw;
    let nqw = qw - hx * qx - hy * qy - hz * qz;
    const l = Math.hypot(nqx, nqy, nqz, nqw);
    nqx /= l;
    nqy /= l;
    nqz /= l;
    nqw /= l;
    this.qx = nqx;
    this.qy = nqy;
    this.qz = nqz;
    this.qw = nqw;
    this.updateAxes();
  }

  private checkCrash(dt: number, totalN: number): void {
    const t = this.terrain;
    const p = this.nTmp;
    // Upside down: there is no riding out of that. Passing through it mid-flip is another matter.
    if (this.uy < -0.2 && !(this.flipTarget !== null && !this.rear.grounded && !this.front.grounded)) {
      this.crash('fall');
      return;
    }
    // Going over: only a steep makes it hopeless this early; otherwise a nose-heavy landing can be saved.
    const nose = Math.asin(clamp(this.fy, -1, 1)) - this.slopePitch;
    const lowNose = nose < (this.exposure > 0.2 ? -OTB_ANGLE : -1.1);
    if (lowNose && this.front.grounded && !this.rear.grounded && this.vx * this.fx + this.vz * this.fz > 0.5) {
      this.crash('otb');
      return;
    }
    for (const [bx, by, bz, onRider] of BODY_POINTS) {
      this.toWorld(bx, by + (onRider ? this.s : 0), bz, p);
      if (p.y < t.heightAt(p.x, p.z) - 0.02) {
        this.crash('fall');
        return;
      }
    }
    // Sustained overload: the hit goes into the rider. Bent legs take a good deal more than legs
    // that have already folded as far as they go.
    const left = smoothstep(S_MIN, S_MIN + 0.18, this.s);
    if (totalN > (13 + 10.5 * left) * (this.airHelp ? 1.5 : 1) * this.M * G) this.overload += dt;
    else this.overload = 0;
    if (this.overload > 0.012) {
      this.crash('impact');
      return;
    }
    if (t.obstacleAt) {
      const o = this.obs;
      this.toWorld(0, this.spec.frontAxle.y, this.spec.frontAxle.z, p);
      const low = p.y - this.spec.wheelFront;
      if (t.obstacleAt(p.x, p.z, 0.12, o, low) || t.obstacleAt(this.px, this.pz, 0.28, o, this.py - this.spec.bb - COM_Y)) {
        const vn = this.vx * o.nx + this.vz * o.nz;
        if (o.kind === 'soft') {
          const slow = Math.min(SOFT_HOLD * dt, Math.max(0, -vn) + o.pen * 2);
          this.vx += o.nx * slow;
          this.vz += o.nz * slow;
          this.vx *= 1 - 0.6 * dt;
          this.vz *= 1 - 0.6 * dt;
          return;
        }
        if (vn < -3) {
          this.crash(o.kind ?? 'tree');
          return;
        }
        this.px += o.nx * o.pen;
        this.pz += o.nz * o.pen;
        if (vn < 0) {
          this.vx -= o.nx * vn;
          this.vz -= o.nz * vn;
        }
      }
    }
  }

  crash(reason: CrashReason): void {
    if (this.crashed) return;
    this.flying = false;
    this.pending = null;
    this.airborne = false;

    // Hand the rider over to the ragdoll in the exact pose and motion they were in.
    const doll = this.ragdoll;
    riderPose(this, this.crankPose, this.pose);
    const at = (v: { x: number; y: number; z: number }, out: Vector3): void => {
      const rx = v.x - this.px;
      const ry = v.y - this.py;
      const rz = v.z - this.pz;
      out.set(this.vx + this.wy * rz - this.wz * ry, this.vy + this.wz * rx - this.wx * rz, this.vz + this.wx * ry - this.wy * rx);
    };
    for (let i = 0; i < JOINTS; i++) {
      const l = this.pose[i];
      this.toWorld(l.x, l.y, l.z, doll.pos[i]);
      at(doll.pos[i], doll.vel[i]);
    }
    doll.start();

    // From here on the body being simulated is the bare bike about its own centre of mass.
    const c = new Vector3();
    const v = new Vector3();
    this.toWorld(0, BIKE_COM_Y, BIKE_COM_Z, c);
    at(c, v);
    this.crashed = true;
    this.crashReason = reason;
    this.px = c.x;
    this.py = c.y;
    this.pz = c.z;
    this.vx = v.x;
    this.vy = v.y;
    this.vz = v.z;
    if (reason === 'tree' || reason === 'rock' || reason === 'post' || reason === 'truck') {
      // The front wheel stops; what is left of the momentum swings the back end round.
      const vn = this.vx * this.obs.nx + this.vz * this.obs.nz;
      this.vx -= 1.15 * vn * this.obs.nx;
      this.vz -= 1.15 * vn * this.obs.nz;
      const spin = clamp(-vn * 0.6, 0, 6);
      this.wx += this.lx * spin * 0.7;
      this.wz += this.lz * spin * 0.7;
      this.wy += (this.fx * this.obs.nz - this.fz * this.obs.nx > 0 ? 1 : -1) * spin * 0.5;
    }
    this.events.push({ type: 'crash', reason });
  }

  private wreckContact(p: { x: number; y: number; z: number }, rolling: number): void {
    const t = this.terrain;
    const pen0 = t.heightAt(p.x, p.z) - p.y;
    if (pen0 <= 0) return;
    const n = this.nTmp;
    t.normalAt(p.x, p.z, n);
    const pen = Math.min(0.12, pen0 * n.y);
    const rx = p.x - this.px;
    const ry = p.y - this.py;
    const rz = p.z - this.pz;
    const vx = this.vx + this.wy * rz - this.wz * ry;
    const vy = this.vy + this.wz * rx - this.wx * rz;
    const vz = this.vz + this.wx * ry - this.wy * rx;
    const vn = vx * n.x + vy * n.y + vz * n.z;
    const fn = clamp(9000 * pen - 110 * vn, 0, 2600);
    let tx = vx - n.x * vn;
    let ty = vy - n.y * vn;
    let tz = vz - n.z * vn;
    if (rolling > 0) {
      // A wheel still rolls along its own plane.
      const f = (tx * this.fx + ty * this.fy + tz * this.fz) * 0.92 * rolling;
      tx -= this.fx * f;
      ty -= this.fy * f;
      tz -= this.fz * f;
    }
    const tl = Math.hypot(tx, ty, tz);
    const ff = tl > 1e-3 ? (-0.6 * fn * Math.min(1, tl / 0.4)) / tl : 0;
    const fx = n.x * fn + tx * ff;
    const fy = n.y * fn + ty * ff;
    const fz = n.z * fn + tz * ff;
    this.Fx += fx;
    this.Fy += fy;
    this.Fz += fz;
    this.Tx += ry * fz - rz * fy;
    this.Ty += rz * fx - rx * fz;
    this.Tz += rx * fy - ry * fx;
  }

  /** Post-crash: the bike tumbles as a bare rigid body and the rider is a ragdoll. */
  private stepWreck(dt: number): void {
    this.updateAxes();
    const t = this.terrain;
    const p = { x: 0, y: 0, z: 0 };
    const m = this.spec.mass;
    this.Fx = 0;
    this.Fy = -m * G;
    this.Fz = 0;
    this.Tx = this.Ty = this.Tz = 0;
    for (const [bx, by, bz] of WRECK_POINTS) {
      this.toWorld(bx, by, bz, p);
      this.wreckContact(p, 0);
    }
    for (const w of [this.rear, this.front]) {
      const a = w.front ? this.spec.frontAxle : this.spec.rearAxle;
      // Lowest point of the wheel's disc, whichever way the bike is lying.
      const k = this.ly;
      let dx = k * this.lx;
      let dy = -1 + k * this.ly;
      let dz = k * this.lz;
      const l = Math.hypot(dx, dy, dz);
      this.toWorld(0, a.y, a.z, p);
      if (t.obstacleAt?.(p.x, p.z, 0.25, this.obs, p.y - 0.3) && this.obs.kind !== 'soft') {
        const { nx, nz, pen } = this.obs;
        this.px += nx * pen * 0.5;
        this.pz += nz * pen * 0.5;
        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          this.vx -= 1.2 * vn * nx;
          this.vz -= 1.2 * vn * nz;
        }
      }
      if (l > 0.05) {
        dx *= w.r / l;
        dy *= w.r / l;
        dz *= w.r / l;
        this.wreckContact({ x: p.x + dx, y: p.y + dy, z: p.z + dz }, Math.max(0, 1 - Math.abs(k) * 1.6));
      } else {
        for (const s of [-1, 1]) this.wreckContact({ x: p.x + this.fx * w.r * s, y: p.y + this.fy * w.r * s - 0.03, z: p.z + this.fz * w.r * s }, 0);
      }
    }
    this.vx += (this.Fx / m) * dt;
    this.vy += (this.Fy / m) * dt;
    this.vz += (this.Fz / m) * dt;
    this.px += this.vx * dt;
    this.py += this.vy * dt;
    this.pz += this.vz * dt;
    const damp = 1 - 0.5 * dt;
    this.wx *= damp;
    this.wy *= damp;
    this.wz *= damp;
    const wl = Math.hypot(this.wx, this.wy, this.wz);
    if (wl > 14) {
      this.wx *= 14 / wl;
      this.wy *= 14 / wl;
      this.wz *= 14 / wl;
    }
    this.integrateRotation(dt, 2.6, 2.3, 0.9);
    for (const w of [this.rear, this.front]) {
      w.spin *= 1 - 0.5 * dt;
      w.angle += w.spin * dt;
      w.x += (0 - w.x) * (1 - Math.exp(-dt * 8));
      w.load = 0;
      w.slide = 0;
      w.grounded = false;
    }
    this.steer += (0.5 * Math.sign(this.ly || 1) - this.steer) * (1 - Math.exp(-dt * 2.5));
    this.barAngle = this.steer;
    this.sprint = 0;
    this.speed = Math.hypot(this.vx, this.vy, this.vz);
    this.gForce = 0;
    this.loadFactor = 0;
    this.ragdoll.step(dt, t, this);
  }

  /** The ragdoll has landed on the wreck: let it give a little. */
  shove(at: Vector3, push: Vector3): void {
    this.px += push.x * 0.3;
    this.py += push.y * 0.3;
    this.pz += push.z * 0.3;
    // No velocity from the correction itself beyond a nudge, or the two bat each other about.
    this.vx += push.x * 0.6;
    this.vy += push.y * 0.6;
    this.vz += push.z * 0.6;
    const rx = at.x - this.px;
    const ry = at.y - this.py;
    const rz = at.z - this.pz;
    this.wx += (ry * push.z - rz * push.y) * 0.8;
    this.wy += (rz * push.x - rx * push.z) * 0.8;
    this.wz += (rx * push.y - ry * push.x) * 0.8;
  }
}
