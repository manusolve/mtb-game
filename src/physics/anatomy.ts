/**
 * Which way the ragdoll's joints are allowed to go. Distance limits alone let a knee or elbow fold
 * through to the wrong side, so these work from the direction of each bend.
 */
import { Vector3 } from 'three';
import { J } from './pose';

const across = new Vector3();
const up = new Vector3();
const fwd = new Vector3();
const line = new Vector3();
const pole = new Vector3();
const off = new Vector3();
const d = new Vector3();

/** Share of a bend's error put right each pass; firmer than this and it shakes against the ground. */
const FIRM = 0.3;
/** Knees and elbows are held firmer: a joint folded the wrong way is the thing people see. */
const HINGE_FIRM = 0.75;

/**
 * Keep `mid` on the `pole` side of the line from `root` to `end`, and no further than `sideways`
 * out of that plane. Moves the three joints against each other so momentum is kept.
 */
function hinge(pos: Vector3[], root: number, mid: number, end: number, sideways: number): void {
  off.subVectors(pos[mid], pos[root]);
  line.subVectors(pos[end], pos[root]).normalize();
  off.addScaledVector(line, -off.dot(line));
  pole.addScaledVector(line, -pole.dot(line));
  // With the limb lying along the pole there is no telling which way it bends; fade out towards that.
  const sure = pole.lengthSq();
  if (sure < 0.05) return;
  pole.normalize();
  const along = off.dot(pole);
  d.set(0, 0, 0);
  if (along < 0) d.addScaledVector(pole, -along);
  off.addScaledVector(pole, -along);
  const side = off.length();
  if (side > sideways) d.addScaledVector(off, (sideways - side) / side);
  d.multiplyScalar(HINGE_FIRM * Math.min(1, sure * 2));
  pos[mid].addScaledVector(d, 0.6);
  pos[root].addScaledVector(d, -0.2);
  pos[end].addScaledVector(d, -0.2);
}

/** Keep the bone from `a` to `b` at least `min` along `axis` (a negative `min` allows some travel behind). */
function swing(pos: Vector3[], a: number, b: number, axis: Vector3, min: number): void {
  const v = d.subVectors(pos[b], pos[a]).dot(axis);
  if (v >= min) return;
  const c = (min - v) * 0.5 * FIRM;
  pos[b].addScaledVector(axis, c);
  pos[a].addScaledVector(axis, -c);
}

/** The body's own directions: across to its left, up the spine, and out of its chest. */
export function torsoFrame(pos: Vector3[], outAcross: Vector3, outUp: Vector3, outFwd: Vector3): void {
  outUp.subVectors(pos[J.chest], pos[J.hip]).normalize();
  outAcross.subVectors(pos[J.shL], pos[J.shR]).add(d.subVectors(pos[J.thL], pos[J.thR]));
  outAcross.addScaledVector(outUp, -outAcross.dot(outUp)).normalize();
  outFwd.crossVectors(outAcross, outUp);
}

export function applyAnatomy(pos: Vector3[]): void {
  torsoFrame(pos, across, up, fwd);
  // Neck: a little way back, a fair way forward.
  swing(pos, J.chest, J.head, fwd, -0.06);
  swing(pos, J.chest, J.head, up, 0.12);
  for (let i = 0; i < 2; i++) {
    const side = i ? -1 : 1;
    // Hips barely extend, and legs do not cross far over.
    swing(pos, J.thL + i, J.knL + i, fwd, -0.14);
    // Shoulders reach forward, up and out, not far behind the back.
    swing(pos, J.shL + i, J.elL + i, fwd, -0.16);
    // Knees bend with the shin going back: the kneecap leads the line from hip to foot.
    line.subVectors(pos[J.foL + i], pos[J.thL + i]).normalize();
    pole.crossVectors(line, across);
    hinge(pos, J.thL + i, J.knL + i, J.foL + i, 0.07);
    // Elbows bend with the forearm coming forward: the point of the elbow stays back and out.
    pole.copy(fwd).multiplyScalar(-1).addScaledVector(across, side * 0.8).addScaledVector(up, -0.3);
    hinge(pos, J.shL + i, J.elL + i, J.haL + i, 0.16);
  }
}
