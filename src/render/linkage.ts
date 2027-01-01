/**
 * Rear suspension kinematics in the bike's side view. The swingarm turns about its main pivot,
 * the seatstay is a rigid link from axle to rocker, and the rocker squeezes the shock.
 * All points are [y, z] at sag.
 */
export type P2 = [number, number];

export interface LinkageDef {
  pivot: P2;
  rockerPivot: P2;
  /** Seatstay to rocker joint. */
  stay: P2;
  /** Shock eyelet on the rocker, and its mount on the frame. */
  eye: P2;
  mount: P2;
}

export interface LinkageState {
  axle: P2;
  stay: P2;
  eye: P2;
  /** Swingarm rotation from sag (rad, about +X). */
  arm: number;
  rocker: number;
}

const dist = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

export class Linkage {
  readonly state: LinkageState;
  private armLen: number;
  private stayLen: number;
  private rockLen: number;
  private armA0: number;
  private rockA0: number;

  constructor(
    readonly def: LinkageDef,
    private axle0: P2,
  ) {
    this.armLen = dist(def.pivot, axle0);
    this.stayLen = dist(axle0, def.stay);
    this.rockLen = dist(def.rockerPivot, def.stay);
    this.armA0 = Math.atan2(axle0[0] - def.pivot[0], axle0[1] - def.pivot[1]);
    this.rockA0 = Math.atan2(def.stay[0] - def.rockerPivot[0], def.stay[1] - def.rockerPivot[1]);
    this.state = { axle: [...axle0], stay: [...def.stay], eye: [...def.eye], arm: 0, rocker: 0 };
  }

  /** Move the axle `dy` metres up from its sag height. */
  solve(dy: number): LinkageState {
    const { def, state } = this;
    const up = Math.max(-0.98 * this.armLen, Math.min(0.98 * this.armLen, this.axle0[0] + dy - def.pivot[0]));
    state.axle[0] = def.pivot[0] + up;
    state.axle[1] = def.pivot[1] - Math.sqrt(this.armLen ** 2 - up * up);
    const armA = Math.atan2(state.axle[0] - def.pivot[0], state.axle[1] - def.pivot[1]);
    state.arm = wrap(this.armA0 - armA);

    // Rocker joint: where the seatstay's circle meets the rocker's, on the side it started.
    const [ay, az] = state.axle;
    const [ry, rz] = def.rockerPivot;
    const d = Math.hypot(ry - ay, rz - az);
    const a = (this.stayLen ** 2 - this.rockLen ** 2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, this.stayLen ** 2 - a * a));
    const uy = (ry - ay) / d;
    const uz = (rz - az) / d;
    const c1: P2 = [ay + uy * a - uz * h, az + uz * a + uy * h];
    const c2: P2 = [ay + uy * a + uz * h, az + uz * a - uy * h];
    const s = dist(c1, state.stay) < dist(c2, state.stay) ? c1 : c2;
    state.stay[0] = s[0];
    state.stay[1] = s[1];
    const turn = wrap(Math.atan2(s[0] - ry, s[1] - rz) - this.rockA0);
    state.rocker = -turn;
    const ey = def.eye[0] - ry;
    const ez = def.eye[1] - rz;
    state.eye[0] = ry + ey * Math.cos(turn) + ez * Math.sin(turn);
    state.eye[1] = rz + ez * Math.cos(turn) - ey * Math.sin(turn);
    return state;
  }

  get shockLength(): number {
    return dist(this.state.eye, this.def.mount);
  }
}

function wrap(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export const LINKAGES: Record<string, LinkageDef> = {
  // Upright shock in front of the seat tube, driven by a long rocker straight off the seatstays.
  anvil: { pivot: [0.05, -0.05], rockerPivot: [0.25, -0.006], stay: [0.3, -0.138], eye: [0.318, 0.064], mount: [0.092, 0.076] },
  // High main pivot with an idler; the axle path runs up and back.
  magpie: { pivot: [0.155, -0.023], rockerPivot: [0.275, -0.006], stay: [0.37, -0.068], eye: [0.323, 0.077], mount: [0.095, 0.108] },
  // Four-bar with the shock lying along the down tube.
  drover: { pivot: [0.042, -0.044], rockerPivot: [0.284, -0.022], stay: [0.356, -0.142], eye: [0.341, 0.027], mount: [0.156, 0.132] },
  // Flat shock under the top tube, pushed along by the seatstays.
  sprig: { pivot: [0.052, -0.046], rockerPivot: [0.332, -0.056], stay: [0.403, -0.129], eye: [0.381, -0.08], mount: [0.422, 0.105] },
};
