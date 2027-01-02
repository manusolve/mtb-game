import * as THREE from 'three';
import type { Build } from '../bike/catalog';
import type { BikeSim } from '../physics/bike';
import { J, JOINTS, riderPose } from '../physics/pose';
import { Flesh, profile } from './flesh';
import { V, box, merge, rod, sweep } from './shapes';
import { grain, orangePeel, pores, weave } from './surface';
import { clothTexture } from './textures';

type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

type Mat = 'jersey' | 'sleeve' | 'pants' | 'helmet' | 'peak' | 'lens' | 'gloves' | 'shoes' | 'dark' | 'pad' | 'cam' | 'skin' | 'sock' | 'rubber' | 'armour';

/** The rider: continuous limbs and trunk fitted to joint positions, in riding and in crashes. */
export class RiderModel {
  readonly group = new THREE.Group();
  private joints = Array.from({ length: JOINTS }, () => new THREE.Vector3());
  private trunk!: Flesh;
  private neck!: Flesh;
  private arms: Flesh[] = [];
  private legs: Flesh[] = [];
  private hands: THREE.Group[] = [];
  private shoes: THREE.Group[] = [];
  private kneePads: THREE.Group[] = [];
  private brace = new THREE.Group();
  private head = new THREE.Group();
  private mats: Record<Mat, THREE.MeshPhysicalMaterial>;
  private extras: Partial<Record<string, THREE.Object3D[]>> = {};
  private m4 = new THREE.Matrix4();
  private x = V(0, 0, 0);
  private y = V(0, 0, 0);
  private z = V(0, 0, 0);
  private q = new THREE.Quaternion();
  private p0 = V(0, 0, 0);
  private p1 = V(0, 0, 0);
  private p2 = V(0, 0, 0);
  private across = V(0, 0, 0);
  private hipAcross = V(0, 0, 0);

  constructor(build: Build) {
    const cloth = { roughness: 0.82, normalMap: weave(5, 9), normalScale: new THREE.Vector2(0.55, 0.55), sheen: 0.5, sheenRoughness: 0.5, sheenColor: new THREE.Color(0x3a3a3a), side: THREE.DoubleSide };
    const M = (o: THREE.MeshPhysicalMaterialParameters): THREE.MeshPhysicalMaterial => new THREE.MeshPhysicalMaterial(o);
    const leather = grain(3, 3);
    this.mats = {
      jersey: M(cloth),
      sleeve: M({ ...cloth, normalMap: weave(3, 7) }),
      pants: M({ ...cloth, roughness: 0.9, normalMap: weave(3, 6), sheen: 0.3 }),
      helmet: M({ roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08, clearcoatNormalMap: orangePeel(4, 3) }),
      peak: M({ roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 }),
      lens: M({ roughness: 0.04, metalness: 0.9, iridescence: 0.8, iridescenceIOR: 1.6, clearcoat: 1 }),
      gloves: M({ roughness: 0.72, normalMap: leather, sheen: 0.2, sheenColor: new THREE.Color(0x222222) }),
      shoes: M({ roughness: 0.6, normalMap: leather }),
      dark: M({ color: 0x17181b, roughness: 0.72, normalMap: grain(6, 6), side: THREE.DoubleSide }),
      pad: M({ roughness: 0.48, normalMap: leather, clearcoat: 0.3, side: THREE.DoubleSide }),
      cam: M({ roughness: 0.35, clearcoat: 0.6 }),
      skin: M({ color: 0xb87a5a, roughness: 0.55, normalMap: pores(2, 5), sheen: 0.25, sheenColor: new THREE.Color(0x7a2f1c), side: THREE.DoubleSide }),
      sock: M({ color: 0x1b1c20, roughness: 0.9, normalMap: weave(3, 9), sheen: 0.4, sheenColor: new THREE.Color(0x303030), side: THREE.DoubleSide }),
      rubber: M({ color: 0x0c0c0d, roughness: 0.92, normalMap: grain(5, 5) }),
      armour: M({ color: 0x24262a, roughness: 0.38, clearcoat: 0.5 }),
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
      // Panel seams and a sponsor's name across the shoulders.
      ctx.font = `italic 800 ${h * 0.075}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
      ctx.fillText('MACH SLAPPER', w / 2, h * 0.14);
      ctx.fillText('MACH SLAPPER', 0, h * 0.34);
      ctx.fillText('MACH SLAPPER', w, h * 0.34);
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.lineWidth = 2;
      for (const u of [0.25, 0.75]) {
        ctx.beginPath();
        ctx.moveTo(w * u, 0);
        ctx.lineTo(w * u, h);
        ctx.stroke();
      }
    });
    this.art(this.mats.sleeve, (ctx, w, h) => {
      ctx.fillStyle = p.jersey;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = p.jerseyTrim;
      // The texture runs shoulder (bottom) to wrist (top): band on the upper arm, cuff at the wrist.
      ctx.fillRect(0, h * 0.72, w, h * 0.1);
      ctx.fillStyle = p.jerseyBand;
      ctx.fillRect(0, h * 0.7, w, h * 0.02);
      ctx.fillRect(0, 0, w, h * 0.05);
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

  private flesh(f: Flesh): Flesh {
    this.group.add(f.mesh);
    return f;
  }

  private buildBody(): void {
    const m = this.mats;
    // Seat, waist, ribs, a broad upper back and sloping shoulders.
    const trunk = profile([
      [0, 0.07, 0.07, 0.01], [0.07, 0.15, 0.115, 0.02], [0.17, 0.158, 0.118, 0.014], [0.27, 0.136, 0.102], [0.4, 0.136, 0.104],
      [0.56, 0.158, 0.118, 0.006], [0.72, 0.19, 0.126, 0.018], [0.83, 0.208, 0.112, 0.016], [0.9, 0.18, 0.096, 0.01], [0.95, 0.108, 0.078], [1, 0.062, 0.06],
    ]);
    this.trunk = this.flesh(new Flesh(52, 40, trunk, [{ to: 0.25, material: m.pants }, { to: 0.275, material: m.dark }, { to: 1, material: m.jersey }], 0.018, 0.16));
    this.neck = this.flesh(new Flesh(12, 20, profile([[0, 0.062, 0.062], [0.5, 0.05, 0.052], [1, 0.052, 0.054]]), [{ to: 0.35, material: m.dark }, { to: 1, material: m.skin }], 0, 0.04));
    // Baggy shorts to just below the knee, then bare calf and a tall sock into the shoe.
    const leg = profile([
      [0, 0.096, 0.1, 0.004], [0.14, 0.092, 0.1, 0.004], [0.34, 0.075, 0.08], [0.48, 0.064, 0.068], [0.55, 0.066, 0.068], [0.585, 0.065, 0.067],
      [0.595, 0.05, 0.053], [0.68, 0.056, 0.068, 0.015], [0.8, 0.048, 0.055, 0.008], [0.9, 0.036, 0.039], [1, 0.039, 0.042],
    ]);
    const arm = profile([
      [0, 0.05, 0.05], [0.07, 0.072, 0.072], [0.24, 0.058, 0.061, 0.004], [0.42, 0.05, 0.052], [0.52, 0.047, 0.047], [0.64, 0.048, 0.048],
      [0.82, 0.036, 0.037], [0.93, 0.029, 0.03], [1, 0.028, 0.03],
    ]);
    for (let i = 0; i < 2; i++) {
      this.legs.push(this.flesh(new Flesh(60, 28, leg, [{ to: 0.59, material: m.pants }, { to: 0.72, material: m.skin }, { to: 0.735, material: m.jersey }, { to: 1, material: m.sock }], 0.035)));
      this.arms.push(this.flesh(new Flesh(48, 24, arm, [{ to: 0.9, material: m.sleeve }, { to: 1, material: m.gloves }], 0.055, 0.075)));
    }

    // Knee pads: a hard cap on a sleeve, following the bend of the knee.
    this.extras.knees = [];
    for (let i = 0; i < 2; i++) {
      const pad = new THREE.Group();
      const cap = new THREE.SphereGeometry(0.07, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.62);
      cap.rotateX(Math.PI / 2);
      cap.scale(0.96, 1.45, 0.74);
      cap.translate(0, -0.012, 0.035);
      this.mesh(cap, m.pad, pad);
      this.mesh(merge([box(0.036, 0.012, 0.012, 0, 0.012, 0.087), box(0.044, 0.012, 0.012, 0, -0.018, 0.087)]), m.armour, pad);
      for (const y of [0.062, -0.085]) {
        const strap = new THREE.TorusGeometry(0.064, 0.009, 8, 28);
        strap.rotateX(Math.PI / 2);
        strap.scale(1, 1.6, 1.06);
        strap.translate(0, y, -0.004);
        this.mesh(strap, m.dark, pad);
      }
      this.group.add(pad);
      this.kneePads.push(pad);
      this.extras.knees.push(pad);
    }

    const brace = merge([
      sweep([V(-0.13, 0, 0.0), V(-0.11, 0.015, 0.09), V(0, -0.008, 0.122), V(0.11, 0.015, 0.09), V(0.13, 0, 0), V(0.1, 0.02, -0.09), V(0, 0.01, -0.122), V(-0.1, 0.02, -0.09), V(-0.13, 0, 0)], [[0, 0.019, 0.025], [1, 0.019, 0.025]], 12, 60),
      box(0.07, 0.13, 0.016, 0, -0.08, -0.14, 0.14),
    ]);
    this.mesh(brace, m.pad, this.brace);
    this.group.add(this.brace);
    this.extras.neck = [this.brace];

    for (let i = 0; i < 2; i++) {
      this.hands.push(this.buildHand(i ? -1 : 1));
      this.shoes.push(this.buildShoe(i ? -1 : 1));
    }
  }

  /** Hand closed round the bar (which runs along X at the origin): palm, four fingers and a thumb. */
  private buildHand(s: number): THREE.Group {
    const g = new THREE.Group();
    const m = this.mats;
    const palm = new THREE.SphereGeometry(0.04, 20, 14);
    palm.scale(1.08, 0.52, 1.02);
    palm.translate(0, 0.019, -0.012);
    const skin: THREE.BufferGeometry[] = [palm, rod(V(0, 0.022, -0.075), V(0, 0.018, -0.02), 0.029, 0.033, 18)];
    const guards: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 4; i++) {
      const x = (-0.031 + i * 0.0207) * s;
      const r = i === 3 ? 0.009 : 0.0103;
      skin.push(sweep([V(x, 0.022, 0.006), V(x, 0.022, 0.028), V(x, 0.002, 0.039), V(x, -0.019, 0.026), V(x, -0.022, 0.01)], [[0, r + 0.001, r], [0.5, r, r], [1, r * 0.78, r * 0.78]], 10, 16));
      const knuckle = new THREE.SphereGeometry(0.0092, 10, 8);
      knuckle.scale(1, 0.55, 1.5);
      knuckle.translate(x, 0.034, 0.012);
      guards.push(knuckle);
    }
    skin.push(sweep([V(-0.035 * s, 0.01, -0.02), V(-0.046 * s, -0.008, -0.002), V(-0.032 * s, -0.022, 0.012), V(-0.012 * s, -0.022, 0.014)], [[0, 0.013, 0.013], [1, 0.0085, 0.0085]], 10, 14));
    this.mesh(merge(skin), m.gloves, g);
    this.mesh(merge(guards), m.armour, g);
    const cuff = new THREE.TorusGeometry(0.03, 0.006, 8, 22);
    cuff.translate(0, 0.022, -0.066);
    this.mesh(cuff, m.rubber, g);
    this.group.add(g);
    return g;
  }

  /** Flat-pedal riding shoe, origin under the ankle. */
  private buildShoe(s: number): THREE.Group {
    const g = new THREE.Group();
    const m = this.mats;
    const upper = sweep([V(0, 0.028, -0.095), V(0, 0.037, -0.045), V(0, 0.032, 0.03), V(0, 0.018, 0.1), V(0, 0.012, 0.15)], [[0, 0.028, 0.03], [0.15, 0.039, 0.043], [0.5, 0.045, 0.036], [0.82, 0.046, 0.025], [0.95, 0.036, 0.019], [1, 0.018, 0.01]], 24, 32, 0.85);
    const collar = sweep([V(0, 0.035, -0.052), V(0, 0.092, -0.056)], [[0, 0.043, 0.052], [1, 0.039, 0.043]], 20, 6);
    this.mesh(merge([upper, collar]), m.shoes, g);
    const rim = new THREE.TorusGeometry(0.041, 0.007, 8, 24);
    rim.rotateX(Math.PI / 2);
    rim.scale(0.95, 1, 1.05);
    rim.translate(0, 0.092, -0.056);
    this.mesh(rim, m.dark, g);
    const sole = sweep([V(0, -0.002, -0.104), V(0, -0.006, 0), V(0, -0.001, 0.158)], [[0, 0.031, 0.009], [0.2, 0.043, 0.012], [0.7, 0.051, 0.012], [1, 0.024, 0.007]], 24, 24, 0.6);
    const lugs: THREE.BufferGeometry[] = [sole];
    for (let i = 0; i < 9; i++) lugs.push(box(0.074 - Math.abs(i - 4) * 0.005, 0.006, 0.013, 0, -0.018, -0.082 + i * 0.027));
    this.mesh(merge(lugs), m.rubber, g);
    const laces: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 5; i++) {
      const z = -0.012 + i * 0.022;
      const y = 0.068 - i * 0.0075;
      laces.push(rod(V(-0.019, y - 0.004, z - 0.007), V(0.019, y, z + 0.007), 0.0032, 0.0032, 6), rod(V(0.019, y - 0.004, z - 0.007), V(-0.019, y, z + 0.007), 0.0032, 0.0032, 6));
    }
    // Velcro strap over the laces.
    laces.push(box(0.075, 0.009, 0.022, 0.004 * s, 0.07, -0.018, 0.25));
    this.mesh(merge(laces), m.dark, g);
    const toe = sweep([V(0, 0.01, 0.108), V(0, 0.009, 0.154)], [[0, 0.044, 0.022], [1, 0.021, 0.011]], 20, 8);
    this.mesh(toe, m.armour, g);
    this.group.add(g);
    return g;
  }

  private buildHead(): void {
    const m = this.mats;
    const h = this.head;
    h.scale.setScalar(0.94);
    this.group.add(h);
    // Origin at the centre of the skull; +Z is where the rider looks.
    const shell = new THREE.SphereGeometry(0.14, 72, 52);
    const p = shell.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i) * 0.9;
      let y = p.getY(i);
      let z = p.getZ(i);
      z *= z < 0 ? 1.12 : 1.03;
      if (y < -0.05) y = -0.05 + (y + 0.05) * 0.62;
      if (y < 0) x *= 1 + y * 0.9;
      // A crest along the top and a flick at the back.
      if (y > 0.05) y += 0.007 * Math.exp(-((x / 0.025) ** 2));
      if (z < -0.06 && y > -0.03) z -= 0.014 * Math.exp(-(((y - 0.025) / 0.022) ** 2));
      // Open the face for the goggles.
      if (z > 0.055 && y < 0.045 && y > -0.12) z = 0.055 + (z - 0.055) * 0.35;
      p.setXYZ(i, x, y, z);
    }
    shell.computeVertexNormals();
    this.mesh(shell, m.helmet, h);
    // Chin bar: a deep curved guard reaching forward from the jaw.
    const bar = sweep([V(-0.112, -0.05, 0.03), V(-0.106, -0.072, 0.105), V(-0.06, -0.082, 0.168), V(0, -0.084, 0.188), V(0.06, -0.082, 0.168), V(0.106, -0.072, 0.105), V(0.112, -0.05, 0.03)], [[0, 0.02, 0.052], [0.25, 0.017, 0.036], [0.5, 0.018, 0.034], [0.75, 0.017, 0.036], [1, 0.02, 0.052]], 24, 60, 0.8);
    this.mesh(bar, m.peak, h);
    // Cheek pieces carry the shell down into the chin bar.
    this.mesh(merge([-1, 1].map((s) => sweep([V(0.108 * s, -0.01, -0.035), V(0.111 * s, -0.046, 0.022), V(0.108 * s, -0.065, 0.08)], [[0, 0.012, 0.05], [0.5, 0.013, 0.045], [1, 0.015, 0.032]], 20, 16))), m.helmet, h);
    const slats: THREE.BufferGeometry[] = [box(0.05, 0.02, 0.012, 0, -0.084, 0.204)];
    for (let i = -2; i <= 2; i++) slats.push(box(0.005, 0.016, 0.006, i * 0.009, -0.084, 0.212));
    for (const s of [-1, 1]) slats.push(box(0.016, 0.018, 0.012, 0.05 * s, -0.083, 0.19), box(0.026, 0.007, 0.012, 0.085 * s, -0.07, 0.15));
    // Rubber edge round the face opening.
    slats.push(sweep([V(-0.108, -0.045, 0.062), V(-0.098, 0.035, 0.09), V(-0.05, 0.053, 0.128), V(0, 0.056, 0.139), V(0.05, 0.053, 0.128), V(0.098, 0.035, 0.09), V(0.108, -0.045, 0.062)], [[0, 0.007, 0.007], [1, 0.007, 0.007]], 10, 40));
    this.mesh(merge(slats), m.rubber, h);
    const face = new THREE.SphereGeometry(0.108, 32, 24);
    face.scale(0.92, 0.85, 1);
    face.translate(0, -0.03, 0.02);
    this.mesh(face, m.skin, h);
    const nose = sweep([V(0, -0.012, 0.126), V(0, -0.048, 0.138)], [[0, 0.008, 0.007], [1, 0.015, 0.011]], 12, 5);
    this.mesh(nose, m.skin, h);
    // Goggles: frame, lens and a strap right round the shell.
    const band = (r: number, y0: number, y1: number, arc: number): THREE.BufferGeometry => {
      const g = new THREE.CylinderGeometry(r, r, y1 - y0, 48, 1, true, -arc, arc * 2);
      g.scale(0.94, 1, 1.02);
      g.translate(0, (y0 + y1) / 2, 0.026);
      return g;
    };
    this.mesh(band(0.1145, -0.034, 0.034, 0.98), m.dark, h);
    this.mesh(band(0.1165, -0.026, 0.027, 0.9), m.lens, h);
    const strap = new THREE.CylinderGeometry(0.143, 0.143, 0.03, 56, 1, true, 0.85, Math.PI * 2 - 1.7);
    strap.scale(0.92, 1, 1.11);
    strap.translate(0, 0.006, -0.006);
    this.mesh(strap, m.dark, h);
    // Peak with its two screws and vent louvres along the crown.
    const peak = sweep([V(0, 0.085, 0.07), V(0, 0.108, 0.14), V(0, 0.104, 0.225)], [[0, 0.11, 0.006], [0.5, 0.102, 0.0048], [0.92, 0.08, 0.0038], [1, 0.06, 0.002]], 24, 22);
    this.mesh(peak, m.peak, h);
    const vents: THREE.BufferGeometry[] = [-1, 1].map((s) => box(0.013, 0.013, 0.013, 0.112 * s, 0.062, 0.062));
    for (const s of [-1, 1]) {
      for (let i = 0; i < 3; i++) vents.push(sweep([V(s * (0.03 + i * 0.024), 0.136 - i * 0.014, 0.035), V(s * (0.035 + i * 0.026), 0.137 - i * 0.016, -0.04)], [[0, 0.004, 0.004], [0.5, 0.006, 0.005], [1, 0.002, 0.002]], 10, 8));
    }
    this.mesh(merge(vents), m.rubber, h);
    const cam = this.mesh(merge([box(0.058, 0.04, 0.03, 0, 0.172, 0.03), box(0.02, 0.02, 0.02, 0, 0.148, 0.02)]), m.cam, h);
    const glass = new THREE.CylinderGeometry(0.012, 0.012, 0.006, 18);
    glass.rotateX(Math.PI / 2);
    glass.translate(0.014, 0.174, 0.047);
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
    for (let i = 0; i < 2; i++) {
      this.hands[i].position.copy(this.joints[J.haL + i]);
      this.hands[i].rotation.set(-0.35, sim.barAngle + (i ? -0.26 : 0.26), 0);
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
      const h = this.hands[i];
      h.position.copy(J0[J.haL + i]);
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
    const hip = J0[J.hip];
    const chest = J0[J.chest];
    const up = this.y.subVectors(chest, hip).normalize();
    const across = this.across.subVectors(J0[J.shL], J0[J.shR]).normalize();
    const hips = this.hipAcross.subVectors(J0[J.thL], J0[J.thR]).normalize();
    // A slightly rounded back from the seat, through mid-spine, to the top of the shoulders.
    const back = this.z.crossVectors(up, across).normalize();
    this.p0.copy(hip).addScaledVector(up, -0.12).addScaledVector(back, -0.01);
    this.p1.addVectors(hip, chest).multiplyScalar(0.5).addScaledVector(back, 0.035);
    this.p2.copy(chest).addScaledVector(up, 0.06);
    this.trunk.fit(this.p0, this.p1, this.p2, hips, across);
    this.p0.copy(chest).addScaledVector(up, 0.02);
    this.p1.copy(this.p0).lerp(J0[J.head], 0.45);
    this.neck.fit(this.p0, this.p1, J0[J.head], across);
    this.brace.position.copy(chest).addScaledVector(up, 0.055);
    this.x.copy(across);
    this.basis(this.brace, 0);
    for (let i = 0; i < 2; i++) {
      const thigh = J0[J.thL + i];
      const knee = J0[J.knL + i];
      const foot = J0[J.foL + i];
      this.legs[i].fit(thigh, knee, foot, hips);
      // Pad faces the way the knee points.
      const pad = this.kneePads[i];
      this.y.subVectors(thigh, foot).normalize();
      this.p0.crossVectors(hips, this.y);
      this.x.crossVectors(this.y, this.p0);
      this.basis(pad, 0);
      pad.position.copy(knee);
      const sh = J0[J.shL + i];
      const el = J0[J.elL + i];
      const ha = J0[J.haL + i];
      // Start inside the shoulder so the joint is always covered.
      this.p0.copy(sh).addScaledVector(across, i ? 0.035 : -0.035);
      this.p1.subVectors(el, sh);
      this.p2.subVectors(ha, el);
      this.x.crossVectors(this.p1, this.p2);
      if (this.x.lengthSq() < 1e-5) this.x.copy(across);
      if (this.x.dot(across) < 0) this.x.negate();
      this.p1.copy(ha).addScaledVector(this.p2.normalize(), -0.045);
      this.arms[i].fit(this.p0, el, this.p1, this.x.normalize());
    }
    this.head.position.copy(J0[J.head]);
  }

  headWorld(out: THREE.Vector3): THREE.Vector3 {
    return out.copy(this.head.position).applyQuaternion(this.group.quaternion).add(this.group.position);
  }

  setFirstPerson(on: boolean): void {
    this.head.visible = !on;
  }
}
