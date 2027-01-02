import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Theme } from '../world/levels';
import { mulberry32, vnoise } from '../world/noise';
import type { Tree, World } from '../world/world';
import { Painter } from './terrain';
import { boughTexture, fernTexture, grassTexture, groundTextures, leafTexture } from './textures';

/** Shared clock for everything that moves in the wind. */
export const windTime = { value: 0 };

type Rnd = () => number;

/** Foliage cards: no normal flip on back faces, a little light through the leaf, wind sway. */
function foliageMaterial(map: THREE.Texture, sway: number, alphaTest: number, billboard = false): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ map, alphaTest, side: THREE.DoubleSide, vertexColors: true, roughness: 0.9, alphaToCoverage: true });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = windTime;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uTime;').replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
      {
        vec3 o = instanceMatrix[3].xyz;
        float k = ${sway.toFixed(3)} * color.g * smoothstep(0.0, 1.0, position.y);
        float gust = 0.6 + 0.4 * sin(uTime * 0.5 + o.x * 0.05 + o.z * 0.03);
        transformed.x += k * gust * sin(uTime * 2.1 + o.x + position.y * 0.6 + position.z);
        transformed.z += k * gust * cos(uTime * 1.7 + o.z + position.y * 0.5 + position.x);
      }
      #endif`,
    );
    if (billboard) {
      // Turn each card about its trunk to face the camera.
      sh.vertexShader = sh.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          `mat3 card = mat3(instanceMatrix);
          vec2 toCam = normalize(cameraPosition.xz - instanceMatrix[3].xz);
          vec3 side = vec3(toCam.y, 0.0, -toCam.x);
          vec3 objectNormal = transpose(card) * normalize(side * normal.x + vec3(0.0, normal.y, 0.0) + vec3(toCam.x, 0.0, toCam.y) * normal.z);`,
        )
        .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = inverse(card) * (side * position.x * length(card[0]) + vec3(0.0, position.y * length(card[1]), 0.0));');
    }
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'))
      .replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        {
          float through = pow(max(dot(normalize(vViewPosition), -directionalLights[0].direction), 0.0), 3.0);
          reflectedLight.directDiffuse += directLight.color * diffuseColor.rgb * vec3(1.1, 1.0, 0.5) * through * 0.55;
        }
        #endif
        // Leaves right in front of the lens thin out so they never hide the rider.
        if (vViewPosition.z < 3.2 && fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.99, 78.23))) * 43758.5) > smoothstep(0.9, 3.2, vViewPosition.z)) discard;
        reflectedLight.indirectSpecular *= 0.15;
        reflectedLight.directSpecular *= 0.4;`,
      );
  };
  mat.customProgramCacheKey = () => `foliage${sway}${billboard}`;
  return mat;
}

/** A bent card from the origin along +Z, with the texture's root at the origin. */
function bough(len: number, width: number, droop: number, shade: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(width, len, 1, 2);
  g.rotateX(Math.PI / 2);
  g.translate(0, 0, len / 2);
  const p = g.getAttribute('position');
  const uv = g.getAttribute('uv');
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const t = p.getZ(i) / len;
    uv.setY(i, t);
    p.setY(i, p.getY(i) - droop * len * t * t);
    // Dark near the trunk, bright at the tips.
    const k = shade * (0.42 + 0.68 * t);
    col.set([k, k, k], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function setOutwardNormals(g: THREE.BufferGeometry, lift: number): void {
  const p = g.getAttribute('position');
  const n = g.getAttribute('normal');
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), 0, p.getZ(i));
    const r = v.length();
    if (r > 1e-3) v.divideScalar(r);
    v.y = lift;
    v.normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
}

interface TreeModel {
  wood: THREE.BufferGeometry;
  leaves: THREE.BufferGeometry;
  height: number;
  width: number;
}

function trunkGeometry(h: number, r: number, sides: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(r * 0.12, r, h, sides, 5, true);
  g.translate(0, h / 2, 0);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    // Root flare.
    const y = p.getY(i);
    const f = 1 + 0.7 * Math.exp(-y * 2.6);
    p.setXYZ(i, p.getX(i) * f, y - 0.25, p.getZ(i) * f);
  }
  const uv = g.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2, uv.getY(i) * h * 0.5);
  g.computeVertexNormals();
  return g;
}

function spruce(rnd: Rnd): TreeModel {
  const H = 15;
  const parts: THREE.BufferGeometry[] = [];
  let y = 1.5;
  while (y < H - 0.5) {
    const t = y / H;
    const len = 3.0 * (1 - t) ** 0.8 + 0.3;
    const n = t > 0.85 ? 4 : 7;
    const start = rnd() * 6.3;
    for (let i = 0; i < n; i++) {
      const l = len * (0.75 + rnd() * 0.4);
      const g = bough(l, l * 0.82, 0.2 - 0.25 * t, 0.7 + 0.3 * t + rnd() * 0.15);
      g.rotateZ((rnd() - 0.5) * 1.1);
      g.rotateX(0.32 - 0.95 * t * t + (rnd() - 0.5) * 0.22);
      g.rotateY(start + (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.5);
      g.translate(0, y + (rnd() - 0.5) * 0.35, 0);
      parts.push(g);
    }
    y += 0.42 + 0.42 * (1 - t);
  }
  for (let i = 0; i < 3; i++) {
    const g = bough(1.1, 0.5, 0, 1);
    g.rotateX(-Math.PI / 2);
    g.rotateY((i * Math.PI) / 3);
    g.translate(0, H - 0.95, 0);
    parts.push(g);
  }
  const leaves = mergeGeometries(parts)!;
  setOutwardNormals(leaves, 0.75);
  return { wood: trunkGeometry(H, 0.21, 8), leaves, height: H + 0.4, width: 6.6 };
}

function pine(rnd: Rnd): TreeModel {
  const H = 18;
  const parts: THREE.BufferGeometry[] = [];
  const wood: THREE.BufferGeometry[] = [trunkGeometry(H, 0.2, 8)];
  let y = 7.5;
  while (y < H - 0.4) {
    const t = (y - 7.5) / (H - 7.5);
    const len = 2.7 * Math.sqrt(Math.max(0, 1 - t * t)) * (0.55 + 0.45 * Math.min(1, t * 4)) + 0.4;
    const n = 6;
    const start = rnd() * 6.3;
    for (let i = 0; i < n; i++) {
      if (rnd() < 0.16) continue;
      const l = len * (0.65 + rnd() * 0.6);
      const a = start + (i / n) * Math.PI * 2 + (rnd() - 0.5) * 0.7;
      const pitch = -0.1 - 0.5 * t + (rnd() - 0.5) * 0.35;
      for (const roll of [rnd() * 0.8, 1.3 + rnd() * 0.5]) {
        const g = bough(l, l * 0.85, 0.05, 0.75 + 0.3 * t + rnd() * 0.15);
        g.rotateZ(roll);
        g.rotateX(pitch);
        g.rotateY(a);
        g.translate(0, y, 0);
        parts.push(g);
      }
    }
    y += 0.75;
  }
  // Snapped-off dead limbs up the bare trunk.
  for (let i = 0; i < 9; i++) {
    const l = 0.4 + rnd() * 1.0;
    const g = new THREE.CylinderGeometry(0.008, 0.024, l, 4, 5, true);
    g.translate(0, l / 2, 0);
    g.rotateX(1.35 + rnd() * 0.4);
    g.rotateY(rnd() * 6.3);
    g.translate(0, 2.2 + rnd() * 5.5, 0);
    wood.push(g);
  }
  const leaves = mergeGeometries(parts)!;
  setOutwardNormals(leaves, 0.8);
  return { wood: mergeGeometries(wood)!, leaves, height: H + 0.4, width: 6.8 };
}

/** Slender white trunk and an open, rounded crown of small leaves. */
function birch(rnd: Rnd): TreeModel {
  const H = 11;
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 90; i++) {
    // Clumps through an egg-shaped crown, denser towards the outside.
    const a = rnd() * Math.PI * 2;
    const up = rnd() * 2 - 1;
    const r = Math.sqrt(1 - up * up) * 2.5 * (0.45 + 0.55 * Math.sqrt(rnd()));
    const l = 0.9 + rnd() * 0.7;
    const g = bough(l, l, 0.15, 0.85 + rnd() * 0.3);
    g.rotateZ((rnd() - 0.5) * 2);
    g.rotateX((rnd() - 0.5) * 1.2);
    g.rotateY(a);
    g.translate(Math.sin(a) * r * 0.75, H * 0.68 + up * 3.1, Math.cos(a) * r * 0.75);
    parts.push(g);
  }
  const leaves = mergeGeometries(parts)!;
  setOutwardNormals(leaves, 0.8);
  return { wood: trunkGeometry(H * 0.85, 0.13, 7), leaves, height: H + 0.4, width: 6 };
}

/** A few small blooms on stalks. */
function flowerTuft(rnd: Rnd): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const paint = (g: THREE.BufferGeometry, r: number, gr: number, b: number): THREE.BufferGeometry => {
    const n = g.getAttribute('position').count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) col.set([r, gr, b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  };
  for (let i = 0; i < 7; i++) {
    const x = (rnd() - 0.5) * 0.5;
    const z = (rnd() - 0.5) * 0.5;
    const h = 0.12 + rnd() * 0.22;
    const stalk = new THREE.PlaneGeometry(0.008, h);
    stalk.translate(x, h / 2, z);
    parts.push(paint(stalk, 0.12, 0.22, 0.06));
    const head = new THREE.CircleGeometry(0.022 + rnd() * 0.016, 6);
    head.rotateX(-Math.PI / 2 + (rnd() - 0.5) * 0.6);
    head.translate(x, h, z);
    parts.push(paint(head, 1, 1, 1));
  }
  return mergeGeometries(parts)!;
}

/** Render a tree side-on into a texture for use at a distance. */
function bakeImpostor(renderer: THREE.WebGLRenderer, model: TreeModel, leafMap: THREE.Texture): THREE.Texture {
  const rt = new THREE.WebGLRenderTarget(256, 512, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
  const scene = new THREE.Scene();
  const leaf = new THREE.MeshBasicMaterial({ map: leafMap, alphaTest: 0.35, side: THREE.DoubleSide, vertexColors: true });
  const wood = new THREE.MeshBasicMaterial({ color: 0x4d4238 });
  scene.add(new THREE.Mesh(model.leaves, leaf), new THREE.Mesh(model.wood, wood));
  const w = model.width / 2;
  const cam = new THREE.OrthographicCamera(-w, w, model.height, 0, 0.1, 40);
  cam.position.set(0, 0, 20);
  const clear = renderer.getClearColor(new THREE.Color());
  const alpha = renderer.getClearAlpha();
  renderer.setClearColor(0x1d2a15, 0);
  renderer.setRenderTarget(rt);
  renderer.clear();
  renderer.render(scene, cam);
  renderer.setRenderTarget(null);
  renderer.setClearColor(clear, alpha);
  leaf.dispose();
  wood.dispose();
  return rt.texture;
}

function impostorGeometry(model: TreeModel): THREE.BufferGeometry {
    const g = new THREE.PlaneGeometry(model.width, model.height, 2, 1);
    g.translate(0, model.height / 2, 0);
    const n = g.getAttribute('normal');
    const p = g.getAttribute('position');
    for (let i = 0; i < n.count; i++) {
      const v = new THREE.Vector3((p.getX(i) / model.width) * 1.6, 0.75, 0.45).normalize();
      n.setXYZ(i, v.x, v.y, v.z);
    }
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3).fill(1), 3));
    return g;
}

interface Lod {
  x: number;
  z: number;
  near: THREE.Object3D[];
  far: THREE.Object3D[];
}

interface Cull {
  x: number;
  z: number;
  range: number;
  mesh: THREE.Object3D;
}

const TREE_BUCKET = 36;
const GRASS_BUCKET = 18;
const BLOOMS = [0xf6f3e8, 0xf4cf3a, 0x9b6fd0, 0xe88aa8, 0x6f8fe0];

/** Forest, ferns and grass, with distance-based detail switching. */
export class Vegetation {
  readonly group = new THREE.Group();
  private lods: Lod[] = [];
  private culls: Cull[] = [];

  constructor(renderer: THREE.WebGLRenderer, world: World) {
    const theme = world.level.theme;
    this.buildTrees(renderer, world, theme);
    this.buildUndergrowth(world, theme);
  }

  private buildTrees(renderer: THREE.WebGLRenderer, world: World, theme: Theme): void {
    const leafMap = boughTexture();
    const broadLeaf = leafTexture();
    const models = [spruce(mulberry32(7)), pine(mulberry32(8)), birch(mulberry32(9))];
    const maps = [leafMap, leafMap, broadLeaf];
    const leafMats = [foliageMaterial(leafMap, 0.05, 0.5), foliageMaterial(broadLeaf, 0.08, 0.45)];
    const woodMat = new THREE.MeshStandardMaterial({ map: groundTextures().bark, roughness: 0.95, color: 0xa89a8c });
    const birchBark = new THREE.MeshStandardMaterial({ map: groundTextures().bark, roughness: 0.8, color: 0xe8e4da, emissive: 0x2a2a28 });
    const far = models.map((m, i) => ({ geo: impostorGeometry(m), mat: foliageMaterial(bakeImpostor(renderer, m, maps[i]), 0, 0.4, true) }));

    const a = new THREE.Color(theme.foliage[0]);
    const b = new THREE.Color(theme.foliage[1]);
    const c = new THREE.Color();
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const instanced = (geo: THREE.BufferGeometry, mat: THREE.Material, list: Tree[], tint: boolean): THREE.InstancedMesh => {
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((t, i) => {
        q.setFromEuler(e.set((t.tint - 0.5) * 0.07, t.rot, (((t.tint * 7) % 1) - 0.5) * 0.07));
        const w = t.scale * (0.85 + 0.3 * ((t.tint * 13) % 1));
        m.compose(new THREE.Vector3(t.x, t.y, t.z), q, new THREE.Vector3(w, t.scale, w));
        mesh.setMatrixAt(i, m);
        if (tint) mesh.setColorAt(i, c.copy(a).lerp(b, t.tint * t.tint));
      });
      mesh.computeBoundingSphere();
      this.group.add(mesh);
      return mesh;
    };

    const buckets = new Map<string, Tree[]>();
    for (const t of world.trees) {
      // By patch of ground, so the level of detail follows the camera whichever trail planted the tree.
      const k = `${Math.floor(t.x / TREE_BUCKET)},${Math.floor(t.z / TREE_BUCKET)},${t.near ? 0 : 1}`;
      const list = buckets.get(k);
      if (list) list.push(t);
      else buckets.set(k, [t]);
    }
    for (const [key, all] of buckets) {
      const [cx, cz, far_] = key.split(',').map(Number);
      const near = far_ === 0;
      const lod: Lod = { x: (cx + 0.5) * TREE_BUCKET, z: (cz + 0.5) * TREE_BUCKET, near: [], far: [] };
      models.forEach((model, sp) => {
        const list = all.filter((t) => t.species === sp);
        if (!list.length) return;
        const imp = instanced(far[sp].geo, far[sp].mat, list, true);
        if (!near) return;
        lod.far.push(imp);
        const leaves = instanced(model.leaves, leafMats[sp === 2 ? 1 : 0], list, true);
        const wood = instanced(model.wood, sp === 2 ? birchBark : woodMat, list, false);
        for (const o of [leaves, wood]) {
          o.castShadow = o.receiveShadow = true;
          lod.near.push(o);
        }
      });
      if (near) this.lods.push(lod);
    }
  }

  private buildUndergrowth(world: World, theme: Theme): void {
    const painter = new Painter(world, theme);
    const rnd = mulberry32(world.level.seed * 31 + 5);
    const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
    const w = [0, 0, 0, 0];

    const card = (width: number, height: number, tiltX: number, yaw: number): THREE.BufferGeometry => {
      const g = new THREE.PlaneGeometry(width, height, 1, 1);
      g.translate(0, height / 2 - 0.02, 0);
      const pos = g.getAttribute('position');
      const n = g.getAttribute('normal');
      const col = new Float32Array(pos.count * 3);
      for (let i = 0; i < pos.count; i++) {
        const k = pos.getY(i) > 0.05 ? 1.05 : 0.5;
        col.set([k, k, k], i * 3);
        n.setXYZ(i, 0, 1, 0);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      const nor = n.clone();
      g.rotateX(tiltX);
      g.rotateY(yaw);
      g.setAttribute('normal', nor);
      return g;
    };
    const tuft = mergeGeometries([0, 1, 2].map((i) => card(0.95, 0.42, 0.12, (i * Math.PI) / 3)))!;
    const fern = mergeGeometries(Array.from({ length: 8 }, (_, i) => card(0.34, 0.85, 0.75 + (i % 3) * 0.14, (i / 8) * Math.PI * 2)))!;
    const bloom = flowerTuft(mulberry32(17));
    const bloomMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.8 });
    const grassMat = foliageMaterial(grassTexture(), 0.09, 0.3);
    const fernMat = foliageMaterial(fernTexture(), 0.03, 0.4);
    const bush = mergeGeometries([
      ...[0, 1, 2, 3].map((i) => card(1.1, 0.95, 0.28, (i * Math.PI) / 4 + (i % 2) * Math.PI)),
      card(0.9, 0.7, 1.15, 0.4),
      card(0.9, 0.7, 1.15, 3.5),
    ])!;
    const bushMat = foliageMaterial(leafTexture(), 0.04, 0.35);
    const scrubA = new THREE.Color(theme.scrub[0]);
    const scrubB = new THREE.Color(theme.scrub[1]);
    const tint = new THREE.Color(theme.grassTint);
    const dry = new THREE.Color(0xe2c98c);

    interface Item {
      m: THREE.Matrix4;
      c: THREE.Color;
    }
    const q = new THREE.Quaternion();
    const qn = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const nv = new THREE.Vector3();
    const n = { x: 0, y: 1, z: 0 };
    const item = (x: number, y: number, z: number, scale: number, c: THREE.Color): Item => {
      world.normalAt(x, z, n);
      qn.setFromUnitVectors(up, nv.set(n.x, n.y, n.z).lerp(up, 0.3).normalize());
      q.setFromAxisAngle(up, rnd() * 6.3).premultiply(qn);
      return { m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(scale, scale * (0.75 + rnd() * 0.6), scale)), c };
    };
    // A trail centre has several times the trail, so each metre of it is planted more thinly.
    const dense = world.centre ? 0.45 : 1;
    for (const track of world.tracks) for (let s0 = track.sMin; s0 < track.sMax - 1; s0 += GRASS_BUCKET) {
      const grass: Item[] = [];
      const ferns: Item[] = [];
      const flowers: Item[] = [];
      const bushes: Item[] = [];
      const thicket: Item[] = [];
      for (let i = 0; i < 2300 * dense; i++) {
        const s = s0 + rnd() * GRASS_BUCKET;
        const u = rnd();
        const hw = track.widthAt(s);
        const t = (rnd() < 0.5 ? -1 : 1) * (hw + 0.12 + 10.5 * u * (0.3 + 0.7 * u));
        track.pointAt(s, p);
        const x = p.x + p.tz * t;
        const z = p.z - p.tx * t;
        const y = world.heightAt(x, z);
        if (track.gullyAt(s) > 0.1 && Math.abs(t) < hw + 1.5) continue;
        if (world.centre && !world.clear(x, z, 0.2, track)) continue;
        painter.at(x, z, 1, true, w);
        if (rnd() < w[2] * 1.7 - 0.08) {
          const edge = Math.min(1, 0.45 + (Math.abs(t) - hw) * 0.4);
          grass.push(item(x, y, z, (0.6 + rnd() * 0.75) * edge, tint.clone().lerp(dry, rnd() * rnd() * 0.8).multiplyScalar(0.75 + rnd() * 0.45)));
          // Wildflowers in drifts through the more open grass.
          const drift = vnoise(x / 9, z / 9, 141);
          if (!theme.desert && drift > 0.15 && rnd() < 0.3) flowers.push(item(x, y, z, 0.7 + rnd() * 0.6, new THREE.Color(BLOOMS[Math.floor(Math.abs(vnoise(x / 23, z / 23, 142)) * 12) % BLOOMS.length])));
        } else if (i % 4 === 0 && track.forestAt(s) > 0.35 && Math.abs(t) > hw + 0.8 && rnd() < theme.grassiness * 0.9) {
          ferns.push(item(x, y, z, 0.65 + rnd() * 0.8, new THREE.Color().setScalar(0.75 + rnd() * 0.4)));
        }
      }
      // Bushes: low ones hugging the trail, a deep thicket behind them.
      const bushy = world.level.theme.desert ? 0.12 : 1;
      for (let i = 0; i < 330 * dense * bushy; i++) {
        const close = i < 120 * dense * bushy;
        const s = s0 + rnd() * GRASS_BUCKET;
        const hw = track.widthAt(s);
        const out = close ? 0.9 + rnd() * 5 : 4.5 + rnd() ** 1.4 * 34;
        const t = (rnd() < 0.5 ? -1 : 1) * (hw + out);
        track.pointAt(s, p);
        const x = p.x + p.tz * t;
        const z = p.z - p.tx * t;
        if (track.gullyAt(s) > 0.1 && out < 2) continue;
        if (vnoise(x / 7, z / 7, 131) + rnd() * 0.5 < 0.1) continue;
        if (track.distanceBrute(x, z) < hw + 0.8) continue;
        if (world.centre && !world.clear(x, z, 0.8, track)) continue;
        const scale = close ? 0.3 + Math.min(0.6, out * 0.12) * (0.5 + rnd()) : 0.8 + rnd() * 1.2;
        const c = scrubA.clone().lerp(scrubB, Math.max(0, Math.min(1, 0.5 + 1.4 * vnoise(x / 11, z / 11, 133)))).multiplyScalar(0.8 + rnd() * 0.45);
        (close ? bushes : thicket).push(item(x, world.heightAt(x, z) - 0.06, z, scale, c));
      }
      track.pointAt(s0 + GRASS_BUCKET / 2, p);
      for (const [list, geo, mat, range] of [
        [grass, tuft, grassMat, 70],
        [ferns, fern, fernMat, 90],
        [flowers, bloom, bloomMat, 55],
        [bushes, bush, bushMat, 90],
        [thicket, bush, bushMat, 150],
      ] as const) {
        if (!list.length) continue;
        const mesh = new THREE.InstancedMesh(geo, mat, list.length);
        list.forEach((it, i) => {
          mesh.setMatrixAt(i, it.m);
          mesh.setColorAt(i, it.c);
        });
        mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        this.group.add(mesh);
        this.culls.push({ x: p.x, z: p.z, range, mesh });
      }
    }
  }

  update(camera: THREE.Vector3, detail: number): void {
    for (const l of this.lods) {
      const near = Math.hypot(l.x - camera.x, l.z - camera.z) < 66 * detail;
      for (const o of l.near) o.visible = near;
      for (const o of l.far) o.visible = !near;
    }
    for (const c of this.culls) c.mesh.visible = Math.hypot(c.x - camera.x, c.z - camera.z) < c.range * detail;
  }
}
