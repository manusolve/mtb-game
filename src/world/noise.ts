/** Deterministic value noise and helpers (no dependencies, usable in Node and the browser). */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in [-1, 1]. */
export function vnoise(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return (a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz) * 2 - 1;
}

export function fbm(x: number, z: number, octaves: number, seed: number): number {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(x, z, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    x = x * 2.03 + 11.7;
    z = z * 2.03 - 5.3;
  }
  return sum / norm;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Stones bedded in the trail: one flattened dome per jittered cell. Returns 0..~1.
 * The same field shapes the physics surface and the visible mesh.
 */
export function stoneField(x: number, z: number, cell: number, seed: number): number {
  const gx = x / cell;
  const gz = z / cell;
  const ix = Math.floor(gx);
  const iz = Math.floor(gz);
  let h = 0;
  for (let a = -1; a <= 1; a++) {
    for (let b = -1; b <= 1; b++) {
      const cx = ix + a;
      const cz = iz + b;
      const size = hash2(cx, cz, seed + 3);
      if (size < 0.3) continue;
      const dx = gx - (cx + 0.2 + 0.6 * hash2(cx, cz, seed));
      const dz = gz - (cz + 0.2 + 0.6 * hash2(cx, cz, seed + 1));
      // Stretch each stone in its own direction.
      const t = hash2(cx, cz, seed + 2) * Math.PI;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const u = (dx * c + dz * s) / (0.36 + 0.3 * size);
      const v = (-dx * s + dz * c) / (0.26 + 0.24 * size);
      const q = u * u + v * v;
      if (q < 1) h = Math.max(h, (0.35 + 0.65 * size) * Math.min(1, 1.75 * (1 - q)) * (0.92 + 0.3 * u + 0.12 * v));
    }
  }
  return h;
}

/** Roots snaking across the trail: ridges along the zero crossings of warped noise. */
export function rootField(x: number, z: number, seed: number): number {
  const wx = x + 0.5 * vnoise(x * 0.8, z * 0.8, seed + 5);
  const wz = z + 0.5 * vnoise(x * 0.8 + 9, z * 0.8, seed + 6);
  const a = Math.abs(vnoise(wx * 0.42, wz * 0.75, seed));
  const b = Math.abs(vnoise(wx * 0.6 + 4, wz * 0.5 - 7, seed + 1));
  const ra = 1 - smoothstep(0, 0.17, a);
  const rb = 0.7 * (1 - smoothstep(0, 0.14, b));
  return Math.max(ra, rb);
}
