import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Theme } from '../world/levels';
import type { Track } from '../world/track';
import { fbm, mulberry32 } from '../world/noise';
import type { World } from '../world/world';
import { buildHubs } from './hub';
import { clothTexture, groundTextures } from './textures';

function rockGeometry(seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 3);
  const p = geo.getAttribute('position');
  const rnd = mulberry32(seed);
  // Slice a sphere with random planes for fractured faces, then roughen.
  const planes = Array.from({ length: 13 }, () => {
    const n = new THREE.Vector3(rnd() - 0.5, (rnd() - 0.5) * 0.9, rnd() - 0.5).normalize();
    return { n, d: 0.58 + rnd() * 0.3 };
  });
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let r = 1;
    for (const pl of planes) {
      const k = v.dot(pl.n);
      if (k > 0.05) r = Math.min(r, pl.d / k);
    }
    r *= 1 + 0.07 * fbm(v.x * 3 + v.y * 2.1 + seed, v.z * 3 - v.y * 2.7, 4, seed);
    p.setXYZ(i, v.x * r, v.y * r, v.z * r);
  }
  // Average normals across the duplicated vertices of the polyhedron.
  geo.computeVertexNormals();
  const n = geo.getAttribute('normal');
  const sums = new Map<string, THREE.Vector3>();
  const keyOf = (i: number): string => `${Math.round(p.getX(i) * 1e4)},${Math.round(p.getY(i) * 1e4)},${Math.round(p.getZ(i) * 1e4)}`;
  for (let i = 0; i < p.count; i++) {
    const k = keyOf(i);
    const s = sums.get(k);
    const nv = new THREE.Vector3().fromBufferAttribute(n, i);
    if (s) s.add(nv);
    else sums.set(k, nv);
  }
  for (let i = 0; i < p.count; i++) {
    const s = sums.get(keyOf(i))!.clone().normalize();
    n.setXYZ(i, s.x, s.y, s.z);
  }
  return geo;
}

/** Stone with the rock texture projected from three sides, and moss settling on top. */
function rockMaterial(theme: Theme): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: theme.rock, roughness: 0.93 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.tRock = { value: groundTextures().rock };
    sh.uniforms.moss = { value: new THREE.Color(theme.turf).multiplyScalar(theme.grassiness * 0.2) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vP; varying vec3 vN;')
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vN = normal; vP = position;
        #ifdef USE_INSTANCING
          vP = position * vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)) + instanceMatrix[3].xyz * 0.37;
        #endif`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vP; varying vec3 vN; uniform sampler2D tRock; uniform vec3 moss; float rH;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          vec3 w = pow(abs(normalize(vN)), vec3(4.0)); w /= w.x + w.y + w.z;
          vec4 r = texture2D(tRock, vP.zy * 0.8) * w.x + texture2D(tRock, vP.xz * 0.8) * w.y + texture2D(tRock, vP.xy * 0.8) * w.z;
          float grit = texture2D(tRock, (vP.xz + vP.y * 0.7) * 3.1).a;
          r.rgb *= 0.55 + 0.9 * grit; r.a = mix(r.a, grit, 0.4);
          float m = smoothstep(0.55, 0.95, normalize(vN).y + (r.a - 0.5) * 0.9) * 0.55;
          diffuseColor.rgb = mix(diffuseColor.rgb * r.rgb, moss, m);
          rH = r.a * 0.03;
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `{
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          normal = normalize(abs(det) * normal - sign(det) * (dFdx(rH) * r1 + dFdy(rH) * r2) / (1.0 + dot(vViewPosition, vViewPosition) * 0.002));
        }`,
      );
  };
  return mat;
}

const P = (): { x: number; y: number; z: number; tx: number; tz: number } => ({ x: 0, y: 0, z: 0, tx: 0, tz: 0 });

const GRADE_COLOURS: Record<string, string> = { green: '#2f9e4f', blue: '#2f74d0', red: '#d6402f', jump: '#e07a1f', black: '#1f55b5', double: '#c22a22', triple: '#7a1210' };

/** Rocks, timberwork, course tape, gates and signs. */
export class Scenery {
  readonly group = new THREE.Group();
  private culls: { x: number; z: number; mesh: THREE.Object3D }[] = [];
  private wood: THREE.MeshStandardMaterial;
  private barkMat: THREE.MeshStandardMaterial;

  constructor(private world: World) {
    const bark = groundTextures().bark;
    this.wood = new THREE.MeshStandardMaterial({ map: bark, color: 0xe0c8a4, roughness: 0.85 });
    this.barkMat = new THREE.MeshStandardMaterial({ map: bark, color: 0x9a8a7a, roughness: 0.95 });
    this.buildRocks();
    const centre = world.centre;
    if (!centre) {
      this.buildTimber(world.track);
      this.buildTape(world.track, GRADE_COLOURS[world.level.grade]);
      this.buildGates();
      return;
    }
    // A trail centre: no start or finish, just a small board at the head of every trail.
    for (const trail of centre.trails) {
      this.buildTimber(trail.track);
      this.buildTape(trail.track, GRADE_COLOURS[trail.grade]);
      this.splitPosts(trail.track);
      this.signpost(trail.track, 24, trail.name.toUpperCase(), GRADE_COLOURS[trail.grade]);
    }
    this.buildTarmac(centre.road);
    this.group.add(buildHubs(world));
  }

  /** A knee-high trail marker beside the tread. */
  private signpost(track: Track, s: number, text: string, colour: string): void {
    const p = P();
    track.pointAt(s, p);
    const [x, z] = this.side(p, track.widthAt(s) + 0.75);
    const y = this.world.heightAt(x, z);
    this.add(this.log(new THREE.Vector3(x, y - 0.2, z), new THREE.Vector3(x, y + 0.75, z), 0.035, 8), this.wood);
    const tex = clothTexture(
      (ctx, w, h) => {
        ctx.fillStyle = colour;
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = '#f4f2ec';
        ctx.font = `700 ${h * 0.5}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, w / 2, h * 0.54, w * 0.9);
      },
      256,
      80,
    );
    const board = this.add(new THREE.PlaneGeometry(0.8, 0.25), new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.7 }));
    board.position.set(x - p.tx * 0.05, y + 0.72, z - p.tz * 0.05);
    board.rotation.y = Math.atan2(-p.tx, -p.tz);
  }

  /** Asphalt laid over the uplift road, with a painted line down each edge. */
  private buildTarmac(road: Track): void {
    const p = P();
    const rnd = mulberry32(91);
    const tex = clothTexture(
      (ctx, w, h) => {
        ctx.fillStyle = '#3b3c3e';
        ctx.fillRect(0, 0, w, h);
        for (let i = 0; i < 2600; i++) {
          const v = 35 + Math.floor(rnd() * 55);
          ctx.fillStyle = `rgb(${v},${v},${v + 2})`;
          ctx.fillRect(rnd() * w, rnd() * h, 2, 2);
        }
        ctx.fillStyle = '#c9c8c2';
        ctx.fillRect(w * 0.04, 0, w * 0.022, h);
        ctx.fillRect(w * 0.938, 0, w * 0.022, h);
      },
      256,
      256,
    );
    tex.wrapT = THREE.RepeatWrapping;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.82, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const cols = 12;
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    let rows = 0;
    for (let s = 0; s <= road.length; s += 0.6, rows++) {
      road.pointAt(s, p);
      const w = road.widthAt(s);
      for (let c = 0; c <= cols; c++) {
        const [x, z] = this.side(p, w * (1 - (2 * c) / cols));
        pos.push(x, this.world.heightAt(x, z) + 0.035, z);
        uv.push(c / cols, s / 5);
      }
    }
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * (cols + 1) + c;
        idx.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    this.add(geo, mat).castShadow = false;
  }

  update(camera: THREE.Vector3, detail: number): void {
    for (const c of this.culls) c.mesh.visible = Math.hypot(c.x - camera.x, c.z - camera.z) < 60 + 110 * detail;
  }

  private side(p: ReturnType<typeof P>, t: number): [number, number] {
    return [p.x + p.tz * t, p.z - p.tx * t];
  }

  private add(geo: THREE.BufferGeometry, mat: THREE.Material): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = true;
    this.group.add(m);
    return m;
  }

  private buildRocks(): void {
    const { rocks, level } = this.world;
    const mat = rockMaterial(level.theme);
    const geos = [rockGeometry(3), rockGeometry(8), rockGeometry(15)];
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const c = new THREE.Color();
    const rnd = mulberry32(5);
    const buckets = new Map<number, typeof rocks>();
    rocks.forEach((r, i) => {
      // By patch of ground, so culling works with more than one trail.
      const k = (Math.floor(r.x / 70) * 1000 + Math.floor(r.z / 70)) * 3 + (i % 3);
      const l = buckets.get(k);
      if (l) l.push(r);
      else buckets.set(k, [r]);
    });
    for (const [k, list] of buckets) {
      const mesh = new THREE.InstancedMesh(geos[((k % 3) + 3) % 3], mat, list.length);
      list.forEach((r, i) => {
        q.setFromEuler(e.set((rnd() - 0.5) * 0.7, r.rot, (rnd() - 0.5) * 0.7));
        mesh.setMatrixAt(i, m.compose(new THREE.Vector3(r.x, r.y, r.z), q, new THREE.Vector3(r.sx, r.sy, r.sz)));
        mesh.setColorAt(i, c.setScalar(0.72 + rnd() * 0.45));
      });
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.computeBoundingSphere();
      this.culls.push({ x: mesh.boundingSphere!.center.x, z: mesh.boundingSphere!.center.z, mesh });
      this.group.add(mesh);
    }
  }

  /** A log or post between two points. */
  private log(a: THREE.Vector3, b: THREE.Vector3, r: number, sides = 10): THREE.BufferGeometry {
    const d = b.clone().sub(a);
    const len = d.length();
    const g = new THREE.CylinderGeometry(r * 0.93, r, len, sides, 1);
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * len * 0.6);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(len)));
    g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    return g;
  }

  private buildTimber(track: Track): void {
    const p = P();
    const logs: THREE.BufferGeometry[] = [];
    const planks: THREE.BufferGeometry[] = [];
    const rnd = mulberry32(44);
    const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

    // Log retaining walls hold up every drop.
    for (const { s, f } of track.features) {
      if (f.kind !== 'drop' || f.rock || f.lip === undefined) continue;
      const sl = s + f.lip + 0.1;
      track.pointAt(sl, p);
      const hw = track.widthAt(sl) + 0.35;
      const top = track.elevAt(s + f.lip - 0.05);
      const bottom = track.elevAt(s + f.len + 0.1);
      const r = 0.1;
      for (let y = top - r - 0.02; y > bottom - 0.1; y -= r * 1.9) {
        const [ax, az] = this.side(p, -hw - rnd() * 0.25);
        const [bx, bz] = this.side(p, hw + rnd() * 0.25);
        logs.push(this.log(v(ax, y, az), v(bx, y, bz), r));
      }
      for (const t of [-hw * 0.8, hw * 0.8]) {
        const [x, z] = this.side(p, t);
        logs.push(this.log(v(x + p.tx * 0.17, bottom - 0.4, z + p.tz * 0.17), v(x + p.tx * 0.17, top - 0.06, z + p.tz * 0.17), 0.06));
      }
    }

    // Bridges: cross planks on two stringers, with legs down into the gully.
    for (const b of track.bridges) {
      if (b.open) continue;
      for (let s = b.s0 + 0.1; s < b.s1; s += 0.17) {
        track.pointAt(s, p);
        const g = new THREE.BoxGeometry(2 * track.widthAt(s) + 0.1 + rnd() * 0.12, 0.05, 0.15);
        const uv = g.getAttribute('uv');
        const o = rnd();
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i) * 0.14 + o, uv.getX(i) * 1.6 + o * 3);
        g.rotateX(Math.atan2(track.elevAt(s - 0.2) - track.elevAt(s + 0.2), 0.4));
        g.rotateY(Math.atan2(p.tx, p.tz) + (rnd() - 0.5) * 0.02);
        g.translate(p.x, p.y - 0.022, p.z);
        planks.push(g);
      }
      for (const side of [-1, 1]) {
        for (let s = b.s0; s < b.s1 - 0.1; s += 2) {
          const s2 = Math.min(b.s1, s + 2);
          const at = (q: number, dy: number, dt = 0): THREE.Vector3 => {
            track.pointAt(q, p);
            const [x, z] = this.side(p, side * (track.widthAt(q) * 0.82 + dt));
            return v(x, p.y + dy, z);
          };
          logs.push(this.log(at(s, -0.14), at(s2, -0.14), 0.09));
          const top = at(s + 1, -0.1);
          const foot = at(s + 1, 0, 0.35);
          foot.y -= b.depth + 0.6;
          logs.push(this.log(foot, top, 0.075));
        }
      }
    }

    // Windfall and stumps in the woods.
    for (let i = 0; i < track.length / 9; i++) {
      const s = rnd() * track.length;
      if (rnd() > track.forestAt(s)) continue;
      track.pointAt(s, p);
      const t = (rnd() < 0.5 ? -1 : 1) * (track.widthAt(s) + 1.5 + rnd() * 9);
      const [x, z] = this.side(p, t);
      if (rnd() < 0.45) {
        const y = track.heightAt(x, z);
        const r = 0.14 + rnd() * 0.16;
        logs.push(this.log(v(x, y - 0.2, z), v(x + 0.03, y + 0.25 + rnd() * 0.4, z), r, 12));
      } else {
        // Lie roughly along the trail so nothing crosses it.
        const a = Math.atan2(p.tx, p.tz) + (rnd() - 0.5) * 0.5;
        const l = 1.6 + rnd() * 3.4;
        const x2 = x + Math.sin(a) * l;
        const z2 = z + Math.cos(a) * l;
        if (track.distanceBrute(x2, z2) < track.widthAt(s) + 1.6) continue;
        const r = 0.1 + rnd() * 0.15;
        logs.push(this.log(v(x, track.heightAt(x, z) + r * 0.5, z), v(x2, track.heightAt(x2, z2) + r * 0.5, z2), r, 12));
      }
    }
    // Dead snags standing bare and silver on the open hill.
    if (this.world.level.theme.outcrops && !this.world.level.theme.desert) {
      for (let i = 0; i < track.length / 8; i++) {
        const s = rnd() * track.length;
        track.pointAt(s, p);
        const t = (rnd() < 0.5 ? -1 : 1) * (track.widthAt(s) + 3 + rnd() * 22);
        const [x, z] = this.side(p, t);
        if (track.distanceBrute(x, z) < track.widthAt(s) + 2.8) continue;
        const y = track.heightAt(x, z);
        const h = 2.5 + rnd() * 5;
        const top = v(x + (rnd() - 0.5) * 0.7, y + h, z + (rnd() - 0.5) * 0.7);
        const foot = v(x, y - 0.3, z);
        logs.push(this.log(foot, top, 0.12 + rnd() * 0.12, 7));
        for (let k = 0; k < 4; k++) {
          const at = foot.clone().lerp(top, 0.4 + rnd() * 0.55);
          const a = rnd() * 6.3;
          const l = 0.4 + rnd() * 1.3;
          logs.push(this.log(at, v(at.x + Math.cos(a) * l, at.y + l * (0.2 + rnd() * 0.7), at.z + Math.sin(a) * l), 0.035, 5));
        }
      }
    }
    if (logs.length) this.add(mergeGeometries(logs)!, this.barkMat);
    if (planks.length) this.add(mergeGeometries(planks)!, this.wood);
  }

  /** Race tape on wooden stakes down both sides, with the odd gap. */
  private buildTape(track: Track, colour: string): void {
    const p = P();
    const rnd = mulberry32(66);
    const posts: THREE.BufferGeometry[] = [];
    const pos: number[] = [];
    const uv: number[] = [];
    const idx: number[] = [];
    for (const side of [-1, 1]) {
      let prev: THREE.Vector3 | null = null;
      let run = 0;
      for (let s = 4; s < track.length - 3; s += 4.6 + rnd() * 1.4) {
        const onBridge = track.bridges.some((b) => s > b.s0 - 2 && s < b.s1 + 2);
        // Tape matters most on the outside of corners and beside jumps.
        const outside = track.curvatureAt(s) * side < -1 / 60;
        const wanted = outside || Math.sin(s * 0.021 + side) > 0.35;
        if (onBridge || !wanted) {
          prev = null;
          continue;
        }
        track.pointAt(s, p);
        const t = side * (track.widthAt(s) + 0.9 + rnd() * 0.35);
        const [x, z] = this.side(p, t);
        // Never tape across another trail or a clearing.
        if (this.world.centre && !this.world.clear(x, z, 0.8, track)) {
          prev = null;
          continue;
        }
        const y = track.heightAt(x, z);
        const lx = (rnd() - 0.5) * 0.12;
        const lz = (rnd() - 0.5) * 0.12;
        const top = new THREE.Vector3(x + lx, y + 1.02, z + lz);
        posts.push(this.log(new THREE.Vector3(x, y - 0.25, z), top, 0.022, 6));
        const tie = new THREE.Vector3(x + lx * 0.9, y + 0.88, z + lz * 0.9);
        if (prev) {
          const n = 7;
          const sag = 0.05 + rnd() * 0.11;
          const twist = (rnd() - 0.5) * 1.6;
          const d = prev.distanceTo(tie);
          const o = pos.length / 3;
          for (let i = 0; i <= n; i++) {
            const u = i / n;
            const m = prev.clone().lerp(tie, u);
            m.y -= sag * 4 * u * (1 - u);
            const a = twist * Math.sin(u * Math.PI);
            const hy = 0.036 * Math.cos(a);
            const hx = 0.036 * Math.sin(a) * side;
            pos.push(m.x + p.tz * hx, m.y + hy, m.z - p.tx * hx, m.x - p.tz * hx, m.y - hy, m.z + p.tx * hx);
            uv.push(run + (d * u) / 0.8, 1, run + (d * u) / 0.8, 0);
            if (i < n) idx.push(o + i * 2, o + i * 2 + 1, o + i * 2 + 2, o + i * 2 + 1, o + i * 2 + 3, o + i * 2 + 2);
          }
          run += d / 0.8;
        }
        prev = tie;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const tex = clothTexture(
      (ctx, w, h) => {
        ctx.fillStyle = '#eceae4';
        ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.moveTo(0, h);
        ctx.lineTo(w * 0.12, 0);
        ctx.lineTo(w * 0.62, 0);
        ctx.lineTo(w * 0.5, h);
        ctx.fill();
      },
      128,
      16,
    );
    tex.wrapS = THREE.RepeatWrapping;
    this.add(geo, new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.45 }));
    if (posts.length) this.add(mergeGeometries(posts)!, this.wood);
  }

  /** Scaffold gantry with a fabric banner. */
  private gantry(track: Track, s: number, text: string, bg: string, fg: string): void {
    const p = P();
    track.pointAt(s, p);
    const w = track.widthAt(s) + 0.8;
    const steel = new THREE.MeshStandardMaterial({ color: 0xb4b8ba, metalness: 0.85, roughness: 0.38 });
    const tubes: THREE.BufferGeometry[] = [];
    const top = p.y + 3.5;
    for (const side of [-1, 1]) {
      for (const off of [-0.3, 0.3]) {
        const [x0, z0] = this.side(p, side * w);
        const x = x0 + p.tx * off;
        const z = z0 + p.tz * off;
        const y = track.heightAt(x, z);
        tubes.push(this.log(new THREE.Vector3(x, y - 0.1, z), new THREE.Vector3(x, top, z), 0.028));
        for (let k = 0; k < 4; k++) {
          const y0 = y + 0.2 + k * 0.8;
          if (off < 0 && y0 + 0.8 < top) tubes.push(this.log(new THREE.Vector3(x, y0, z), new THREE.Vector3(x + p.tx * 0.6, y0 + (k % 2 ? 0 : 0.8), z + p.tz * 0.6), 0.016, 6));
        }
      }
    }
    for (const off of [-0.3, 0.3]) {
      for (const dy of [0, -0.62]) {
        const [ax, az] = this.side(p, -w);
        const [bx, bz] = this.side(p, w);
        tubes.push(this.log(new THREE.Vector3(ax + p.tx * off, top + dy, az + p.tz * off), new THREE.Vector3(bx + p.tx * off, top + dy, bz + p.tz * off), 0.024));
      }
    }
    this.add(mergeGeometries(tubes)!, steel);
    const tex = clothTexture(
      (ctx, cw, ch) => {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, cw, ch);
        ctx.fillStyle = fg;
        ctx.font = `700 ${ch * 0.62}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, cw / 2, ch * 0.54);
        for (let i = 0; i < 26; i++) {
          ctx.fillStyle = `rgba(0,0,0,${0.03 + (i % 3) * 0.02})`;
          ctx.fillRect((i / 26) * cw, 0, cw / 60, ch);
        }
      },
      1024,
      128,
    );
    const mat = new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9 });
    const g = new THREE.PlaneGeometry(2 * w - 0.1, 0.66, 24, 1);
    const gp = g.getAttribute('position');
    for (let i = 0; i < gp.count; i++) gp.setZ(i, 0.02 * Math.sin(gp.getX(i) * 7));
    g.computeVertexNormals();
    const ban = this.add(g, mat);
    ban.position.set(p.x - p.tx * 0.34, top - 0.31, p.z - p.tz * 0.34);
    ban.rotation.y = Math.atan2(-p.tx, -p.tz);
  }

  private buildGates(): void {
    const track = this.world.track;
    this.gantry(track, 1.2, 'START', '#23272a', '#f2f0ea');
    this.gantry(track, track.length, 'FINISH', '#e9e6dd', '#1b1d1e');
    this.splitPosts(track);
  }

  /** Splits are just a timing post each side with a numbered board and a pennant. */
  private splitPosts(track: Track): void {
    const p = P();
    const flag = new THREE.MeshStandardMaterial({ color: 0xf0c419, side: THREE.DoubleSide, roughness: 0.8 });
    const pennant = new THREE.BufferGeometry();
    pennant.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, -0.32, 0, 0.55, -0.16, 0], 3));
    pennant.computeVertexNormals();
    track.checkpoints.forEach((s, i) => {
      track.pointAt(s, p);
      for (const side of [-1, 1]) {
        const [x, z] = this.side(p, side * (track.widthAt(s) + 0.55));
        const y = this.world.heightAt(x, z);
        this.add(this.log(new THREE.Vector3(x, y - 0.2, z), new THREE.Vector3(x, y + 1.9, z), 0.03), this.wood);
        const f = this.add(pennant, flag);
        f.position.set(x, y + 1.9, z);
        // Flying outwards, away from the tread.
        f.rotation.y = Math.atan2(p.tx, p.tz) + (side > 0 ? 0 : Math.PI);
        const tex = clothTexture(
          (ctx, w, h) => {
            ctx.fillStyle = '#f0c419';
            ctx.fillRect(0, 0, w, h);
            ctx.fillStyle = '#17181a';
            ctx.font = `700 ${h * 0.74}px Helvetica, Arial, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(String(i + 1), w / 2, h * 0.55);
          },
          128,
          128,
        );
        const board = this.add(new THREE.BoxGeometry(0.36, 0.36, 0.02), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6 }));
        board.position.set(x - p.tx * 0.045, y + 1.15, z - p.tz * 0.045);
        board.rotation.y = Math.atan2(-p.tx, -p.tz);
      }
    });
  }
}
