import * as THREE from 'three';
import { fbm, vnoise } from '../world/noise';

/** Tiling tangent-space normal map from a height function over the unit square (heights in pixels). */
function normalMap(size: number, height: (u: number, v: number) => number): THREE.DataTexture {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x / size, y / size);
  const data = new Uint8Array(size * size * 4);
  const at = (x: number, y: number): number => h[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * 0.5;
      const dy = (at(x, y + 1) - at(x, y - 1)) * 0.5;
      const l = Math.hypot(dx, dy, 1);
      data.set([127.5 - (127.5 * dx) / l, 127.5 - (127.5 * dy) / l, 127.5 + 127.5 / l, 255], (y * size + x) * 4);
    }
  }
  const t = new THREE.DataTexture(data, size, size);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

const cache = new Map<string, THREE.DataTexture>();

function cached(key: string, repeat: [number, number], make: () => THREE.DataTexture): THREE.DataTexture {
  const id = `${key}:${repeat[0]},${repeat[1]}`;
  let t = cache.get(id);
  if (!t) {
    t = make();
    t.repeat.set(...repeat);
    cache.set(id, t);
  }
  return t;
}

/** Noise that wraps at the edges of the unit square. */
function tiled(u: number, v: number, f: number, seed: number): number {
  const n = (a: number, b: number): number => vnoise(a * f, b * f, seed);
  return (n(u, v) * (1 - u) + n(u - 1, v) * u) * (1 - v) + (n(u, v - 1) * (1 - u) + n(u - 1, v - 1) * u) * v;
}

/** Knitted jersey cloth. */
export const weave = (rx: number, ry: number): THREE.DataTexture =>
  cached('weave', [rx, ry], () => normalMap(128, (u, v) => 0.55 * Math.sin(u * Math.PI * 64) * Math.sin(v * Math.PI * 64) + 0.5 * tiled(u, v, 24, 3)));

/** Fine pebbled grain: rubber, grips, saddle cover, leather. */
export const grain = (rx: number, ry: number): THREE.DataTexture => cached('grain', [rx, ry], () => normalMap(128, (u, v) => 1.4 * tiled(u, v, 40, 7) + 0.7 * tiled(u, v, 80, 9)));

/** The faint ripple of sprayed lacquer. */
export const orangePeel = (rx: number, ry: number): THREE.DataTexture => cached('peel', [rx, ry], () => normalMap(128, (u, v) => 0.35 * tiled(u, v, 18, 11)));

/** Skin pores and muscle unevenness. */
export const pores = (rx: number, ry: number): THREE.DataTexture => cached('pores', [rx, ry], () => normalMap(128, (u, v) => 0.6 * tiled(u, v, 48, 13) + 0.5 * fbm(u * 8, v * 8, 2, 5)));
