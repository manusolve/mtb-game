import * as THREE from 'three';

/** Cross-section of a body part: half-width across, half-depth, and how far it bulges backwards. */
export type Profile = (t: number) => [number, number, number];

const ease = (u: number): number => u * u * (3 - 2 * u);

/** Smoothly interpolated profile from rows of [position 0..1, half-width, half-depth, backward bulge]. */
export function profile(rows: [number, number, number, number?][]): Profile {
  return (t) => {
    let i = 0;
    while (i < rows.length - 2 && t > rows[i + 1][0]) i++;
    const u = ease(Math.min(1, Math.max(0, (t - rows[i][0]) / (rows[i + 1][0] - rows[i][0]))));
    const mix = (k: 1 | 2 | 3): number => (rows[i][k] ?? 0) * (1 - u) + (rows[i + 1][k] ?? 0) * u;
    return [mix(1), mix(2), mix(3)];
  };
}

const p = new THREE.Vector3();
const q = new THREE.Vector3();
const tan = new THREE.Vector3();
const side = new THREE.Vector3();
const front = new THREE.Vector3();

/**
 * One continuous skin over a bent path of three points, such as hip, knee and ankle. It is re-shaped
 * every frame, so joints bend and crease like a body instead of hinging like a doll.
 */
export class Flesh {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private centre = new THREE.Vector3();

  constructor(
    private rings: number,
    private sides: number,
    private shape: Profile,
    /** Materials along the length: each covers the part up to `to` (0..1). */
    parts: { to: number; material: THREE.Material }[],
    /** Depth of the cloth creases round the joint, and the radius of the bend. */
    private creases = 0,
    private bend = 0.09,
  ) {
    const geo = new THREE.BufferGeometry();
    this.pos = new Float32Array((rings + 1) * (sides + 1) * 3);
    const uv = new Float32Array((rings + 1) * (sides + 1) * 2);
    const idx: number[] = [];
    for (let r = 0; r <= rings; r++) {
      for (let j = 0; j <= sides; j++) {
        const k = r * (sides + 1) + j;
        uv[k * 2] = j / sides;
        uv[k * 2 + 1] = r / rings;
      }
    }
    let r0 = 0;
    parts.forEach(({ to }, m) => {
      const r1 = m === parts.length - 1 ? rings : Math.round(to * rings);
      const start = idx.length;
      for (let r = r0; r < r1; r++) {
        for (let j = 0; j < sides; j++) {
          const k = r * (sides + 1) + j;
          idx.push(k, k + 1, k + sides + 1, k + 1, k + sides + 2, k + sides + 1);
        }
      }
      geo.addGroup(start, idx.length - start, m);
      r0 = r1;
    });
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setIndex(idx);
    this.mesh = new THREE.Mesh(
      geo,
      parts.map((x) => x.material),
    );
  }

  /**
   * Fit to the path a-b-c. `across` is roughly the limb's side-to-side axis. `turn` gives a second
   * such axis for the far end, so a trunk can twist from hips to shoulders.
   */
  fit(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, across: THREE.Vector3, turn: THREE.Vector3 = across): void {
    const l1 = a.distanceTo(b) || 1e-6;
    const l2 = b.distanceTo(c) || 1e-6;
    const total = l1 + l2;
    const rb = Math.min(this.bend, l1 * 0.6, l2 * 0.6);
    const { rings, sides, pos } = this;
    for (let r = 0; r <= rings; r++) {
      const t = r / rings;
      const d = t * total;
      const off = d - l1;
      if (Math.abs(off) < rb) {
        // Round the corner with a quadratic curve through the joint.
        const u = (off + rb) / (2 * rb);
        p.copy(b).lerp(a, rb / l1);
        q.copy(b).lerp(c, rb / l2);
        tan.copy(b).sub(p).multiplyScalar(1 - u).addScaledVector(front.copy(q).sub(b), u).normalize();
        p.multiplyScalar((1 - u) ** 2).addScaledVector(b, 2 * u * (1 - u)).addScaledVector(q, u * u);
      } else if (off < 0) {
        p.copy(a).lerp(b, d / l1);
        tan.copy(b).sub(a).normalize();
      } else {
        p.copy(b).lerp(c, off / l2);
        tan.copy(c).sub(b).normalize();
      }
      side.copy(across).lerp(turn, t);
      side.addScaledVector(tan, -side.dot(tan));
      if (side.lengthSq() < 1e-6) side.set(0, 0, 1).addScaledVector(tan, -tan.z);
      side.normalize();
      front.crossVectors(side, tan);
      let [w, h, back] = this.shape(t);
      // Close the ends so nothing shows hollow.
      const cap = Math.min(1, Math.min(t, 1 - t) * rings * 0.7 + 0.25);
      w *= cap;
      h *= cap;
      const fold = this.creases * Math.exp(-((off / 0.075) ** 2));
      for (let j = 0; j <= sides; j++) {
        const ang = (j / sides) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const k = 1 + fold * Math.sin(off * 150 + Math.sin(ang * 2) * 2.2) + this.creases * 0.35 * Math.sin(ang * 3 + d * 31) * Math.sin(ang * 5 - d * 17);
        const x = sa * w * k;
        const z = ca * h * k - back;
        const i = (r * (sides + 1) + j) * 3;
        pos[i] = p.x + side.x * x + front.x * z;
        pos[i + 1] = p.y + side.y * x + front.y * z;
        pos[i + 2] = p.z + side.z * x + front.z * z;
      }
      if (r === Math.round(rings / 2)) this.centre.copy(p);
    }
    const geo = this.mesh.geometry;
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
    this.smoothSeam();
  }

  /** The seam has two copies of each vertex; share their normals so it does not show. */
  private smoothSeam(): void {
    const n = this.mesh.geometry.attributes.normal;
    for (let r = 0; r <= this.rings; r++) {
      const a = r * (this.sides + 1);
      const b = a + this.sides;
      p.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
      n.setXYZ(a, p.x, p.y, p.z);
      n.setXYZ(b, p.x, p.y, p.z);
    }
  }
}
