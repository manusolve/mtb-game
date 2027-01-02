import * as THREE from 'three';
import type { Theme } from '../world/levels';
import { clamp, fbm, rootField, smoothstep, stoneField, vnoise } from '../world/noise';
import type { Pad, Track } from '../world/track';
import type { World } from '../world/world';
import { groundTextures } from './textures';

const CORRIDOR = 13;
const ROW_STEP = 0.25;
const ROWS_PER_CHUNK = 160;

function lateralOffsets(): number[] {
  const out: number[] = [];
  for (let i = -15; i <= 15; i++) out.push(i * 0.2);
  for (const t of [3.4, 3.9, 4.5, 5.2, 6.1, 7.2, 8.6, 10.5, CORRIDOR]) {
    out.push(t);
    out.unshift(-t);
  }
  return out;
}

/**
 * Ground material: four tiling textures blended per pixel by painted weights and by each
 * texture's own height, with the blended height driving the bump.
 */
function groundMaterial(theme: Theme, far: boolean): THREE.MeshStandardMaterial {
  const t = groundTextures();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0 });
  if (far) {
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = 2;
    mat.polygonOffsetUnits = 2;
  }
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      tDirt: { value: t.dirt },
      tLitter: { value: t.litter },
      tTurf: { value: t.turf },
      tRock: { value: t.rock },
      cDirt: { value: new THREE.Color(theme.dirt) },
      cLitter: { value: new THREE.Color(theme.litter) },
      cTurf: { value: new THREE.Color(theme.turf) },
      cRock: { value: new THREE.Color(theme.rock) },
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 splat; varying vec4 vSplat; varying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSplat = splat; vWorld = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec4 vSplat; varying vec3 vWorld;
        uniform sampler2D tDirt, tLitter, tTurf, tRock;
        uniform vec3 cDirt, cLitter, cTurf, cRock;
        float gHeight;
        // Two scales, the second rotated, so the tiling never lines up.
        vec4 tile(sampler2D s, vec2 p, float k){
          vec4 a = texture2D(s, p * k);
          vec4 b = texture2D(s, mat2(0.8, -0.6, 0.6, 0.8) * p * k * 0.31);
          return mix(a, b, 0.4);
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `{
          vec2 p = vWorld.xz;
          vec4 d = tile(tDirt, p, 0.42), l = tile(tLitter, p, 0.5), g = tile(tTurf, p, 0.55), r = tile(tRock, p, 0.45);
          // Fine grit so stone and dirt hold up close to the camera.
          float grit = texture2D(tRock, p * 2.7).a;
          r.rgb *= 0.55 + 0.9 * grit; r.a = mix(r.a, grit, 0.4);
          d.rgb *= 0.8 + 0.4 * grit;
          vec4 w = vSplat + 0.0001;
          vec4 h = vec4(d.a, l.a, g.a, r.a) * 0.55 + w * 1.4;
          h *= step(0.004, vSplat);
          float top = max(max(h.x, h.y), max(h.z, h.w)) - 0.22;
          vec4 b = max(h - top, 0.0);
          b /= (b.x + b.y + b.z + b.w);
          vec3 c = d.rgb * cDirt * b.x + l.rgb * cLitter * b.y + g.rgb * cTurf * b.z + r.rgb * cRock * b.w;
          // Past the reach of the shadow map, stand in for the shade of the canopy.
          float shade = vColor.g * smoothstep(38.0, 62.0, length(vViewPosition));
          diffuseColor.rgb *= c * vColor.r * (1.0 - 0.6 * shade);
          gHeight = dot(b, vec4(d.a * 0.02, l.a * 0.03, g.a * 0.04, r.a * 0.045));
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `{
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          float fade = 1.0 / (1.0 + dot(vViewPosition, vViewPosition) * 0.0015);
          vec3 grad = sign(det) * (dFdx(gHeight) * r1 + dFdy(gHeight) * r2) * fade;
          normal = normalize(abs(det) * normal - grad);
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'ground';
  return mat;
}

/** Works out material weights and a tint for any point on the hill. */
export class Painter {
  private loc = { s: 0, t: 0, d: 0 };
  constructor(
    private world: World,
    private theme: Theme,
  ) {}

  /** Canopy cover at the last painted point. */
  shade = 0;

  /** splat = dirt, litter, turf, rock. Returns a brightness multiplier. */
  at(x: number, z: number, ny: number, withTrail: boolean, w: number[]): number {
    const th = this.theme;
    const L = this.loc;
    const found = this.world.nearest(x, z, L);
    const near = found >= 0;
    const track = near ? this.world.tracks[found] : this.world.track;
    const forest = near ? track.forestAt(L.s) : this.theme.hillForest;
    this.shade = forest;
    const patch = 0.5 + 0.5 * fbm(x / 11, z / 11, 3, 21);
    const grass = clamp(th.grassiness + (patch - 0.5) * 1.6 - forest * 0.55, 0, 1);
    let dirt = 0.12 * (1 - patch);
    let rock = smoothstep(0.86, 0.7, ny) * 0.9 + th.stoniness * smoothstep(0.56, 0.72, 0.5 + 0.5 * fbm(x / 7 + 40, z / 7, 2, 61)) * (1 - forest * 0.7);
    let litter = 1 - grass;
    let turf = grass;
    let tone = 0.88 + 0.2 * vnoise(x * 0.3, z * 0.3, 4);
    if (withTrail && near) {
      const hw = track.widthAt(L.s);
      const ragged = 0.24 * vnoise(x * 0.9, z * 0.9, 12) + 0.14 * vnoise(x * 2.6, z * 2.6, 13);
      const on = 1 - smoothstep(hw - 0.25 + ragged, hw + 0.22 + ragged, L.d);
      const shoulder = 1 - smoothstep(hw + 0.2 + ragged, hw + 0.95 + ragged * 1.6, L.d);
      const keep = 1 - Math.max(on, shoulder * 0.62);
      litter *= keep;
      turf *= keep;
      rock *= 1 - on;
      dirt = Math.max(dirt * keep, on, shoulder * 0.6);
      const kind = track.surfaceKindAtS(L.s);
      const rough = track.roughAt(L.s);
      if (rough > 0.005) {
        if (kind === 'roots') {
          const r = rootField(x, z, 31);
          tone *= 1 - 0.42 * smoothstep(0.25, 0.75, r) * on;
          litter += 0.5 * on * (1 - r);
          dirt *= 1 - 0.35 * on;
        } else {
          const st = Math.max(1.5 * stoneField(x, z, 1.6, 23), stoneField(x, z, 0.8, 31), 0.55 * stoneField(x, z, 0.4, 47));
          const m = smoothstep(0.16, 0.42, st) * (1 - smoothstep(hw + 0.6, hw + 1.6, L.d));
          rock = Math.max(rock, m);
          dirt *= 1 - m;
          // Damp, shaded gaps between sunlit stone tops.
          tone *= 0.55 + 0.6 * smoothstep(0.05, 0.6, st) + 0.12 * vnoise(x * 1.1, z * 1.1, 52);
        }
      }
      if (kind === 'rock' && rough <= 0.005) {
        rock = Math.max(rock, on * 0.95);
        dirt *= 1 - 0.8 * on;
      }
      if (kind === 'loose') {
        rock += 0.3 * on * smoothstep(0.1, 0.5, vnoise(x * 2.1, z * 2.1, 71));
        tone *= 1 + 0.1 * on;
      }
      // The ridden line is packed and darker, with dust thrown to the edges.
      const line = 1 - smoothstep(0.1, 0.5, Math.abs(L.t + 0.35 * vnoise(L.s / 7, 2.2, 90)));
      tone *= 1 - 0.17 * line * on + 0.07 * on * smoothstep(0.6, 1, L.d / hw);
      const gully = track.gullyAt(L.s);
      if (gully > 0.2 && L.d > hw) {
        rock = 0.8;
        dirt = 0.4;
        tone *= 0.72;
      }
    }
    const sum = dirt + litter + turf + rock || 1;
    w[0] = dirt / sum;
    w[1] = litter / sum;
    w[2] = turf / sum;
    w[3] = rock / sum;
    // Bands of darker and paler stone down the canyon walls.
    if (th.desert) {
      const band = track.natural(x, z) + track.fall * z;
      tone *= 1 + 0.2 * Math.sin(band * 0.9) * Math.sin(band * 0.23 + 1) * smoothstep(8, 16, near ? L.d : 16);
    }
    return tone;
  }
}

interface Grid {
  pos: Float32Array;
  nor: Float32Array;
  rgb: Float32Array;
  splat: Float32Array;
}

function makeGrid(count: number): Grid {
  return { pos: new Float32Array(count * 3), nor: new Float32Array(count * 3), rgb: new Float32Array(count * 3), splat: new Float32Array(count * 4) };
}

function toMesh(g: Grid, idx: Uint32Array, mat: THREE.Material): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(g.nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(g.rgb, 3));
  geo.setAttribute('splat', new THREE.BufferAttribute(g.splat, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

function gridIndex(rows: number, cols: number): Uint32Array {
  const idx = new Uint32Array((rows - 1) * (cols - 1) * 6);
  let k = 0;
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      idx[k++] = a;
      idx[k++] = a + cols;
      idx[k++] = a + 1;
      idx[k++] = a + 1;
      idx[k++] = a + cols;
      idx[k++] = a + cols + 1;
    }
  }
  return idx;
}

export class TerrainMeshes {
  readonly group = new THREE.Group();

  constructor(world: World) {
    const theme = world.level.theme;
    const painter = new Painter(world, theme);
    const mat = groundMaterial(theme, false);
    for (const track of world.tracks) this.buildCorridor(world, track, painter, mat);
    for (const pad of this.pads(world)) this.buildClearing(world, pad, painter, mat);
    this.buildFar(world, painter, groundMaterial(theme, true));
  }

  private pads(world: World): Pad[] {
    return world.centre ? [world.centre.top, world.centre.bottom] : [];
  }

  /** The clearings have trails starting and ending inside them, so they get a fine mesh of their own. */
  private buildClearing(world: World, pad: Pad, painter: Painter, mat: THREE.Material): void {
    const step = 0.7;
    const half = pad.r + 7;
    const n = Math.round((2 * half) / step) + 1;
    const g = makeGrid(n * n);
    const w = [0, 0, 0, 0];
    const nor = { x: 0, y: 1, z: 0 };
    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const x = pad.x - half + ix * step;
        const z = pad.z - half + iz * step;
        const i = iz * n + ix;
        // The rim dips under the ground around it.
        const rim = smoothstep(half - 2, half, Math.hypot(x - pad.x, z - pad.z));
        world.normalAt(x, z, nor);
        g.pos.set([x, world.heightAt(x, z) + 0.01 - rim * 0.8, z], i * 3);
        g.nor.set([nor.x, nor.y, nor.z], i * 3);
        const tone = painter.at(x, z, nor.y, true, w);
        g.rgb.set([tone, painter.shade, 0], i * 3);
        g.splat.set(w, i * 4);
      }
    }
    this.group.add(toMesh(g, gridIndex(n, n), mat));
  }

  private buildCorridor(world: World, track: Track, painter: Painter, mat: THREE.Material): void {
    const loc = { s: 0, t: 0, d: 0 };
    const offs = lateralOffsets();
    // A skirt column on each edge hides the seam with the far terrain.
    const W = offs.length + 2;
    const rows = Math.floor((track.sMax - track.sMin) / ROW_STEP) + 1;
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    const w = [0, 0, 0, 0];
    const xs = new Float32Array(rows * W);
    const ys = new Float32Array(rows * W);
    const zs = new Float32Array(rows * W);
    for (let r = 0; r < rows; r++) {
      track.pointAt(track.sMin + r * ROW_STEP, p);
      for (let c = 0; c < W; c++) {
        const t = offs[clamp(c - 1, 0, W - 3)];
        const i = r * W + c;
        xs[i] = p.x + p.tz * t;
        zs[i] = p.z - p.tx * t;
        ys[i] = world.heightAt(xs[i], zs[i]);
        // Corridors overlap; only the nearest trail's mesh may be on top, or they shimmer through each other.
        if (world.centre) {
          const owner = world.nearest(xs[i], zs[i], loc);
          if (owner >= 0 && world.tracks[owner] !== track) ys[i] -= Math.abs(t) > track.widthAt(track.sMin + r * ROW_STEP) ? 0.3 : 0.04;
        }
        if (this.pads(world).some((p) => Math.hypot(xs[i] - p.x, zs[i] - p.z) < p.r + 5)) ys[i] -= 0.35;
      }
    }
    for (let r0 = 0; r0 < rows - 1; r0 += ROWS_PER_CHUNK) {
      const nr = Math.min(rows - 1, r0 + ROWS_PER_CHUNK) - r0 + 1;
      const g = makeGrid(nr * W);
      for (let r = 0; r < nr; r++) {
        for (let c = 0; c < W; c++) {
          const k = (r0 + r) * W + c;
          const n = r * W + c;
          const skirt = c === 0 || c === W - 1;
          g.pos[n * 3] = xs[k];
          g.pos[n * 3 + 1] = skirt ? ys[k] - 2.5 : ys[k];
          g.pos[n * 3 + 2] = zs[k];
          // Normal from the neighbouring vertices of the full-resolution grid.
          const cc = clamp(c, 1, W - 2);
          const row = (r0 + r) * W;
          const a = row + Math.max(1, cc - 1);
          const b = row + Math.min(W - 2, cc + 1);
          const u = Math.max(0, r0 + r - 1) * W + cc;
          const v = Math.min(rows - 1, r0 + r + 1) * W + cc;
          const ax = xs[b] - xs[a];
          const ay = ys[b] - ys[a];
          const az = zs[b] - zs[a];
          const bx = xs[v] - xs[u];
          const by = ys[v] - ys[u];
          const bz = zs[v] - zs[u];
          let nx = by * az - bz * ay;
          let ny = bz * ax - bx * az;
          let nz = bx * ay - by * ax;
          const l = (Math.hypot(nx, ny, nz) || 1) * (ny < 0 ? -1 : 1);
          nx /= l;
          ny /= l;
          nz /= l;
          g.nor[n * 3] = nx;
          g.nor[n * 3 + 1] = ny;
          g.nor[n * 3 + 2] = nz;
          const tone = painter.at(xs[k], zs[k], ny, true, w);
          g.rgb[n * 3] = tone;
          g.rgb[n * 3 + 1] = painter.shade;
          g.splat.set(w, n * 4);
        }
      }
      this.group.add(toMesh(g, gridIndex(nr, W), mat));
    }
  }

  private buildFar(world: World, painter: Painter, mat: THREE.Material): void {
    const track = world.track;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const t of world.tracks) {
      for (let i = 0; i < t.n; i++) {
        minX = Math.min(minX, t.px[i]);
        maxX = Math.max(maxX, t.px[i]);
        minZ = Math.min(minZ, t.pz[i]);
        maxZ = Math.max(maxZ, t.pz[i]);
      }
    }
    const axis = (lo: number, hi: number): number[] => {
      const out: number[] = [];
      for (let v = lo - 110; v <= hi + 110; v += 4) out.push(v);
      let step = 4;
      let a = out[0];
      let b = out[out.length - 1];
      while (step < 260) {
        step *= 1.35;
        a -= step;
        b += step;
        out.unshift(a);
        out.push(b);
      }
      return out;
    };
    const xs = axis(minX, maxX);
    const zs = axis(minZ, maxZ);
    const nx = xs.length;
    const nz = zs.length;
    const g = makeGrid(nx * nz);
    const w = [0, 0, 0, 0];
    const loc = { s: 0, t: 0, d: 0 };
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const x = xs[ix];
        const z = zs[iz];
        const e = 2;
        const dx = track.natural(x + e, z) - track.natural(x - e, z);
        const dz = track.natural(x, z + e) - track.natural(x, z - e);
        const l = Math.hypot(dx, 2 * e, dz);
        let y = track.natural(x, z) - 0.06;
        // Tuck the coarse mesh under the detailed corridor.
        if (world.nearest(x, z, loc) >= 0) y -= 4 * (1 - smoothstep(8.5, 12, loc.d));
        // Beyond the end of a trail there is no corridor to hide under.
        const ground = world.centre ? this.pads(world).some((p) => Math.hypot(x - p.x, z - p.z) < p.r + 7) : false;
        if (ground) y = track.natural(x, z) - 1.2;
        const n = iz * nx + ix;
        g.pos.set([x, y, z], n * 3);
        g.nor.set([-dx / l, (2 * e) / l, -dz / l], n * 3);
        const tone = painter.at(x, z, (2 * e) / l, false, w);
        g.rgb.set([tone, painter.shade, 0], n * 3);
        g.splat.set(w, n * 4);
      }
    }
    this.group.add(toMesh(g, gridIndex(nz, nx), mat));
  }
}
