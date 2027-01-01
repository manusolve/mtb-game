import * as THREE from 'three';
import { clamp, mulberry32 } from '../world/noise';

/** Procedural, tileable material textures. RGB is albedo, alpha is height for bump and blending. */

const SIZE = 512;

type Rnd = () => number;

/** Periodic value noise: tiles exactly every `period` cells. */
function periodic(period: number, rnd: Rnd): (u: number, v: number) => number {
  const g = new Float32Array(period * period);
  for (let i = 0; i < g.length; i++) g[i] = rnd() * 2 - 1;
  return (u, v) => {
    const x = u * period;
    const y = v * period;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let fx = x - ix;
    let fy = y - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const x0 = ((ix % period) + period) % period;
    const y0 = ((iy % period) + period) % period;
    const x1 = (x0 + 1) % period;
    const y1 = (y0 + 1) % period;
    const a = g[y0 * period + x0];
    const b = g[y0 * period + x1];
    const c = g[y1 * period + x0];
    const d = g[y1 * period + x1];
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
}

function fractal(start: number, octaves: number, rnd: Rnd): (u: number, v: number) => number {
  const layers = Array.from({ length: octaves }, (_, i) => periodic(start << i, rnd));
  return (u, v) => {
    let sum = 0;
    let amp = 0.5;
    for (const l of layers) {
      sum += amp * l(u, v);
      amp *= 0.55;
    }
    return sum;
  };
}

class Canvas {
  readonly canvas = document.createElement('canvas');
  readonly ctx: CanvasRenderingContext2D;
  constructor(readonly size = SIZE) {
    this.canvas.width = this.canvas.height = size;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;
  }
  /** Draw something that may hang over the edge so that it wraps round. */
  wrap(x: number, y: number, r: number, draw: (ctx: CanvasRenderingContext2D) => void): void {
    const S = this.size;
    for (const ox of [-S, 0, S]) {
      for (const oy of [-S, 0, S]) {
        if (x + ox < -r || x + ox > S + r || y + oy < -r || y + oy > S + r) continue;
        this.ctx.save();
        this.ctx.translate(x + ox, y + oy);
        draw(this.ctx);
        this.ctx.restore();
      }
    }
  }
}

type PixelFn = (u: number, v: number, out: number[]) => void;

function pixels(c: Canvas, fn: PixelFn): void {
  const S = c.size;
  const img = c.ctx.createImageData(S, S);
  const o = [0, 0, 0];
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      fn(x / S, y / S, o);
      const i = (y * S + x) * 4;
      img.data[i] = clamp(o[0], 0, 255);
      img.data[i + 1] = clamp(o[1], 0, 255);
      img.data[i + 2] = clamp(o[2], 0, 255);
      img.data[i + 3] = 255;
    }
  }
  c.ctx.putImageData(img, 0, 0);
}

/** Packs luminance (or a supplied height) into alpha as a DataTexture, avoiding premultiplication. */
function finish(c: Canvas, height?: Float32Array): THREE.DataTexture {
  const S = c.size;
  const src = c.ctx.getImageData(0, 0, S, S).data;
  const data = new Uint8Array(S * S * 4);
  for (let i = 0; i < S * S; i++) {
    const j = i * 4;
    data[j] = src[j];
    data[j + 1] = src[j + 1];
    data[j + 2] = src[j + 2];
    data[j + 3] = height ? clamp(height[i] * 255, 0, 255) : clamp((src[j] * 0.35 + src[j + 1] * 0.5 + src[j + 2] * 0.15) * 1.5, 0, 255);
  }
  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** Packed earth: fine grain, scattered grit and a few embedded pebbles. */
function dirt(): THREE.DataTexture {
  const rnd = mulberry32(101);
  const c = new Canvas();
  const big = fractal(4, 4, rnd);
  const fine = fractal(48, 3, rnd);
  pixels(c, (u, v, o) => {
    const b = big(u, v);
    const g = 128 + 46 * b + 52 * fine(u, v) + (rnd() - 0.5) * 20;
    o[0] = g * 1.08;
    o[1] = g * 0.98 + 2;
    o[2] = g * 0.88 + 4;
  });
  for (let i = 0; i < 900; i++) {
    const r = 1 + rnd() ** 4 * 8;
    const l = 105 + rnd() * 75;
    const rot = rnd() * 6.3;
    const q = 0.6 + rnd() * 0.4;
    c.wrap(rnd() * SIZE, rnd() * SIZE, r + 4, (x) => {
      x.rotate(rot);
      x.fillStyle = 'rgba(38,28,20,0.45)';
      x.beginPath();
      x.ellipse(0.8, 1.1, r * 1.12, r * q * 1.15, 0, 0, 7);
      x.fill();
      x.fillStyle = `rgb(${l * 1.04},${l},${l * 0.93})`;
      x.beginPath();
      x.ellipse(0, 0, r, r * q, 0, 0, 7);
      x.fill();
      x.fillStyle = 'rgba(255,250,240,0.16)';
      x.beginPath();
      x.ellipse(-r * 0.2, -r * 0.2, r * 0.6, r * q * 0.5, 0, 0, 7);
      x.fill();
    });
  }
  return finish(c);
}

/** Forest floor: needles, twigs, dead leaves and moss over dark humus. */
function litter(): THREE.DataTexture {
  const rnd = mulberry32(202);
  const c = new Canvas();
  const n = fractal(5, 5, rnd);
  pixels(c, (u, v, o) => {
    const k = 58 + 42 * n(u, v) + (rnd() - 0.5) * 14;
    o[0] = k * 1.1;
    o[1] = k * 0.92;
    o[2] = k * 0.7;
  });
  const hues = [
    [128, 88, 52],
    [156, 112, 68],
    [104, 72, 44],
    [172, 134, 90],
    [84, 62, 42],
  ];
  for (let i = 0; i < 9000; i++) {
    const h = hues[Math.floor(rnd() * hues.length)];
    const len = 6 + rnd() * 15;
    const a = rnd() * 6.3;
    const k = 0.5 + (0.65 * i) / 9000;
    c.wrap(rnd() * SIZE, rnd() * SIZE, 22, (x) => {
      x.rotate(a);
      x.strokeStyle = `rgb(${h[0] * k},${h[1] * k},${h[2] * k})`;
      x.lineWidth = 0.7 + rnd() * 0.8;
      x.beginPath();
      x.moveTo(-len / 2, 0);
      x.quadraticCurveTo(0, (rnd() - 0.5) * 5, len / 2, 0);
      x.stroke();
    });
  }
  for (let i = 0; i < 120; i++) {
    const h = hues[Math.floor(rnd() * hues.length)];
    const r = 4 + rnd() * 7;
    const a = rnd() * 6.3;
    const k = 0.7 + rnd() * 0.5;
    c.wrap(rnd() * SIZE, rnd() * SIZE, 16, (x) => {
      x.rotate(a);
      x.fillStyle = 'rgba(15,10,6,0.45)';
      x.beginPath();
      x.ellipse(1.5, 2, r, r * 0.5, 0, 0, 7);
      x.fill();
      x.fillStyle = `rgb(${h[0] * k},${h[1] * k},${h[2] * k})`;
      x.beginPath();
      x.moveTo(-r, 0);
      x.quadraticCurveTo(0, -r * 0.9, r, 0);
      x.quadraticCurveTo(0, r * 0.9, -r, 0);
      x.fill();
    });
  }
  return finish(c);
}

/** Short grass and moss seen from above. */
function turf(): THREE.DataTexture {
  const rnd = mulberry32(303);
  const c = new Canvas();
  const n = fractal(4, 5, rnd);
  pixels(c, (u, v, o) => {
    const k = 62 + 40 * n(u, v);
    o[0] = k * 0.86;
    o[1] = k;
    o[2] = k * 0.5;
  });
  for (let i = 0; i < 15000; i++) {
    const len = 5 + rnd() * 13;
    const a = rnd() * 6.3;
    const k = 0.45 + (0.75 * i) / 15000;
    const dry = rnd() < 0.22;
    c.wrap(rnd() * SIZE, rnd() * SIZE, 20, (x) => {
      x.rotate(a);
      const g = 110 + rnd() * 45;
      x.strokeStyle = dry ? `rgb(${150 * k},${132 * k},${82 * k})` : `rgb(${g * 0.78 * k},${g * k},${g * 0.42 * k})`;
      x.lineWidth = 0.8 + rnd();
      x.beginPath();
      x.moveTo(0, 0);
      x.quadraticCurveTo(len * 0.5, (rnd() - 0.5) * 6, len, (rnd() - 0.5) * 6);
      x.stroke();
    });
  }
  return finish(c);
}

/** Weathered stone: layered noise, cracks and lichen. */
function rock(): THREE.DataTexture {
  const rnd = mulberry32(404);
  const c = new Canvas();
  const n = fractal(3, 6, rnd);
  const crack = fractal(5, 4, rnd);
  const lichen = fractal(9, 4, rnd);
  const h = new Float32Array(SIZE * SIZE);
  let i = 0;
  pixels(c, (u, v, o) => {
    const b = n(u, v);
    const k = Math.min(1, 0.45 + Math.abs(crack(u, v)) * 26);
    const l = 132 + 96 * b + 30 * lichen(v, u) + (rnd() - 0.5) * 16;
    const g = l * (0.5 + 0.5 * k);
    const moss = clamp((lichen(u, v) - 0.17) * 6, 0, 1);
    o[0] = g + (150 - g) * moss * 0.4;
    o[1] = g * 0.99 + (154 - g) * moss * 0.42;
    o[2] = g * 0.97 + (118 - g) * moss * 0.42;
    h[i++] = 0.5 + 0.6 * b - 0.3 * (1 - k);
  });
  return finish(c, h);
}

function bark(): THREE.DataTexture {
  const rnd = mulberry32(505);
  const c = new Canvas(256);
  const n = fractal(6, 5, rnd);
  const w = fractal(3, 3, rnd);
  pixels(c, (u, v, o) => {
    // Vertical plates: stretch the noise along the trunk.
    const p = n(u * 4 + 0.12 * w(u, v), v);
    const k = 105 + 120 * p + (rnd() - 0.5) * 22;
    o[0] = k * 1.05;
    o[1] = k * 0.93;
    o[2] = k * 0.82;
  });
  return finish(c);
}

export interface GroundTextures {
  dirt: THREE.DataTexture;
  litter: THREE.DataTexture;
  turf: THREE.DataTexture;
  rock: THREE.DataTexture;
  bark: THREE.DataTexture;
}

let shared: GroundTextures | null = null;
export function groundTextures(): GroundTextures {
  shared ??= { dirt: dirt(), litter: litter(), turf: turf(), rock: rock(), bark: bark() };
  return shared;
}

/** Alpha-cut sprites for foliage. Transparent texels keep a leaf colour so mips don't fringe. */
function cutout(w: number, h: number, bg: string, draw: (ctx: CanvasRenderingContext2D, rnd: Rnd) => void, seed: number): THREE.DataTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  draw(ctx, mulberry32(seed));
  const src = ctx.getImageData(0, 0, w, h).data;
  const base = new THREE.Color(bg);
  const br = base.clone().convertLinearToSRGB();
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const j = ((h - 1 - y) * w + x) * 4;
      const a = src[i + 3] / 255;
      const f = Math.min(1, a * 1.5);
      out[j] = src[i] * f + br.r * 255 * (1 - f);
      out[j + 1] = src[i + 1] * f + br.g * 255 * (1 - f);
      out[j + 2] = src[i + 2] * f + br.b * 255 * (1 - f);
      out[j + 3] = src[i + 3];
    }
  }
  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** A conifer bough: a branch with side twigs that fork again, all bristling with short needles. */
export function boughTexture(): THREE.DataTexture {
  return cutout(
    512,
    512,
    '#46583a',
    (ctx, rnd) => {
      ctx.lineCap = 'round';
      const twig = (x0: number, y0: number, a: number, len: number, needle: number, depth: number): void => {
        const bend = (rnd() - 0.5) * 0.5;
        let x = x0;
        let y = y0;
        const tone = 0.7 + rnd() * 0.45;
        for (let t = 0; t < len; t += 2.1) {
          const u = t / len;
          const b = a + bend * u;
          x += Math.cos(b) * 2.1;
          y += Math.sin(b) * 2.1;
          for (const side of [-1, 1]) {
            const na = b + side * (0.5 + rnd() * 0.65);
            const l = needle * (0.55 + rnd() * 0.6) * (1 - 0.45 * u * u);
            // New growth at the tips is lighter and yellower.
            const k = tone * (0.55 + rnd() * 0.4 + 0.28 * u);
            ctx.strokeStyle = `rgb(${(84 + 26 * u) * k},${(108 + 18 * u) * k},${(68 - 6 * u) * k})`;
            ctx.lineWidth = 1.35;
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.lineTo(x + Math.cos(na) * l, y + Math.sin(na) * l);
            ctx.stroke();
          }
          if (depth > 0 && t > 10 && t % 16.8 < 2.1) {
            for (const side of [-1, 1]) if (rnd() < 0.85) twig(x, y, b + side * (0.6 + rnd() * 0.35), (len - t) * (0.3 + rnd() * 0.2) + 8, needle * 0.92, depth - 1);
          }
        }
      };
      ctx.strokeStyle = '#4b3b2b';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(256, 512);
      ctx.lineTo(256, 180);
      ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const t = i / 8;
        for (const side of [-1, 1]) {
          const reach = (225 - 165 * t) * (0.72 + rnd() * 0.36) * (t < 0.1 ? 0.6 : 1);
          twig(256, 490 - 400 * t + rnd() * 14, -Math.PI / 2 + side * (0.95 + rnd() * 0.25 - 0.25 * t), reach, 11, 1);
        }
      }
      twig(256, 330, -Math.PI / 2, 300, 12, 1);
    },
    11,
  );
}

export function grassTexture(): THREE.DataTexture {
  return cutout(
    512,
    256,
    '#7c7d4c',
    (ctx, rnd) => {
      for (let i = 0; i < 190; i++) {
        // Blades thin out and shorten towards the sides so clumps have no hard edge.
        const u = (rnd() + rnd() + rnd()) / 3;
        const x = 30 + u * 452;
        const h = (70 + rnd() * 176) * (1 - 1.1 * Math.abs(u - 0.5));
        const lean = (u - 0.5) * 190 + (rnd() - 0.5) * 90;
        const w = 1.5 + rnd() * 2.1;
        const k = 0.6 + rnd() * 0.55;
        const dry = rnd() < 0.3;
        const g = ctx.createLinearGradient(0, 256, 0, 256 - h);
        g.addColorStop(0, `rgb(${70 * k},${74 * k},${40 * k})`);
        g.addColorStop(0.6, dry ? `rgb(${170 * k},${156 * k},${102 * k})` : `rgb(${128 * k},${142 * k},${76 * k})`);
        g.addColorStop(1, dry ? `rgb(${205 * k},${188 * k},${136 * k})` : `rgb(${172 * k},${180 * k},${112 * k})`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(x - w, 256);
        ctx.quadraticCurveTo(x - w * 0.5 + lean * 0.15, 256 - h * 0.65, x + lean, 256 - h);
        ctx.quadraticCurveTo(x + w * 0.8 + lean * 0.15, 256 - h * 0.6, x + w, 256);
        ctx.fill();
        // A few seed heads.
        if (dry && rnd() < 0.35) {
          ctx.fillStyle = `rgb(${190 * k},${168 * k},${118 * k})`;
          ctx.beginPath();
          ctx.ellipse(x + lean, 256 - h + 4, 2.4, 8, Math.atan2(lean, h), 0, 7);
          ctx.fill();
        }
      }
    },
    21,
  );
}

/** A clump of small broad leaves, drawn pale so each bush can take its own tint. */
export function leafTexture(): THREE.DataTexture {
  return cutout(
    256,
    256,
    '#8a9470',
    (ctx, rnd) => {
      for (let i = 0; i < 620; i++) {
        // Denser towards the middle and base, ragged at the rim.
        const a = rnd() * Math.PI * 2;
        const r = rnd() ** 0.6 * 112;
        const x = 128 + Math.cos(a) * r;
        const y = 142 + Math.sin(a) * r * 0.92;
        const k = (0.55 + 0.45 * (i / 620)) * (0.85 + rnd() * 0.3);
        ctx.fillStyle = `rgb(${196 * k},${214 * k},${164 * k})`;
        ctx.beginPath();
        ctx.ellipse(x, y, 7 + rnd() * 6, 3 + rnd() * 3, rnd() * 3.2, 0, 7);
        ctx.fill();
      }
    },
    41,
  );
}

/** One fern frond, root at the bottom. */
export function fernTexture(): THREE.DataTexture {
  return cutout(
    128,
    256,
    '#46602c',
    (ctx, rnd) => {
      for (let i = 0; i < 30; i++) {
        const t = i / 30;
        const y = 236 - 226 * t;
        const reach = 58 * Math.sin(Math.PI * Math.min(1, 0.22 + t * 0.8)) * (0.9 + rnd() * 0.15);
        for (const side of [-1, 1]) {
          const k = 0.7 + rnd() * 0.45;
          ctx.fillStyle = `rgb(${92 * k},${128 * k},${56 * k})`;
          ctx.beginPath();
          ctx.moveTo(64, y + 3);
          ctx.quadraticCurveTo(64 + side * reach * 0.5, y - 9, 64 + side * reach, y - 13);
          ctx.quadraticCurveTo(64 + side * reach * 0.5, y + 3, 64, y - 4);
          ctx.fill();
        }
      }
      ctx.strokeStyle = '#6f7a3c';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(64, 256);
      ctx.lineTo(64, 12);
      ctx.stroke();
    },
    31,
  );
}

export function clothTexture(draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void, w = 512, h = 128): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}
