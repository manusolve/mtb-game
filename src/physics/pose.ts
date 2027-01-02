import { Quaternion, Vector3 } from 'three';
import type { BikeSim } from './bike';

/** Joints of the rider, shared by the visible model and the crash ragdoll. */
export const J = { head: 0, chest: 1, hip: 2, shL: 3, shR: 4, elL: 5, elR: 6, haL: 7, haR: 8, thL: 9, thR: 10, knL: 11, knR: 12, foL: 13, foR: 14 } as const;
export const JOINTS = 15;
export const CRANK = 0.165;
export const BONE = { upperArm: 0.31, foreArm: 0.29, thigh: 0.43, shin: 0.42, spine: 0.54 };

/** How far the bike is thrown from side to side under the rider in a sprint (rad, + = tipped right). */
export function sprintRock(sim: BikeSim, crank: number): number {
  return -Math.sin(crank) * 0.11 * sim.sprint;
}

const dir = new Vector3();
const perp = new Vector3();

/** Two-bone IK: joint position for a limb from `a` to `b`, bending towards `pole`. */
export function solveJoint(a: Vector3, b: Vector3, l1: number, l2: number, pole: Vector3, out: Vector3): void {
  dir.subVectors(b, a);
  let d = dir.length();
  dir.divideScalar(d || 1);
  d = Math.min(d, (l1 + l2) * 0.999);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  perp.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
  out.copy(a).addScaledVector(dir, along).addScaledVector(perp, h);
}

/** Middle of the handlebar in the bike frame, before steering. */
export function barCentre(sim: BikeSim, out: Vector3): Vector3 {
  const s = sim.spec;
  return out.set(0, s.stack + 0.06, s.reach + 0.032);
}

const bar = new Vector3();
const axis = new Vector3();
const q = new Quaternion();
const pole = new Vector3();

/** Attack-position pose in the bike frame. */
export function riderPose(sim: BikeSim, crank: number, out: Vector3[]): void {
  const { s, shift, sprint, leanAngle: lean } = sim;
  // The body sinks about half as far as the physics mass does: knees and elbows soak up, not the whole rider.
  const sink = s < 0 ? s * 0.5 : s * 0.7;
  const crouch = Math.min(1, Math.max(0, -sink / 0.2)) * 0.6;
  const ca = Math.cos(crank);
  const sa = Math.sin(crank);
  out[J.foL].set(0.135, -CRANK * ca + 0.05, -CRANK * sa + 0.02);
  out[J.foR].set(-0.135, CRANK * ca + 0.05, CRANK * sa + 0.02);
  // Sprinting: up out of the saddle, forward over the cranks, weight over the pedal going down.
  const hip = out[J.hip].set(-lean * 0.07 - sa * 0.04 * sprint, 0.65 + sink + (0.06 + 0.02 * Math.abs(sa)) * sprint - Math.max(0, -shift) * 0.3, -0.15 + shift * 1.1 - 0.13 * crouch + 0.13 * sprint);
  // In the air the bike moves about under the rider, who stays more upright than it does.
  const apart = sim.airborne ? -lean : 0;
  hip.x += apart * 0.1;
  barCentre(sim, bar);
  axis.set(0, sim.spec.forkAxis.y, sim.spec.forkAxis.z);
  q.setFromAxisAngle(axis, sim.barAngle);
  for (const [j, side] of [
    [J.haL, 1],
    [J.haR, -1],
  ]) out[j].set(0.345 * side, 0.025, -0.045).applyQuaternion(q).add(bar);
  // The hands and feet go with the bike as it rocks; the body stays over the middle.
  const rock = sprintRock(sim, crank);
  if (rock !== 0) {
    q.setFromAxisAngle(axis.set(0, 0, 1), rock);
    const bb = sim.spec.bb;
    for (const j of [J.haL, J.haR, J.foL, J.foR]) {
      out[j].y += bb;
      out[j].applyQuaternion(q).y -= bb;
    }
  }
  let beta = 0.7 + 0.35 * crouch - shift * 0.9 + 0.22 * sprint;
  const chest = out[J.chest];
  for (let i = 0; i < 8; i++) {
    chest.set(hip.x - lean * 0.12 + apart * 0.08 + sa * 0.015 * sprint, hip.y + BONE.spine * Math.cos(beta), hip.z + BONE.spine * Math.sin(beta));
    if (chest.distanceTo(bar) < 0.57) break;
    beta += 0.09;
  }
  out[J.head].set(chest.x * 0.9, chest.y + 0.19, chest.z + 0.1);
  for (let i = 0; i < 2; i++) {
    const side = i ? -1 : 1;
    out[J.shL + i].set(chest.x + 0.205 * side, chest.y - 0.03, chest.z);
    out[J.thL + i].set(hip.x + 0.1 * side, hip.y - 0.02, hip.z);
    solveJoint(out[J.shL + i], out[J.haL + i], BONE.upperArm, BONE.foreArm, pole.set(side, 0.35, -0.5), out[J.elL + i]);
    const foot = out[J.foL + i];
    foot.y += 0.06;
    solveJoint(out[J.thL + i], foot, BONE.thigh, BONE.shin, pole.set(0.28 * side, 0.2, 1), out[J.knL + i]);
  }
}
