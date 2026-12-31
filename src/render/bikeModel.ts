import * as THREE from 'three';
import { mulberry32 } from '../world/noise';
import { clothTexture } from './textures';
import { type BikeSim, FORK_AXIS, FRONT_AXLE, REAR_AXLE, SAG_FRONT, SAG_REAR, WHEEL_R } from '../physics/bike';

const Y = new THREE.Vector3(0, 1, 0);
const tmpDir = new THREE.Vector3();

/** A cylinder that can be re-aimed between two points every frame. */
class Tube {
  readonly mesh: THREE.Mesh;
  constructor(radius: number | THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, flatten = 1) {
    this.mesh = new THREE.Mesh(typeof radius === 'number' ? new THREE.CylinderGeometry(radius, radius, 1, 14) : radius, material);
    this.mesh.scale.x = flatten;
    this.mesh.castShadow = true;
    parent.add(this.mesh);
  }
  set(a: THREE.Vector3, b: THREE.Vector3): this {
    tmpDir.subVectors(b, a);
    const len = tmpDir.length() || 1e-6;
    this.mesh.position.addVectors(a, b).multiplyScalar(0.5);
    this.mesh.scale.y = len;
    this.mesh.quaternion.setFromUnitVectors(Y, tmpDir.divideScalar(len));
    return this;
  }
}

/** Unit-length body part along +Y from rings of [position 0..1, half-width x, half-depth z, z offset]. */
function loft(rings: [number, number, number, number?][], segments = 20): THREE.BufferGeometry {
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
    for (let j = 0; j <= segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      pos.push(Math.sin(a) * at(t, 1), t - 0.5, Math.cos(a) * at(t, 2) + at(t, 3));
      uv.push(j / segments, t);
      if (r < steps && j < segments) {
        const k = r * (segments + 1) + j;
        idx.push(k, k + 1, k + segments + 1, k + 1, k + segments + 2, k + segments + 1);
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

/** Cloth with creases and weave; `art` paints the print first. The back is at the centre of the image. */
function fabric(art: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.MeshStandardMaterial {
  const crease = clothTexture(
    (ctx, w, h) => {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, w, h);
      const rnd = mulberry32(9);
      for (let i = 0; i < 90; i++) {
        const y = rnd() * h;
        const x = rnd() * w;
        ctx.strokeStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.16)' : 'rgba(0,0,0,0.18)';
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
  return new THREE.MeshStandardMaterial({ map: clothTexture(art, 512, 256), bumpMap: crease, bumpScale: 2.2, roughness: 0.86 });
}

function v(x: number, y: number, z: number): THREE.Vector3 {
  return new THREE.Vector3(x, y, z);
}

function treadTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 32;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#171717';
  ctx.fillRect(0, 0, 64, 32);
  ctx.fillStyle = '#3a3a3a';
  for (let i = 0; i < 4; i++) {
    ctx.fillRect(i * 16 + 2, 3, 9, 7);
    ctx.fillRect(i * 16 + 9, 13, 9, 7);
    ctx.fillRect(i * 16 + 2, 23, 9, 7);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(14, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildWheel(mats: Materials): THREE.Group {
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    g.add(m);
    return m;
  };
  // Torus geometry spins about Z by default; turn it so the axle is the X axis.
  const tyre = new THREE.TorusGeometry(WHEEL_R - 0.031, 0.031, 10, 40);
  tyre.rotateY(Math.PI / 2);
  add(tyre, mats.tyre);
  const rim = new THREE.TorusGeometry(WHEEL_R - 0.066, 0.013, 6, 40);
  rim.rotateY(Math.PI / 2);
  add(rim, mats.rim);
  const hub = new THREE.CylinderGeometry(0.024, 0.024, 0.12, 10);
  hub.rotateZ(Math.PI / 2);
  add(hub, mats.metal);
  const rotor = new THREE.CylinderGeometry(0.1, 0.1, 0.003, 20);
  rotor.rotateZ(Math.PI / 2);
  rotor.translate(0.05, 0, 0);
  add(rotor, mats.metal);
  const spokeGeo = new THREE.CylinderGeometry(0.0022, 0.0022, WHEEL_R - 0.09, 4);
  spokeGeo.translate(0, (WHEEL_R - 0.09) / 2 + 0.012, 0);
  for (let i = 0; i < 20; i++) {
    const s = new THREE.Mesh(spokeGeo, mats.metal);
    s.rotation.x = (i / 20) * Math.PI * 2;
    s.rotation.z = (i % 2 ? 1 : -1) * 0.07;
    g.add(s);
  }
  return g;
}

interface Materials {
  frame: THREE.Material;
  dark: THREE.Material;
  metal: THREE.Material;
  gold: THREE.Material;
  tyre: THREE.Material;
  rim: THREE.Material;
  jersey: THREE.Material;
  pants: THREE.Material;
  helmet: THREE.Material;
  sleeve: THREE.Material;
  black: THREE.Material;
  visor: THREE.Material;
}

/** Two-bone IK: returns the joint position for a limb from `a` to `b`, bending towards `pole`. */
function solveJoint(a: THREE.Vector3, b: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3, out: THREE.Vector3): void {
  const dir = out.subVectors(b, a);
  let d = dir.length();
  dir.divideScalar(d || 1);
  d = Math.min(d, (l1 + l2) * 0.999);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const perp = tmpDir.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
  out.multiplyScalar(along).add(a).addScaledVector(perp, h);
}

const CROWN = v(0, FRONT_AXLE.y - FORK_AXIS.y * SAG_FRONT + FORK_AXIS.y * 0.6, FRONT_AXLE.z - FORK_AXIS.z * SAG_FRONT + FORK_AXIS.z * 0.6);
const PIVOT = v(0, 0.11, -0.03);
const ROCKER = v(0, 0.31, -0.09);
const CRANK = 0.165;

export class BikeModel {
  /** Bike, in the bike frame (origin at the bottom bracket). */
  readonly bike = new THREE.Group();
  /** Rider; follows the bike until a crash, then the ragdoll. */
  readonly rider = new THREE.Group();
  private mats: Materials;
  private rearWheel: THREE.Group;
  private frontWheel: THREE.Group;
  private steer = new THREE.Group();
  private lowers = new THREE.Group();
  private cranks = new THREE.Group();
  private pedals: THREE.Mesh[] = [];
  private stays: Tube[] = [];
  private shock: Tube;
  private crankAngle = Math.PI / 2;
  private lastCrank = 0;
  private wasCrashed = false;
  private ragdollBase = new THREE.Quaternion();
  // Rider parts.
  private torso: Tube;
  private limbs: Tube[] = [];
  private joints: THREE.Mesh[] = [];
  private head = new THREE.Group();
  private shoes: THREE.Mesh[] = [];
  private hipLocal = new THREE.Vector3();
  private p = Array.from({ length: 16 }, () => new THREE.Vector3());

  constructor(frameColor = 0x2f4a3c) {
    const std = (color: number, roughness: number, metalness = 0): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ color, roughness, metalness });
    const tread = treadTexture();
    this.mats = {
      frame: std(frameColor, 0.35, 0.3),
      dark: std(0x1b1b1d, 0.5, 0.4),
      metal: std(0xb9bcc2, 0.3, 0.9),
      gold: std(0xc9a13a, 0.3, 0.9),
      tyre: new THREE.MeshStandardMaterial({ map: tread, roughness: 0.95 }),
      rim: std(0x222224, 0.4, 0.6),
      jersey: fabric((ctx, w, h) => {
        ctx.fillStyle = '#8f2f22';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#1d2126';
        ctx.fillRect(0, h * 0.62, w, h * 0.38);
        ctx.fillStyle = '#ded8ca';
        ctx.fillRect(0, h * 0.56, w, h * 0.06);
        ctx.font = `700 ${h * 0.34}px Helvetica, Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('27', w / 2, h * 0.34);
      }),
      pants: fabric((ctx, w, h) => {
        ctx.fillStyle = '#2b2e33';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#8f2f22';
        ctx.fillRect(w * 0.22, 0, w * 0.035, h);
        ctx.fillRect(w * 0.745, 0, w * 0.035, h);
      }),
      sleeve: fabric((ctx, w, h) => {
        ctx.fillStyle = '#8f2f22';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#1d2126';
        ctx.fillRect(0, h * 0.8, w, h * 0.2);
      }),
      helmet: new THREE.MeshPhysicalMaterial({ color: 0xd9d6cd, roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.15 }),
      black: std(0x111111, 0.7),
      visor: std(0x10151c, 0.1, 0.8),
    };
    const m = this.mats;
    const bike = this.bike;
    const fixed = (a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material, parent: THREE.Object3D = bike, flatten = 1): void => {
      new Tube(r, mat, parent, flatten).set(a, b);
    };

    // --- Front triangle -----------------------------------------------------------------
    const headTop = v(0, CROWN.y + FORK_AXIS.y * 0.15, CROWN.z + FORK_AXIS.z * 0.15);
    const headBot = v(0, CROWN.y + FORK_AXIS.y * 0.025, CROWN.z + FORK_AXIS.z * 0.025);
    const seatTop = v(0, 0.43, -0.17);
    const bb = v(0, 0, 0);
    fixed(headBot, headTop, 0.032, m.frame);
    const plateTex = clothTexture((ctx, w, h) => {
      ctx.fillStyle = '#ece8de';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#17181a';
      ctx.font = `700 ${h * 0.7}px Helvetica, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('27', w / 2, h * 0.55);
    }, 128, 128);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.17, 0.004), new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.6 }));
    plate.position.set(0, 0.17, 0.085);
    this.steer.add(plate);
    fixed(bb, v(0, headBot.y - 0.03, headBot.z - 0.02), 0.036, m.frame);
    fixed(v(0, 0.36, -0.12), v(0, headTop.y - 0.03, headTop.z - 0.02), 0.027, m.frame);
    fixed(v(0, 0.02, -0.02), seatTop, 0.026, m.frame);
    fixed(v(0, 0.2, -0.085), v(0, 0.33, 0.2), 0.02, m.frame);
    fixed(seatTop, v(0, 0.5, -0.2), 0.014, m.dark);
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.035, 0.26), m.black);
    saddle.position.set(0, 0.515, -0.23);
    saddle.rotation.x = -0.12;
    saddle.castShadow = true;
    bike.add(saddle);
    const bbShell = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.09, 12), m.frame);
    bbShell.rotation.z = Math.PI / 2;
    bike.add(bbShell);

    // --- Rear end: swingarm and shock, re-aimed as the suspension moves ---------------------
    for (let i = 0; i < 4; i++) this.stays.push(new Tube(0.014, m.frame, bike));
    this.shock = new Tube(0.022, m.gold, bike);
    this.rearWheel = buildWheel(m);
    bike.add(this.rearWheel);

    // --- Fork, bars and front wheel -------------------------------------------------------
    const steerBase = new THREE.Group();
    steerBase.position.copy(CROWN);
    steerBase.rotation.x = -Math.atan2(-FORK_AXIS.z, FORK_AXIS.y);
    bike.add(steerBase);
    steerBase.add(this.steer);
    const st = this.steer;
    const crown = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.03, 0.06), m.dark);
    crown.castShadow = true;
    st.add(crown);
    const crown2 = crown.clone();
    crown2.position.y = 0.16;
    st.add(crown2);
    for (const side of [-1, 1]) fixed(v(0.08 * side, 0.17, 0), v(0.08 * side, -0.3, 0), 0.018, m.gold, st);
    fixed(v(0, 0.16, 0), v(0, 0.2, 0.045), 0.02, m.dark, st);
    fixed(v(-0.39, 0.215, 0.03), v(0.39, 0.215, 0.03), 0.014, m.dark, st);
    for (const side of [-1, 1]) fixed(v(0.3 * side, 0.215, 0.03), v(0.39 * side, 0.215, 0.03), 0.018, m.black, st);
    st.add(this.lowers);
    for (const side of [-1, 1]) fixed(v(0.08 * side, 0, 0), v(0.08 * side, 0.36, 0), 0.026, m.dark, this.lowers);
    fixed(v(-0.08, 0.34, 0.02), v(0.08, 0.34, 0.02), 0.016, m.dark, this.lowers);
    this.frontWheel = buildWheel(m);
    this.lowers.add(this.frontWheel);

    // --- Drivetrain ------------------------------------------------------------------------
    bike.add(this.cranks);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.006, 24), m.dark);
    ring.rotation.z = Math.PI / 2;
    ring.position.x = -0.05;
    this.cranks.add(ring);
    for (const side of [-1, 1]) {
      fixed(v(0.075 * side, 0, 0), v(0.075 * side, -CRANK * side, 0), 0.012, m.dark, this.cranks);
      const pedal = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.018, 0.095), m.black);
      pedal.position.set(0.135 * side, -CRANK * side, 0);
      pedal.castShadow = true;
      this.cranks.add(pedal);
      this.pedals.push(pedal);
    }

    // --- Rider ---------------------------------------------------------------------------
    const r = this.rider;
    this.torso = new Tube(
      loft([
        [0, 0.13, 0.115, -0.01],
        [0.12, 0.158, 0.125, -0.015],
        [0.38, 0.142, 0.105],
        [0.74, 0.19, 0.128, -0.02],
        [0.93, 0.175, 0.1, -0.01],
        [1, 0.075, 0.065, 0.01],
      ]),
      m.jersey,
      r,
    );
    const thigh = loft([[0, 0.093, 0.1], [0.25, 0.096, 0.1], [0.85, 0.066, 0.07], [1, 0.062, 0.07]], 14);
    const shin = loft([[0, 0.062, 0.07], [0.3, 0.064, 0.074, -0.012], [0.8, 0.046, 0.05], [1, 0.044, 0.05]], 14);
    const upper = loft([[0, 0.062, 0.062], [0.35, 0.06, 0.06], [1, 0.048, 0.048]], 12);
    const fore = loft([[0, 0.05, 0.05], [0.3, 0.049, 0.049], [1, 0.034, 0.034]], 12);
    // thighs, shins, upper arms, forearms (left, right)
    for (const [g, mat] of [
      [thigh, m.pants],
      [thigh, m.pants],
      [shin, m.pants],
      [shin, m.pants],
      [upper, m.sleeve],
      [upper, m.sleeve],
      [fore, m.sleeve],
      [fore, m.sleeve],
    ] as const) this.limbs.push(new Tube(g, mat, r));
    const jointR = [0.092, 0.092, 0.069, 0.069, 0.069, 0.069, 0.05, 0.05, 0.043, 0.043, 0.128];
    const jointM = [m.pants, m.pants, m.pants, m.pants, m.jersey, m.jersey, m.sleeve, m.sleeve, m.black, m.black, m.pants];
    for (let i = 0; i < jointR.length; i++) {
      const j = new THREE.Mesh(new THREE.SphereGeometry(jointR[i], 14, 10), jointM[i]);
      if (i === 8 || i === 9) j.scale.set(1.15, 0.85, 1.15);
      if (i === 10) j.scale.set(1.25, 1, 1);
      if (i === 4 || i === 5) j.material = new THREE.MeshStandardMaterial({ color: 0x1d2126, roughness: 0.86 });
      j.castShadow = true;
      r.add(j);
      this.joints.push(j);
    }
    const shoeGeo = loft([[0, 0.036, 0.034], [0.15, 0.045, 0.042, 0.004], [0.5, 0.043, 0.04], [0.8, 0.05, 0.03, -0.008], [1, 0.03, 0.016, -0.016]], 14);
    shoeGeo.scale(1, 0.28, 1);
    shoeGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 2; i++) {
      const shoe = new THREE.Mesh(shoeGeo, m.black);
      shoe.castShadow = true;
      r.add(shoe);
      this.shoes.push(shoe);
    }
    this.buildHelmet(m);
    r.add(this.head);
    // The simulation places parts every frame; small ones don't need their own shadows culled.
    this.bike.traverse((o) => (o.frustumCulled = false));
    r.traverse((o) => (o.frustumCulled = false));
  }

  /** Full-face helmet: shell, chin bar, visor peak, goggles and strap. */
  private buildHelmet(m: Materials): void {
    const add = (g: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh => {
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = true;
      this.head.add(mesh);
      return mesh;
    };
    const shell = new THREE.SphereGeometry(0.138, 28, 20);
    const p = shell.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i);
      let y = p.getY(i);
      let z = p.getZ(i);
      x *= 0.9;
      z *= z < 0 ? 1.12 : 1.02;
      // Flatten the base, tuck in the neck, and crease a ridge down the crown.
      if (y < -0.06) y = -0.06 + (y + 0.06) * 0.6;
      if (y < 0) x *= 1 + y * 0.8;
      if (y > 0.06 && Math.abs(x) < 0.035) y += 0.006;
      p.setXYZ(i, x, y, z);
    }
    shell.computeVertexNormals();
    add(shell, m.helmet);
    const chin = new THREE.TorusGeometry(0.105, 0.03, 10, 24, Math.PI);
    chin.scale(1, 1.25, 1.15);
    chin.rotateX(Math.PI / 2);
    add(chin, m.helmet).position.set(0, -0.075, 0.03);
    const vent = new THREE.BoxGeometry(0.07, 0.022, 0.02);
    add(vent, m.black).position.set(0, -0.075, 0.19);
    const face = new THREE.SphereGeometry(0.118, 20, 14);
    face.scale(0.92, 0.72, 1);
    add(face, m.black).position.set(0, -0.02, 0.028);
    const lens = new THREE.SphereGeometry(0.12, 20, 10, Math.PI * 0.18, Math.PI * 0.64, Math.PI * 0.4, Math.PI * 0.2);
    add(lens, m.visor).position.set(0, 0.006, 0.036);
    const strap = new THREE.CylinderGeometry(0.131, 0.131, 0.034, 28, 1, true);
    strap.scale(0.92, 1, 1.12);
    add(strap, m.dark).position.set(0, 0.01, -0.003);
    const peak = new THREE.CylinderGeometry(0.15, 0.155, 0.008, 20, 1, false, -0.75, 1.5);
    peak.translate(0, 0, 0.02);
    const pk = add(peak, m.helmet);
    pk.position.set(0, 0.095, 0.055);
    pk.rotation.x = -0.2;
  }

  /** Pose everything from the simulation state. `q` is the (interpolated) bike orientation. */
  update(sim: BikeSim, origin: THREE.Vector3, q: THREE.Quaternion, dt: number): void {
    const bike = this.bike;
    bike.position.copy(origin);
    bike.quaternion.copy(q);

    // Suspension.
    const rearY = REAR_AXLE.y - SAG_REAR + sim.rear.x;
    const axle = this.p[0].set(0, rearY, REAR_AXLE.z);
    this.rearWheel.position.copy(axle);
    this.rearWheel.rotation.x = sim.rear.angle;
    for (let i = 0; i < 2; i++) {
      const side = i ? -0.075 : 0.075;
      this.stays[i].set(this.p[1].set(side * 0.6, PIVOT.y, PIVOT.z), this.p[2].set(side, rearY, REAR_AXLE.z));
      this.stays[i + 2].set(this.p[1].set(side, rearY, REAR_AXLE.z), this.p[2].set(side * 0.5, ROCKER.y - (sim.rear.x - SAG_REAR) * 0.3, ROCKER.z));
    }
    this.shock.set(this.p[1].set(0, 0.2, 0.13), this.p[2].set(0, ROCKER.y - (sim.rear.x - SAG_REAR) * 0.3, ROCKER.z + 0.02 + (sim.rear.x - SAG_REAR) * 0.25));
    this.steer.rotation.y = sim.steer;
    this.lowers.position.y = -(0.6 - sim.front.x);
    this.frontWheel.rotation.x = sim.front.angle;

    // Cranks: turn with the sim while pedalling, otherwise drift back to level.
    const dc = sim.crank - this.lastCrank;
    this.lastCrank = sim.crank;
    if (dc > 0) this.crankAngle += dc;
    else {
      const level = Math.round((this.crankAngle - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2;
      this.crankAngle += (level - this.crankAngle) * Math.min(1, dt * 6);
    }
    this.cranks.rotation.x = this.crankAngle;
    for (const pd of this.pedals) pd.rotation.x = -this.crankAngle;

    if (sim.crashed) {
      this.updateRagdoll(sim);
      return;
    }
    this.wasCrashed = false;
    this.rider.position.copy(origin);
    this.rider.quaternion.copy(q);
    this.poseRider(sim);
  }

  private poseRider(sim: BikeSim): void {
    const p = this.p;
    const crouch = THREE.MathUtils.clamp(-sim.s / 0.3, 0, 1);
    const lean = sim.leanAngle;
    const ca = Math.cos(this.crankAngle);
    const sa = Math.sin(this.crankAngle);
    // Feet on the pedals.
    const footL = p[0].set(0.135, -CRANK * ca + 0.05, -CRANK * sa + 0.02);
    const footR = p[1].set(-0.135, CRANK * ca + 0.05, CRANK * sa + 0.02);
    // Hips move with the rider's legs; the body stays more upright than the bike in corners.
    const hip = p[2].set(-lean * 0.07, 0.66 + sim.s, -0.13 + sim.shift * 1.1 - 0.16 * crouch);
    this.hipLocal.copy(hip);
    const grip = p[3].set(0, 0.215, 0.03).applyAxisAngle(Y, sim.steer);
    // Steering assembly local -> bike frame.
    const tilt = -Math.atan2(-FORK_AXIS.z, FORK_AXIS.y);
    const gripC = p[4].copy(grip).applyAxisAngle(p[5].set(1, 0, 0), tilt).add(CROWN);
    let beta = 0.7 + 0.42 * crouch - sim.shift * 0.9;
    const sh = p[6];
    for (let i = 0; i < 8; i++) {
      sh.set(hip.x - lean * 0.12, hip.y + 0.5 * Math.cos(beta), hip.z + 0.5 * Math.sin(beta));
      if (sh.distanceTo(gripC) < 0.55) break;
      beta += 0.09;
    }
    this.torso.set(p[13].copy(hip).setY(hip.y - 0.03), p[14].copy(sh).setY(sh.y + 0.03));
    this.joints[10].position.copy(hip);

    const pole = p[7];
    const knee = p[8];
    const a = p[9];
    const b = p[10];
    const feet = [footL, footR];
    for (let i = 0; i < 2; i++) {
      const side = i ? -1 : 1;
      a.set(hip.x + 0.09 * side, hip.y - 0.02, hip.z);
      b.copy(feet[i]).y += 0.06;
      solveJoint(a, b, 0.44, 0.45, pole.set(0.28 * side, 0.2, 1), knee);
      this.limbs[i].set(a, knee);
      this.limbs[2 + i].set(knee, b);
      this.joints[i].position.copy(a);
      this.joints[2 + i].position.copy(knee);
      this.shoes[i].position.set(feet[i].x, feet[i].y + 0.005, feet[i].z + 0.03);

      // Arms: elbows out and up, as in an attack position.
      a.set(sh.x + 0.19 * side, sh.y - 0.03, sh.z);
      b.set(0.35 * side, 0.215, 0.03).applyAxisAngle(Y, sim.steer).applyAxisAngle(p[5].set(1, 0, 0), tilt).add(CROWN);
      b.y += 0.03;
      solveJoint(a, b, 0.3, 0.29, pole.set(side, 0.35, -0.5), knee);
      this.limbs[4 + i].set(a, knee);
      this.limbs[6 + i].set(knee, b);
      this.joints[4 + i].position.copy(a);
      this.joints[6 + i].position.copy(knee);
      this.joints[8 + i].position.copy(b);
    }
    this.head.position.set(sh.x * 0.9, sh.y + 0.17, sh.z + 0.12);
    this.head.rotation.set(0.25 + 0.2 * crouch, sim.steer * 0.5, lean * 0.4);
  }

  private updateRagdoll(sim: BikeSim): void {
    const r = sim.ragdoll;
    if (!this.wasCrashed) {
      this.wasCrashed = true;
      this.ragdollBase.copy(this.rider.quaternion);
    }
    const spin = this.p[11].set(r.ax, 0, r.az).normalize();
    const rot = new THREE.Quaternion().setFromAxisAngle(spin, r.angle);
    this.rider.quaternion.copy(rot).multiply(this.ragdollBase);
    // Keep the hips on the ragdoll's centre.
    const off = this.p[12].copy(this.hipLocal).applyQuaternion(this.rider.quaternion);
    this.rider.position.set(r.x - off.x, r.y - off.y, r.z - off.z);
  }

  /** World-space position of the rider's head, for the first-person camera. */
  headWorld(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.head.position).applyQuaternion(this.rider.quaternion).add(this.rider.position);
  }

  setFirstPerson(on: boolean): void {
    this.head.visible = !on;
  }
}
