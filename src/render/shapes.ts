import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const V = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
const Y = V(0, 1, 0);

/**
 * Tube swept along points. Sections are [position 0..1, half-width across the bike, half-depth].
 * `corner` shapes the section: 1 is an oval, smaller is boxier, like hydroformed or welded box tube.
 */
export function sweep(points: THREE.Vector3[], sections: [number, number, number][], sides = 14, steps = 20, corner = 1): THREE.BufferGeometry {
  const curve = points.length > 2 ? new THREE.CatmullRomCurve3(points, false, 'centripetal') : new THREE.LineCurve3(points[0], points[1]);
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const at = (t: number, k: 1 | 2): number => {
    let i = 0;
    while (i < sections.length - 2 && t > sections[i + 1][0]) i++;
    const u = Math.min(1, Math.max(0, (t - sections[i][0]) / (sections[i + 1][0] - sections[i][0])));
    const e = u * u * (3 - 2 * u);
    return sections[i][k] * (1 - e) + sections[i + 1][k] * e;
  };
  const side = V(1, 0, 0);
  const depth = V(0, 0, 0);
  const len = curve.getLength();
  for (let r = 0; r <= steps; r++) {
    const t = r / steps;
    const p = curve.getPointAt(t);
    const tan = curve.getTangentAt(t);
    if (Math.abs(tan.x) > 0.95) side.set(0, 0, 1);
    else side.set(1, 0, 0);
    side.addScaledVector(tan, -side.dot(tan)).normalize();
    depth.crossVectors(tan, side);
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const c = Math.sign(ca) * Math.abs(ca) ** corner * at(t, 1);
      const s = Math.sign(sa) * Math.abs(sa) ** corner * at(t, 2);
      pos.push(p.x + side.x * c + depth.x * s, p.y + side.y * c + depth.y * s, p.z + side.z * c + depth.z * s);
      uv.push(j / sides, t * len * 4);
      if (r < steps && j < sides) {
        const k = r * (sides + 1) + j;
        idx.push(k, k + 1, k + sides + 1, k + 1, k + sides + 2, k + sides + 1);
      }
    }
  }
  for (const [ring, flip] of [
    [0, true],
    [steps, false],
  ] as const) {
    const base = ring * (sides + 1);
    const c = curve.getPointAt(ring / steps);
    const k = pos.length / 3;
    pos.push(c.x, c.y, c.z);
    uv.push(0.5, 0.5);
    for (let j = 0; j < sides; j++) idx.push(k, base + j + (flip ? 1 : 0), base + j + (flip ? 0 : 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  // Triangles are wound for either handedness; make sure they face out.
  g.setIndex(idx);
  g.computeVertexNormals();
  const n = g.getAttribute('normal');
  const mid = sides + 1;
  const c0 = curve.getPointAt(1 / steps);
  const out = V(pos[mid * 3] - c0.x, pos[mid * 3 + 1] - c0.y, pos[mid * 3 + 2] - c0.z);
  if (out.dot(V(n.getX(mid), n.getY(mid), n.getZ(mid))) < 0) {
    for (let i = 0; i < idx.length; i += 3) [idx[i], idx[i + 1]] = [idx[i + 1], idx[i]];
    g.setIndex(idx);
    g.computeVertexNormals();
  }
  return g;
}

export function rod(a: THREE.Vector3, b: THREE.Vector3, r: number, r2 = r, sides = 12): THREE.BufferGeometry {
  const d = b.clone().sub(a);
  const l = d.length();
  const g = new THREE.CylinderGeometry(r2, r, l, sides);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(Y, d.divideScalar(l)));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  return g;
}

/** Cylinder lying across the bike. */
export function barrel(r: number, width: number, x = 0, y = 0, z = 0, sides = 18): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r, r, width, sides);
  g.rotateZ(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}

export function box(w: number, h: number, d: number, x = 0, y = 0, z = 0, rx = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return g;
}

/** Flat plate cut from an outline in the bike's side view (z, y), with optional round holes. */
export function plate(outline: [number, number][], thick: number, x = 0, holes: [number, number, number][] = [], bevel = 0.0012): THREE.BufferGeometry {
  const s = new THREE.Shape(outline.map(([z, y]) => new THREE.Vector2(z, y)));
  for (const [z, y, r] of holes) {
    const h = new THREE.Path();
    h.absarc(z, y, r, 0, Math.PI * 2, true);
    s.holes.push(h);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 1, curveSegments: 10 });
  g.translate(0, 0, -thick / 2);
  g.rotateY(-Math.PI / 2);
  // Shape X (our z) now runs along +Z.
  g.translate(x, 0, 0);
  return g;
}

/** Outline of a sprocket or chainring. */
export function toothed(teeth: number, r: number, depth: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < teeth; i++) {
    for (const [f, k] of [
      [0, 0],
      [0.3, 0],
      [0.45, 1],
      [0.6, 1],
    ]) {
      const a = ((i + f) / teeth) * Math.PI * 2;
      out.push([Math.cos(a) * (r + depth * k), Math.sin(a) * (r + depth * k)]);
    }
  }
  return out;
}

export function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const flat = list.map((g) => {
    const n = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(n.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') n.deleteAttribute(k);
    return n;
  });
  return mergeGeometries(flat)!;
}

/** Places a unit-length (Y, centred) object between two points. */
export function span(o: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, stretch = true): void {
  const d = tmp.subVectors(b, a);
  const l = d.length() || 1e-6;
  o.position.addVectors(a, b).multiplyScalar(0.5);
  if (stretch) o.scale.y = l;
  o.quaternion.setFromUnitVectors(Y, d.divideScalar(l));
}
const tmp = V(0, 0, 0);
