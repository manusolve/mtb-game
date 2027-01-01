import * as THREE from 'three';
import type { Build } from '../bike/catalog';
import type { BikeSim } from '../physics/bike';
import { J, JOINTS, riderPose } from '../physics/pose';
import { mulberry32 } from '../world/noise';
import { V, box, merge, span, sweep } from './shapes';
import { clothTexture } from './textures';

/** Unit-length (Y, centred) body part from sections of [position 0..1, half-width, half-depth, forward offset]. */
function loft(rings: [number, number, number, number?][], sides = 20): THREE.BufferGeometry {
  const steps = 18;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const at = (t: number, k: 1 | 2 | 3): number => {
    let i = 0;
    while (i < rings.length - 2 && t > rings[i + 1][0]) i++;
    const u = (t - rings[i][0]) / (rings[i + 1][0] - rings[i][0]);
    const e = u * u * (3 - 2 * u);
    return (rings[i][k] ?? 0) * (1 - e) + (rings[i + 1][k] ?? 0) * e;
  };
  for (let r = 0; r <= steps; r++) {
    const t = r / steps;
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      pos.push(Math.sin(a) * at(t, 1), t - 0.5, Math.cos(a) * at(t, 2) + at(t, 3));
      uv.push(j / sides, t);
      if (r < steps && j < sides) {
        const k = r * (sides + 1) + j;
        idx.push(k, k + 1, k + sides + 1, k + 1, k + sides + 2, k + sides + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function creases(): THREE.Texture {
  return clothTexture(
    (ctx, w, h) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, w, h);
      const rnd = mulberry32(9);
      for (let i = 0; i < 120; i++) {
        const y = rnd() * h;
        const x = rnd() * w;
        ctx.strokeStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.17)';
        ctx.lineWidth = 3 + rnd() * 12;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + 50, y + (rnd() - 0.5) * 60, x + 90 + rnd() * 80, y + (rnd() - 0.5) * 90);
        ctx.stroke();
      }
    },
    256,
    256,
  );
}

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

/** The rider: one mesh per body segment, driven by joint positions in riding and in crashes. */
export class RiderModel {
  readonly group = new THREE.Group();
  private joints = Array.from({ length: JOINTS }, () => new THREE.Vector3());
  private torso = new THREE.Group();
  private head = new THREE.Group();
  private limbs: { mesh: THREE.Group; a: number; b: number }[] = [];
  private balls: { mesh: THREE.Mesh; j: number }[] = [];
  private shoes: THREE.Group[] = [];
  private mats: Record<'jersey' | 'sleeve' | 'pants' | 'helmet' | 'peak' | 'lens' | 'gloves' | 'shoes' | 'dark' | 'shoulder' | 'pad' | 'hips' | 'cam' | 'skin', THREE.MeshPhysicalMaterial>;
  private extras: Partial<Record<string, THREE.Object3D[]>> = {};
  private m4 = new THREE.Matrix4();
  private x = V(0, 0, 0);
  private y = V(0, 0, 0);
  private z = V(0, 0, 0);
  private q = new THREE.Quaternion();

  constructor(build: Build) {
    const cloth = { roughness: 0.88, bumpMap: creases(), bumpScale: 2 };
    const M = (o: THREE.MeshPhysicalMaterialParameters): THREE.MeshPhysicalMaterial => new THREE.MeshPhysicalMaterial(o);
    this.mats = {
      jersey: M(cloth), sleeve: M(cloth), pants: M(cloth), shoulder: M(cloth), hips: M(cloth),
      helmet: M({ roughness: 0.34, clearcoat: 0.8, clearcoatRoughness: 0.12 }), peak: M({ roughness: 0.34, clearcoat: 0.8 }),
      lens: M({ roughness: 0.06, metalness: 0.7 }), gloves: M({ roughness: 0.85 }), shoes: M({ roughness: 0.75 }), dark: M({ color: 0x121315, roughness: 0.8 }), pad: M({ roughness: 0.5 }), cam: M({ roughness: 0.4 }), skin: M({ color: 0xb9805f, roughness: 0.65 }),
    };
    this.buildBody();
    this.buildHead();
    this.setBuild(build);
    this.group.traverse((o) => {
      o.frustumCulled = false;
      if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
    });
  }

  private art(mat: THREE.MeshPhysicalMaterial, draw: Draw): void {
    mat.map?.dispose();
    mat.map = clothTexture(draw, 512, 256);
    mat.needsUpdate = true;
  }

  setBuild(build: Build): void {
    const p = build.paint;
    this.art(this.mats.jersey, (ctx, w, h) => {
      ctx.fillStyle = p.jersey;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = p.jerseyTrim;
      ctx.fillRect(0, h * 0.64, w, h * 0.36);
      ctx.fillStyle = p.jerseyBand;
      ctx.fillRect(0, h * 0.59, w, h * 0.05);
      ctx.font = `800 ${h * 0.34}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(build.number, w / 2, h * 0.36);
    });
    this.art(this.mats.sleeve, (ctx, w, h) => {
      ctx.fillStyle = p.jersey;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = p.jerseyTrim;
      ctx.fillRect(0, h * 0.1, w, h * 0.1);
    });
    this.art(this.mats.pants, (ctx, w, h) => {
      ctx.fillStyle = p.pants;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = p.pantsTrim;
      ctx.fillRect(w * 0.225, 0, w * 0.035, h);
      ctx.fillRect(w * 0.74, 0, w * 0.035, h);
    });
    this.art(this.mats.helmet, (ctx, w, h) => {
      ctx.fillStyle = p.helmet;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = p.helmetTrim;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.52);
      ctx.bezierCurveTo(w * 0.2, h * 0.7, w * 0.3, h * 0.7, w * 0.5, h * 0.5);
      ctx.bezierCurveTo(w * 0.65, h * 0.36, w * 0.85, h * 0.36, w, h * 0.52);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.fill();
      ctx.fillStyle = '#0c0d0e';
      for (const u of [0.13, 0.37, 0.62, 0.75, 0.88]) {
        ctx.beginPath();
        ctx.ellipse(w * u, h * 0.27, w * 0.016, h * 0.075, u < 0.5 ? 0.25 : -0.1, 0, 7);
        ctx.fill();
      }
    });
    this.mats.shoulder.color.set(p.jersey);
    this.mats.hips.color.set(p.pants);
    this.mats.peak.color.set(p.peak);
    this.mats.lens.color.set(p.lens);
    this.mats.gloves.color.set(p.gloves);
    this.mats.shoes.color.set(p.shoes);
    this.mats.pad.color.set(p.brace);
    this.mats.cam.color.set(p.light);
    for (const [id, list] of Object.entries(this.extras)) for (const o of list!) o.visible = (build.accessories as string[]).includes(id);
  }

  private mesh(g: THREE.BufferGeometry, m: THREE.Material, parent: THREE.Object3D): THREE.Mesh {
    const o = new THREE.Mesh(g, m);
    parent.add(o);
    return o;
  }

  private buildBody(): void {
    const m = this.mats;
    this.group.add(this.torso);
    // Local frame: +Y spine, +Z chest, +X rider's left; origin mid-spine.
    // Waist, ribs, a broad upper back and sloping shoulders.
    const t = loft([[0, 0.14, 0.112, -0.008], [0.14, 0.145, 0.11, -0.006], [0.32, 0.138, 0.102], [0.56, 0.17, 0.122, -0.008], [0.74, 0.2, 0.132, -0.02], [0.87, 0.205, 0.116, -0.018], [0.95, 0.15, 0.09, -0.008], [1, 0.07, 0.062, 0.012]], 28);
    t.scale(1, 0.6, 1);
    this.mesh(t, m.jersey, this.torso);
    const neck = this.mesh(sweep([V(0, 0.26, -0.004), V(0, 0.38, 0.032)], [[0, 0.064, 0.062], [1, 0.05, 0.052]], 14, 4), m.dark, this.torso);
    neck.name = 'neck';
    const hips = new THREE.SphereGeometry(0.128, 22, 16);
    hips.scale(1.18, 0.9, 0.92);
    hips.translate(0, -0.27, -0.008);
    this.mesh(hips, m.hips, this.torso);
    const belt = new THREE.CylinderGeometry(0.143, 0.146, 0.035, 28, 1, true);
    belt.scale(1, 1, 0.78);
    belt.translate(0, -0.235, -0.007);
    this.mesh(belt, m.dark, this.torso);
    const brace = merge([
      sweep([V(-0.13, 0.28, 0.0), V(-0.11, 0.295, 0.09), V(0, 0.272, 0.125), V(0.11, 0.295, 0.09), V(0.13, 0.28, 0), V(0.1, 0.3, -0.09), V(0, 0.29, -0.125), V(-0.1, 0.3, -0.09), V(-0.13, 0.28, 0)], [[0, 0.02, 0.026], [1, 0.02, 0.026]], 10, 44),
      box(0.07, 0.13, 0.014, 0, 0.2, -0.145, 0.12),
    ]);
    this.extras.neck = [this.mesh(brace, m.pad, this.torso)];

    const seg = (a: number, b: number, g: THREE.BufferGeometry, mat: THREE.Material): THREE.Group => {
      const o = new THREE.Group();
      this.mesh(g, mat, o);
      this.group.add(o);
      this.limbs.push({ mesh: o, a, b });
      return o;
    };
    // Baggy shorts to just past the knee, then bare calf and a tall sock: the break keeps the leg
    // from reading as one long tube. Local +Z of a hanging limb points backwards.
    const thigh = loft([[0, 0.1, 0.106], [0.3, 0.095, 0.1], [0.75, 0.076, 0.08], [1, 0.073, 0.076]], 20);
    const calf = loft([[0, 0.055, 0.058], [0.24, 0.062, 0.072, 0.012], [0.55, 0.051, 0.056, 0.006], [1, 0.036, 0.04]], 18);
    const sock = loft([[0, 0.058, 0.066, 0.01], [0.4, 0.049, 0.053, 0.004], [1, 0.039, 0.043]], 18);
    sock.scale(1.035, 0.62, 1.035);
    sock.translate(0, 0.19, 0);
    const upper = loft([[0, 0.068, 0.068], [0.35, 0.062, 0.064], [1, 0.047, 0.048]], 16);
    const fore = loft([[0, 0.05, 0.051], [0.3, 0.049, 0.049], [0.82, 0.032, 0.034], [1, 0.029, 0.031]], 16);
    this.extras.knees = [];
    for (const [th, kn, fo, sh, el, ha] of [
      [J.thL, J.knL, J.foL, J.shL, J.elL, J.haL],
      [J.thR, J.knR, J.foR, J.shR, J.elR, J.haR],
    ]) {
      seg(th, kn, thigh, m.pants);
      const s = seg(kn, fo, calf, m.skin);
      this.mesh(sock, m.dark, s);
      const cap = loft([[0, 0.062, 0.062, -0.012], [0.25, 0.066, 0.068, -0.016], [0.75, 0.054, 0.058, -0.008], [1, 0.046, 0.05]], 16);
      cap.scale(1.04, 0.36, 1.04);
      cap.translate(0, -0.3, 0);
      this.extras.knees.push(this.mesh(cap, m.pad, s));
      seg(sh, el, upper, m.sleeve);
      seg(el, ha, fore, m.sleeve);
    }
    const ball = (j: number, r: number, mat: THREE.Material): void => {
      const b = this.mesh(new THREE.SphereGeometry(r, 16, 12), mat, this.group);
      this.balls.push({ mesh: b, j });
    };
    for (const [j, r, mat] of [
      [J.thL, 0.098, m.hips], [J.thR, 0.098, m.hips], [J.knL, 0.07, m.hips], [J.knR, 0.07, m.hips],
      [J.shL, 0.078, m.shoulder], [J.shR, 0.078, m.shoulder], [J.elL, 0.05, m.shoulder], [J.elR, 0.05, m.shoulder],
    ] as const) ball(j, r, mat);

    // Hands wrapped round the bar: palm, four curled fingers and a thumb.
    for (const j of [J.haL, J.haR]) {
      const parts: THREE.BufferGeometry[] = [];
      const palm = new THREE.SphereGeometry(0.04, 14, 10);
      palm.scale(1.08, 0.5, 1);
      palm.translate(0, 0.014, -0.012);
      parts.push(palm);
      for (let i = 0; i < 4; i++) {
        const x = -0.031 + i * 0.0205;
        parts.push(sweep([V(x, 0.016, 0.01), V(x, 0.014, 0.032), V(x, -0.008, 0.034), V(x, -0.018, 0.014)], [[0, 0.0105, 0.0105], [0.5, 0.0098, 0.0098], [1, 0.0085, 0.0085]], 8, 10));
      }
      const g = this.mesh(merge(parts), m.gloves, this.group);
      this.balls.push({ mesh: g, j });
    }

    const upperShoe = sweep([V(0, 0.028, -0.095), V(0, 0.034, -0.04), V(0, 0.03, 0.05), V(0, 0.016, 0.15)], [[0, 0.028, 0.03], [0.15, 0.037, 0.04], [0.5, 0.043, 0.034], [0.85, 0.043, 0.023], [1, 0.024, 0.012]], 16, 20);
    const ankle = sweep([V(0, 0.03, -0.05), V(0, 0.1, -0.055)], [[0, 0.04, 0.05], [1, 0.037, 0.042]], 14, 5);
    const sole = sweep([V(0, -0.004, -0.102), V(0, -0.008, 0), V(0, -0.003, 0.156)], [[0, 0.029, 0.007], [0.2, 0.039, 0.009], [0.7, 0.047, 0.009], [1, 0.022, 0.006]], 14, 16);
    for (let i = 0; i < 2; i++) {
      const s = new THREE.Group();
      this.mesh(merge([upperShoe, ankle]), m.shoes, s);
      this.mesh(sole.clone(), m.dark, s);
      this.group.add(s);
      this.shoes.push(s);
    }
  }

  private buildHead(): void {
    const m = this.mats;
    const h = this.head;
    h.scale.setScalar(0.94);
    this.group.add(h);
    // Origin at the centre of the skull; +Z is where the rider looks.
    const shell = new THREE.SphereGeometry(0.14, 40, 28);
    const p = shell.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i) * 0.9;
      let y = p.getY(i);
      let z = p.getZ(i);
      z *= z < 0 ? 1.12 : 1.03;
      if (y < -0.05) y = -0.05 + (y + 0.05) * 0.62;
      if (y < 0) x *= 1 + y * 0.9;
      if (y > 0.05 && Math.abs(x) < 0.03) y += 0.005;
      // Open the face for the goggles.
      if (z > 0.055 && y < 0.045 && y > -0.12) z = 0.055 + (z - 0.055) * 0.35;
      p.setXYZ(i, x, y, z);
    }
    shell.computeVertexNormals();
    this.mesh(shell, m.helmet, h);
    // Chin bar: a deep curved guard reaching forward from the jaw.
    const bar = sweep([V(-0.112, -0.05, 0.03), V(-0.106, -0.072, 0.105), V(-0.06, -0.082, 0.168), V(0, -0.084, 0.188), V(0.06, -0.082, 0.168), V(0.106, -0.072, 0.105), V(0.112, -0.05, 0.03)], [[0, 0.02, 0.052], [0.25, 0.017, 0.036], [0.5, 0.018, 0.034], [0.75, 0.017, 0.036], [1, 0.02, 0.052]], 14, 34);
    this.mesh(bar, m.peak, h);
    this.mesh(merge([box(0.05, 0.02, 0.012, 0, -0.084, 0.204), box(0.016, 0.018, 0.012, 0.05, -0.083, 0.19), box(0.016, 0.018, 0.012, -0.05, -0.083, 0.19)]), m.dark, h);
    const face = new THREE.SphereGeometry(0.108, 20, 14);
    face.scale(0.92, 0.85, 1);
    face.translate(0, -0.03, 0.024);
    this.mesh(face, m.dark, h);
    // Goggles: frame, lens and strap.
    const band = (r: number, y0: number, y1: number, arc: number): THREE.BufferGeometry => {
      const g = new THREE.CylinderGeometry(r, r, y1 - y0, 30, 1, true, -arc, arc * 2);
      g.scale(0.94, 1, 1.02);
      g.translate(0, (y0 + y1) / 2, 0.026);
      return g;
    };
    this.mesh(band(0.1145, -0.034, 0.034, 0.98), m.dark, h);
    this.mesh(band(0.1165, -0.026, 0.027, 0.88), m.lens, h);
    // Peak.
    const peak = sweep([V(0, 0.085, 0.07), V(0, 0.108, 0.14), V(0, 0.104, 0.225)], [[0, 0.108, 0.006], [0.5, 0.1, 0.005], [0.92, 0.078, 0.004], [1, 0.06, 0.002]], 16, 14);
    this.mesh(peak, m.peak, h);
    this.mesh(merge([-1, 1].map((s) => box(0.012, 0.012, 0.012, 0.112 * s, 0.062, 0.062))), m.dark, h);
    const cam = this.mesh(merge([box(0.058, 0.04, 0.03, 0, 0.168, 0.03), box(0.02, 0.02, 0.02, 0, 0.145, 0.02)]), m.cam, h);
    const glass = new THREE.CylinderGeometry(0.012, 0.012, 0.006, 14);
    glass.rotateX(Math.PI / 2);
    glass.translate(0.014, 0.17, 0.047);
    this.extras.camera = [cam, this.mesh(glass, m.lens, h)];
  }

  /** Riding pose: the group carries the bike's transform. */
  ride(sim: BikeSim, crank: number, origin: THREE.Vector3, q: THREE.Quaternion): void {
    this.group.position.copy(origin);
    this.group.quaternion.copy(q);
    riderPose(sim, crank, this.joints);
    const crouch = Math.min(1, Math.max(0, -sim.s / 0.3));
    this.apply();
    // Eyes stay up the trail and level whatever the body is doing.
    this.head.rotation.set(0.06 + 0.1 * crouch, sim.barAngle * 0.45, sim.leanAngle * 0.4);
    const bar = this.y.set(0, 0, 0);
    for (const [i, j] of [
      [0, J.haL],
      [1, J.haR],
    ]) {
      const h = this.balls[8 + i].mesh;
      bar.copy(this.joints[j]);
      h.rotation.set(-0.35, sim.barAngle + (i ? -0.26 : 0.26), 0);
    }
    for (let i = 0; i < 2; i++) {
      const f = this.joints[J.foL + i];
      this.shoes[i].position.set(f.x, f.y - 0.092, f.z - 0.005);
      this.shoes[i].rotation.set(-0.06, i ? -0.1 : 0.1, 0);
    }
  }

  /** Crash pose: joints are already in world space. */
  crash(pos: THREE.Vector3[]): void {
    this.group.position.set(0, 0, 0);
    this.group.quaternion.identity();
    pos.forEach((p, i) => this.joints[i].copy(p));
    this.apply();
    const J0 = this.joints;
    this.y.subVectors(J0[J.head], J0[J.chest]).normalize();
    this.x.subVectors(J0[J.shL], J0[J.shR]);
    this.basis(this.head, 0.55);
    for (let i = 0; i < 2; i++) {
      const s = this.shoes[i];
      const foot = J0[J.foL + i];
      const knee = J0[J.knL + i];
      // Foot at right angles to the shin, toes the way the knee bends.
      this.y.subVectors(knee, foot).normalize();
      this.x.subVectors(J0[J.shL], J0[J.shR]);
      this.basis(s, 0);
      s.position.copy(foot).addScaledVector(this.y, -0.07);
      const h = this.balls[8 + i].mesh;
      this.y.subVectors(J0[J.elL + i], J0[J.haL + i]).normalize();
      this.x.subVectors(J0[J.shL], J0[J.shR]);
      this.basis(h, -1.3);
    }
  }

  /** Orient `o` so its +Y is this.y and +X is as near this.x as possible, then pitch it. */
  private basis(o: THREE.Object3D, pitch: number): void {
    this.x.addScaledVector(this.y, -this.x.dot(this.y));
    if (this.x.lengthSq() < 1e-8) this.x.set(1, 0, 0).addScaledVector(this.y, -this.y.x);
    this.x.normalize();
    this.z.crossVectors(this.x, this.y);
    o.quaternion.setFromRotationMatrix(this.m4.makeBasis(this.x, this.y, this.z));
    if (pitch) o.quaternion.multiply(this.q.setFromAxisAngle(this.z.set(1, 0, 0), pitch));
  }

  private apply(): void {
    const J0 = this.joints;
    this.y.subVectors(J0[J.chest], J0[J.hip]).normalize();
    this.x.subVectors(J0[J.shL], J0[J.shR]);
    this.basis(this.torso, 0);
    this.torso.position.addVectors(J0[J.hip], J0[J.chest]).multiplyScalar(0.5);
    for (const l of this.limbs) span(l.mesh, J0[l.a], J0[l.b]);
    for (const b of this.balls) b.mesh.position.copy(J0[b.j]);
    this.head.position.copy(J0[J.head]);
  }

  headWorld(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.head.position).applyQuaternion(this.group.quaternion).add(this.group.position);
  }

  setFirstPerson(on: boolean): void {
    this.head.visible = !on;
  }
}
