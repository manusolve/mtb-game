/** The crashed bike as something the rider can hit: two solid wheels and a handful of tubes. */
import { Vector3 } from 'three';
import type { BikeSpec } from '../bike/spec';

export interface BikeBody {
  spec: BikeSpec;
  toWorld(x: number, y: number, z: number, out: { x: number; y: number; z: number }): void;
  /** The rider has pushed on the bike at `at`: move it by this share of `push`. */
  shove(at: Vector3, push: Vector3): void;
}

interface Capsule {
  a: Vector3;
  b: Vector3;
  r: number;
}

/** Share of each overlap the bike gives way by; the rider takes the rest. */
export const BIKE_YIELD = 0.25;

export class BikeShape {
  private tubes: Capsule[] = [];
  private wheels: { c: Vector3; r: number }[] = [
    { c: new Vector3(), r: 0.37 },
    { c: new Vector3(), r: 0.37 },
  ];
  private axle = new Vector3();
  private d = new Vector3();
  private q = new Vector3();

  /** Take the bike's position for this step. */
  update(bike: BikeBody): void {
    const s = bike.spec;
    const at = (x: number, y: number, z: number, out: Vector3): Vector3 => (bike.toWorld(x, y, z, out), out);
    const P: [number, number, number][][] = [
      [[0, 0, 0], [0, s.stack, s.reach]], // down tube
      [[0, 0, 0], [0, 0.56, -0.16]], // seat tube and saddle post
      [[0, 0.45, -0.12], [0, s.stack - 0.04, s.reach - 0.02]], // top tube
      [[0, 0.57, -0.23], [0, 0.57, -0.08]], // saddle
      [[0, 0, 0], [0, s.rearAxle.y, s.rearAxle.z]], // swingarm
      [[0, s.frontAxle.y, s.frontAxle.z], [0, s.stack + 0.06, s.reach + 0.03]], // fork
      [[-0.36, s.stack + 0.06, s.reach + 0.03], [0.36, s.stack + 0.06, s.reach + 0.03]], // bars
    ];
    P.forEach(([a, b], i) => {
      const t = (this.tubes[i] ??= { a: new Vector3(), b: new Vector3(), r: i === 6 ? 0.02 : 0.035 });
      at(a[0], a[1], a[2], t.a);
      at(b[0], b[1], b[2], t.b);
    });
    at(0, s.rearAxle.y, s.rearAxle.z, this.wheels[0].c);
    at(0, s.frontAxle.y, s.frontAxle.z, this.wheels[1].c);
    this.wheels[0].r = s.wheelRear;
    this.wheels[1].r = s.wheelFront;
    this.axle.set(1, 0, 0);
    at(1, 0, 0, this.axle).sub(at(0, 0, 0, this.q)).normalize();
  }

  /**
   * How to move a ball of `radius` at `p` so it is clear of the bike. Returns false if it already is;
   * otherwise `out` is the deepest single correction needed.
   */
  push(p: Vector3, radius: number, out: Vector3): boolean {
    let best = 0;
    for (const t of this.tubes) {
      const ab = this.q.subVectors(t.b, t.a);
      const u = Math.max(0, Math.min(1, this.d.subVectors(p, t.a).dot(ab) / (ab.lengthSq() || 1)));
      this.d.subVectors(p, t.a).addScaledVector(ab, -u);
      const dist = this.d.length();
      const pen = radius + t.r - dist;
      if (pen > best && dist > 1e-5) {
        best = pen;
        out.copy(this.d).multiplyScalar(pen / dist);
      }
    }
    for (const w of this.wheels) {
      // Nearest point of a solid disc.
      const d = this.d.subVectors(p, w.c);
      const side = d.dot(this.axle);
      const rim = this.q.copy(d).addScaledVector(this.axle, -side);
      const rl = rim.length();
      if (rl > w.r) d.sub(rim.multiplyScalar(w.r / rl));
      else d.copy(this.axle).multiplyScalar(side || 1e-4);
      const dist = d.length();
      const pen = radius + 0.032 - dist;
      if (pen > best && dist > 1e-5) {
        best = pen;
        out.copy(d).multiplyScalar(pen / dist);
      }
    }
    return best > 0;
  }
}
