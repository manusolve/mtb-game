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
import type { Surface } from '../world/track';

export interface Terrain {
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, out: { x: number; y: number; z: number }): void;
  surfaceAt(x: number, z: number): Surface;
  /** Optional solid obstacles (tree trunks). Returns penetration depth and outward normal. */
  obstacleAt?(x: number, z: number, radius: number, out: { nx: number; nz: number; pen: number }): boolean;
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

export type CrashReason = 'fall' | 'impact' | 'tree' | 'out';

export type SimEvent =
  | { type: 'takeoff' }
  | { type: 'land'; impact: number; airTime: number; distance: number; whip: number }
  | { type: 'crash'; reason: CrashReason };

export const G = 9.81;
export const M_RIDER = 78;
export const M_BIKE = 16;
export const M = M_RIDER + M_BIKE;
const RM = M_RIDER / M;
export const WHEEL_R = 0.372;
export const WHEELBASE = 1.27;
const I_PITCH = 30;
const I_YAW = 9;
const I_ROLL = 13;
const I_WHEEL = 0.16;
/** Combined centre of mass in the bike frame with the rider in the neutral attack position. */
const COM_Y = 0.665;
const COM_Z = 0.075;
export const REAR_AXLE = { y: 0.027, z: -0.445 };
export const FRONT_AXLE = { y: 0.027, z: 0.825 };
const HEAD_ANGLE = (63.5 * Math.PI) / 180;
/** Fork axis (direction the front axle moves when the fork compresses). */
export const FORK_AXIS = { y: Math.sin(HEAD_ANGLE), z: -Math.cos(HEAD_ANGLE) };
export const TRAVEL = 0.2;
export const SAG_FRONT = 0.05;
export const SAG_REAR = 0.06;
const PROGRESSION = 0.5;
const K_BUMP = 250000;
export const S_MIN = -0.3;
export const S_MAX = 0.1;
const CD_A = 0.5;
const RHO = 1.2;
const MAX_LEAN = (43 * Math.PI) / 180;
const N_SAMPLES = 9;
const SAMPLE_STEP = (17.5 * Math.PI) / 180;
const SAMPLE_COS: number[] = [];
const SAMPLE_SIN: number[] = [];
for (let k = 0; k < N_SAMPLES; k++) {
  SAMPLE_COS.push(Math.cos((k - 4) * SAMPLE_STEP));
  SAMPLE_SIN.push(Math.sin((k - 4) * SAMPLE_STEP));
}

function springCurve(k: number, x: number): number {
  const r = x / TRAVEL;
  let f = k * x * (1 + PROGRESSION * r * r * r);
  if (x > TRAVEL) f += K_BUMP * (x - TRAVEL);
  return f;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Saturating tyre curve: unit initial slope, peak of 1, falling to ~0.8 when fully sliding. */
function tyreCurve(x: number): number {
  return Math.sin(1.4 * Math.atan(0.714 * x));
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
  constructor(
    readonly front: boolean,
    readonly k: number,
    readonly cComp: number,
    readonly cReb: number,
  ) {}
}

const STATIC_FRONT = (M * G * (COM_Z - REAR_AXLE.z)) / WHEELBASE;
const STATIC_REAR = M * G - STATIC_FRONT;
const K_FRONT = STATIC_FRONT / FORK_AXIS.y / (SAG_FRONT * (1 + PROGRESSION * (SAG_FRONT / TRAVEL) ** 3));
const K_REAR = STATIC_REAR / (SAG_REAR * (1 + PROGRESSION * (SAG_REAR / TRAVEL) ** 3));

/** Points on bike and rider (bike frame) that end the run if they touch the ground. */
const BODY_POINTS: [number, number, number, boolean][] = [
  [0, 1.2, 0.38, true],
  [0, 0.72, -0.12, true],
  [0.38, 0.72, 0.52, false],
  [-0.38, 0.72, 0.52, false],
];

/** Contact spheres used once the bike is tumbling: x, y, z, radius. */
const WRECK_POINTS: [number, number, number, number][] = [
  [0, REAR_AXLE.y, REAR_AXLE.z, WHEEL_R],
  [0, FRONT_AXLE.y, FRONT_AXLE.z, WHEEL_R],
  [0.38, 0.72, 0.52, 0.04],
  [-0.38, 0.72, 0.52, 0.04],
  [0, 0.5, -0.22, 0.08],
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
  crank = 0;
  readonly rear = new Wheel(false, K_REAR, 560, 1350);
  readonly front = new Wheel(true, K_FRONT, 460, 950);

  crashed = false;
  crashReason: CrashReason | null = null;
  /** Free-flying rider after a crash. */
  ragdoll = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, angle: 0, ax: 1, az: 0 };

  // Telemetry for rendering, audio and HUD.
  speed = 0;
  leanAngle = 0;
  airborne = false;
  airTime = 0;
  loadFactor = 1;
  /** Total ground force in units of body weight. */
  gForce = 1;
  pedalling = false;
  /** Yaw of the bike relative to its direction of travel (rad). */
  whipAngle = 0;
  events: SimEvent[] = [];

  private steerIn = 0;
  private sCmd = 0;
  private fuFilt = M * G;
  private overload = 0;
  private maxWhip = 0;
  private takeoffX = 0;
  private takeoffZ = 0;
  private flying = false;
  private nTmp = { x: 0, y: 1, z: 0 };
  private obs = { nx: 0, nz: 0, pen: 0 };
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

  constructor(private terrain: Terrain) {}

  setTerrain(t: Terrain): void {
    this.terrain = t;
  }

  /** Place the bike on the ground at (x, z) facing along (dirX, dirZ), rolling at `speed`. */
  reset(x: number, z: number, dirX: number, dirZ: number, speed: number): void {
    const t = this.terrain;
    const dl = Math.hypot(dirX, dirZ);
    dirX /= dl;
    dirZ /= dl;
    const rxw = x + dirX * REAR_AXLE.z;
    const rzw = z + dirZ * REAR_AXLE.z;
    const fxw = x + dirX * FRONT_AXLE.z;
    const fzw = z + dirZ * FRONT_AXLE.z;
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
    const bbH = WHEEL_R - REAR_AXLE.y;
    const ox = rxw + Fx * -REAR_AXLE.z + Ux * bbH;
    const oy = hr + Fy * -REAR_AXLE.z + Uy * bbH;
    const oz = rzw + Fz * -REAR_AXLE.z + Uz * bbH;
    this.px = ox + Ux * COM_Y + Fx * COM_Z;
    this.py = oy + Uy * COM_Y + Fy * COM_Z;
    this.pz = oz + Uz * COM_Y + Fz * COM_Z;
    this.vx = Fx * speed;
    this.vy = Fy * speed;
    this.vz = Fz * speed;
    this.wx = this.wy = this.wz = 0;
    this.s = this.sd = this.sCmd = this.shift = this.steer = this.steerIn = 0;
    this.rear.x = SAG_REAR;
    this.front.x = SAG_FRONT;
    for (const w of [this.rear, this.front]) {
      w.spin = speed / WHEEL_R;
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
    this.airTime = 0;
    this.loadFactor = 1;
    this.fuFilt = M * G;
    this.overload = 0;
    this.maxWhip = 0;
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
    const cy = y - (COM_Y + RM * this.s);
    const cz = z - (COM_Z + RM * this.shift);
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
    this.steerIn += clamp(c.steer - this.steerIn, -9 * dt, 9 * dt);
    const brakeF = clamp(c.brakeFront, 0, 1);
    const brakeR = clamp(c.brakeRear, 0, 1);
    const shiftTarget = clamp(c.lean, -1, 1) * 0.16 - 0.09 * brakeF + 0.05 * clamp(c.pedal, 0, 1);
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
    this.leanAngle = lean;
    const vf = this.vx * hx + this.vz * hz;
    const speed = Math.hypot(this.vx, this.vy, this.vz);
    this.speed = speed;
    const load = this.loadFactor;

    // Steering: the rider asks for a path curvature, leans the bike towards the matching lean
    // angle, and the bars follow the curvature that keeps the current lean in balance.
    const v2 = Math.max(vf * vf, 0.25);
    const kMax = Math.min(1 / 2.4, (G * Math.tan(MAX_LEAN)) / v2);
    const kWant = -this.steerIn * kMax;
    const leanTarget = clamp(Math.atan((vf * vf * kWant) / G), -MAX_LEAN, MAX_LEAN);
    const blend = smoothstep(1.5, 5, vf);
    const kBal = (G * Math.tan(clamp(lean, -1.1, 1.1))) / Math.max(vf * vf, 2.25);
    const kCmd = kWant + (kBal - kWant) * blend;
    let steerTarget = Math.atan(WHEELBASE * kCmd);

    // Bike origin (bottom bracket) and velocity bookkeeping.
    const comY = COM_Y + RM * this.s;
    const comZ = COM_Z + RM * this.shift;
    const ox = this.px - ux * comY - fx * comZ;
    const oy = this.py - uy * comY - fy * comZ;
    const oz = this.pz - uz * comY - fz * comZ;
    // Frame velocity offset caused by the rider moving on the bike.
    const rvx = -ux * RM * this.sd;
    const rvy = -uy * RM * this.sd;
    const rvz = -uz * RM * this.sd;

    // Counter-steer into a rear slide, as the front wheel's trail would.
    {
      const ry = REAR_AXLE.y - comY;
      const rz = REAR_AXLE.z - comZ;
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
    steerTarget = clamp(steerTarget, -0.72, 0.72);
    this.steer += (steerTarget - this.steer) * (1 - Math.exp(-dt / 0.045));

    // Drivetrain and brakes.
    const pedal = clamp(c.pedal, 0, 1);
    const pitchUp = Math.asin(clamp(fy, -1, 1));
    let drive = 0;
    if (pedal > 0.02) {
      drive = Math.min((850 * pedal) / Math.max(vf, 0.5), 380 * pedal);
      drive *= 1 - smoothstep(13, 16.5, vf);
      // Ease off as the front wheel lifts rather than looping out.
      drive *= 0.15 + 0.85 * smoothstep(0, 110, this.front.load);
    }
    this.pedalling = pedal > 0.02 && this.rear.grounded;
    if (pedal > 0.02) this.crank += dt * clamp((vf / WHEEL_R) * 0.42, 4, 12.5);
    // The rider eases off the front brake as the rear wheel goes light.
    const otb = this.rear.grounded || !this.front.grounded ? smoothstep(15, 170, this.rear.load) : 0.15;
    const brakeTqF = brakeF * 335 * (this.front.grounded ? otb : 1);
    const brakeTqR = brakeR * 200;

    this.Fx = this.Fy = this.Fz = 0;
    this.Tx = this.Ty = this.Tz = 0;

    const flick = clamp(c.flick, -1, 1);
    this.wheelForces(this.rear, dt, ox, oy, oz, rvx, rvy, rvz, drive * WHEEL_R, brakeTqR, 1 - 0.55 * Math.abs(flick));
    this.wheelForces(this.front, dt, ox, oy, oz, rvx, rvy, rvz, 0, brakeTqF, 1);

    const totalN = this.rear.load + this.front.load;
    this.gForce = totalN / (M * G);
    this.loadFactor += (clamp(totalN / (0.4 * M * G), 0, 1) - this.loadFactor) * (1 - Math.exp(-dt / 0.04));

    // --- Rider on their legs ---------------------------------------------------------------
    const Fu = this.Fx * ux + this.Fy * uy + this.Fz * uz;
    this.fuFilt += (Fu - this.fuFilt) * (1 - Math.exp(-dt / 0.07));
    const pump = clamp(c.pump, -1, 1);
    const sTarget = pump > 0 ? pump * (S_MAX - 0.01) : pump * -(S_MIN + 0.03);
    // Legs move the body at a finite rate, which also spreads each push through the compression.
    this.sCmd += clamp(sTarget - this.sCmd, -2.2 * dt, 2.2 * dt);
    let legs = this.fuFilt * RM + 9000 * (this.sCmd - this.s) - 560 * this.sd;
    legs = clamp(legs, -260, 2600);
    if (this.s > S_MAX) legs -= 60000 * (this.s - S_MAX) + 700 * Math.max(this.sd, 0);
    else if (this.s < S_MIN) legs += 60000 * (S_MIN - this.s) - 700 * Math.min(this.sd, 0);
    const sdd = legs * (1 / M_RIDER + 1 / M_BIKE) - Fu / M_BIKE;
    this.sd += sdd * dt;
    this.s += this.sd * dt;

    // --- Gravity and aerodynamic drag ----------------------------------------------------
    this.Fy -= M * G;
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
    let tRoll = -clamp(5200 * (leanTarget - lean) + 1350 * wRoll, -1500, 1500) * load;
    let tYaw = flick * 280 * load;
    let tPitch = leanIn * 260 * load;

    // With one wheel on the ground the rider moves their hips to keep the bike level with the
    // slope (stops rear-wheel bucks turning into a trip over the bars). Pulling the stick
    // overrides it, so manuals and nose-wheelies are still the rider's call.
    {
      const one = this.rear.grounded !== this.front.grounded;
      const w = this.rear.grounded ? this.rear : this.front;
      if (one && vf > 1) {
        const slopePitch = Math.atan2(-(w.nx * hx + w.nz * hz), Math.max(0.2, w.ny));
        const gain = (1 - Math.abs(leanIn)) * Math.min(1, load * 3);
        tPitch -= clamp(900 * (slopePitch - pitchUp) + 260 * wPitch, -380, 380) * gain;
      }
    }

    // In the air: body english. Whip with the flick stick, tuck/extend to pitch, and
    // by default follow the arc of the jump and straighten up for landing.
    const vh = Math.hypot(this.vx, this.vz);
    let whip = 0;
    if (vh > 1.5) whip = Math.atan2(this.vz * hx - this.vx * hz, this.vx * hx + this.vz * hz);
    this.whipAngle = whip;
    if (air > 0.01) {
      const whipTarget = flick * 1.25;
      tYaw += clamp(440 * (whipTarget - whip) - 100 * wYaw, -170, 170) * air * (vh > 1.5 ? 1 : 0);
      const rollTarget = -0.45 * flick - 0.3 * this.steerIn;
      tRoll -= clamp(470 * (rollTarget - lean) + 125 * wRoll, -130, 130) * air;
      const arc = vh > 1.5 ? Math.atan2(this.vy, vh) : pitchUp;
      const pitchTarget = clamp(arc * 0.85, -0.75, 0.6) - leanIn * 0.5;
      tPitch += -clamp(750 * (pitchTarget - pitchUp) + 240 * wPitch, -200, 200) * air;
      if (Math.abs(whip) > this.maxWhip) this.maxWhip = Math.abs(whip);
    }
    this.Tx += lx * tPitch + ux * tYaw + fx * tRoll;
    this.Ty += ly * tPitch + uy * tYaw + fy * tRoll;
    this.Tz += lz * tPitch + uz * tYaw + fz * tRoll;

    // --- Integrate ---------------------------------------------------------------------
    this.vx += (this.Fx / M) * dt;
    this.vy += (this.Fy / M) * dt;
    this.vz += (this.Fz / M) * dt;
    this.px += this.vx * dt;
    this.py += this.vy * dt;
    this.pz += this.vz * dt;
    this.integrateRotation(dt, I_PITCH, I_YAW, I_ROLL);

    // --- Air / landing bookkeeping -----------------------------------------------------
    const bothOff = !this.rear.grounded && !this.front.grounded;
    if (bothOff) {
      this.airTime += dt;
      if (!this.flying && this.airTime > 0.12) {
        this.flying = true;
        this.maxWhip = Math.abs(whip);
        this.takeoffX = this.px;
        this.takeoffZ = this.pz;
        this.events.push({ type: 'takeoff' });
      }
    } else {
      if (this.flying) {
        const n = this.rear.grounded ? this.rear : this.front;
        const impact = Math.max(0, -(this.vx * n.nx + this.vy * n.ny + this.vz * n.nz));
        this.events.push({
          type: 'land',
          impact,
          airTime: this.airTime,
          distance: Math.hypot(this.px - this.takeoffX, this.pz - this.takeoffZ),
          whip: this.maxWhip,
        });
        this.flying = false;
      }
      this.airTime = 0;
    }
    this.airborne = this.flying;

    this.checkCrash(dt, totalN);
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
      dy = FORK_AXIS.y;
      dz = FORK_AXIS.z;
      ay = FRONT_AXLE.y - dy * SAG_FRONT;
      az = FRONT_AXLE.z - dz * SAG_FRONT;
    } else {
      dy = 1;
      dz = 0;
      ay = REAR_AXLE.y - SAG_REAR;
      az = REAR_AXLE.z;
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
      const cs = SAMPLE_COS[idx] * WHEEL_R;
      const sn = SAMPLE_SIN[idx] * WHEEL_R;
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
    const extendRate = springCurve(w.k, prev) / w.cReb + 0.3;
    let x = Math.max(xReq, prev - extendRate * dt, 0);
    const wasGrounded = w.grounded;
    let Fs = 0;
    if (x > xReq + 1e-5) {
      w.grounded = false;
    } else {
      w.grounded = true;
      const xd = (x - prev) / dt;
      let damp: number;
      if (xd >= 0) damp = xd < 1.2 ? w.cComp * xd : w.cComp * (1.2 + 0.35 * (xd - 1.2));
      else damp = w.cReb * xd;
      if (x > TRAVEL) damp += 2500 * Math.max(xd, 0);
      Fs = Math.max(0, springCurve(w.k, x) + damp);
    }
    if (x > TRAVEL + 0.06) x = TRAVEL + 0.06;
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
    const mu = surf.mu;
    const cap = mu * Fn;

    // Longitudinal: assume the tyre rolls without slipping and find the force that requires;
    // if that exceeds the available grip the tyre slips (spins up or locks).
    const before = w.spin;
    const wGround = vLong / WHEEL_R;
    const ref = Math.abs(before) > 0.05 ? before : wGround;
    const brakeDir = Math.tanh(ref / 0.6);
    const stick = (driveTq - brakeTq * brakeDir - (I_WHEEL * (wGround - before)) / dt) / WHEEL_R;
    let Flong: number;
    let spin: number;
    if (Math.abs(stick) <= cap) {
      Flong = stick;
      spin = wGround;
    } else {
      Flong = Math.sign(stick) * cap;
      spin = before + (dt * (driveTq - brakeTq * brakeDir - Flong * WHEEL_R)) / I_WHEEL;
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
      const muLat = mu * gripScale;
      const demand = (-9 * alpha + 0.9 * camber) / muLat;
      const used = Flong / cap;
      Flat = muLat * Fn * tyreCurve(demand) * Math.sqrt(Math.max(0, 1 - 0.85 * used * used));
      w.slide = Math.abs(demand) > 2.2 ? Math.abs(vLat) : 0;
    }
    Flong -= surf.rr * Fn * Math.tanh(vLong / 0.5);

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
    for (const [bx, by, bz, onRider] of BODY_POINTS) {
      this.toWorld(bx, by + (onRider ? this.s : 0), bz, p);
      if (p.y < t.heightAt(p.x, p.z) - 0.02) {
        this.crash('fall');
        return;
      }
    }
    // Sustained overload: suspension and legs are bottomed out and the hit goes into the rider.
    if (totalN > 10.5 * M * G) this.overload += dt;
    else this.overload = 0;
    if (this.overload > 0.012) {
      this.crash('impact');
      return;
    }
    if (t.obstacleAt) {
      const o = this.obs;
      this.toWorld(0, FRONT_AXLE.y, FRONT_AXLE.z, p);
      const hitFront = t.obstacleAt(p.x, p.z, 0.12, o);
      const hit = hitFront || t.obstacleAt(this.px, this.pz, 0.28, o);
      if (hit) {
        const vn = this.vx * o.nx + this.vz * o.nz;
        if (vn < -3) {
          this.crash('tree');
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
    this.crashed = true;
    this.crashReason = reason;
    this.flying = false;
    this.airborne = false;
    const p = this.nTmp;
    this.toWorld(0, 0.8 + this.s, 0, p);
    const r = this.ragdoll;
    r.x = p.x;
    r.y = p.y;
    r.z = p.z;
    // The rider keeps going while the bike stops underneath them.
    r.vx = this.vx * 1.02 + this.ux * 1.2;
    r.vy = this.vy + 1.6;
    r.vz = this.vz * 1.02 + this.uz * 1.2;
    r.ax = this.lx;
    r.az = this.lz;
    r.spin = 5 + Math.min(6, this.speed * 0.4);
    r.angle = 0;
    this.vx *= 0.75;
    this.vz *= 0.75;
    this.events.push({ type: 'crash', reason });
  }

  /** Post-crash: the bike tumbles as a bare rigid body and the rider flies on as a ragdoll. */
  private stepWreck(dt: number): void {
    this.updateAxes();
    const t = this.terrain;
    const p = this.nTmp;
    this.Fx = 0;
    this.Fy = -M_BIKE * G;
    this.Fz = 0;
    this.Tx = this.Ty = this.Tz = 0;
    const n = { x: 0, y: 1, z: 0 };
    for (const [bx, by, bz, rad] of WRECK_POINTS) {
      this.toWorld(bx, by, bz, p);
      const pen = t.heightAt(p.x, p.z) - (p.y - rad);
      if (pen <= 0) continue;
      t.normalAt(p.x, p.z, n);
      const rx = p.x - this.px;
      const ry = p.y - this.py;
      const rz = p.z - this.pz;
      const vx = this.vx + this.wy * rz - this.wz * ry;
      const vy = this.vy + this.wz * rx - this.wx * rz;
      const vz = this.vz + this.wx * ry - this.wy * rx;
      const vn = vx * n.x + vy * n.y + vz * n.z;
      const fn = Math.max(0, 9000 * pen - 260 * vn);
      const tx = vx - n.x * vn;
      const ty = vy - n.y * vn;
      const tz = vz - n.z * vn;
      const tl = Math.hypot(tx, ty, tz);
      const ff = tl > 1e-3 ? (-0.7 * fn * Math.min(1, tl / 0.5)) / tl : 0;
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
    this.vx += (this.Fx / M_BIKE) * dt;
    this.vy += (this.Fy / M_BIKE) * dt;
    this.vz += (this.Fz / M_BIKE) * dt;
    this.px += this.vx * dt;
    this.py += this.vy * dt;
    this.pz += this.vz * dt;
    const damp = 1 - 0.6 * dt;
    this.wx *= damp;
    this.wy *= damp;
    this.wz *= damp;
    this.integrateRotation(dt, 5, 2.5, 3.5);
    for (const w of [this.rear, this.front]) {
      w.spin *= 1 - 1.5 * dt;
      w.angle += w.spin * dt;
      w.x += (0 - w.x) * (1 - Math.exp(-dt * 8));
      w.load = 0;
      w.slide = 0;
      w.grounded = false;
    }
    this.speed = Math.hypot(this.vx, this.vy, this.vz);
    this.gForce = 0;
    this.loadFactor = 0;

    const r = this.ragdoll;
    r.vy -= G * dt;
    r.x += r.vx * dt;
    r.y += r.vy * dt;
    r.z += r.vz * dt;
    const pen = t.heightAt(r.x, r.z) + 0.3 - r.y;
    if (pen > 0) {
      t.normalAt(r.x, r.z, n);
      r.y += pen;
      const vn = r.vx * n.x + r.vy * n.y + r.vz * n.z;
      if (vn < 0) {
        r.vx -= n.x * vn * 1.25;
        r.vy -= n.y * vn * 1.25;
        r.vz -= n.z * vn * 1.25;
      }
      const f = Math.exp(-dt * 3.2);
      r.vx *= f;
      r.vz *= f;
      r.spin = Math.hypot(r.vx, r.vy, r.vz) * 1.6;
    }
    r.angle += r.spin * dt;
  }
}
