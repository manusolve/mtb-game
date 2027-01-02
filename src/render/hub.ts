/** The trail head and base area at a trail centre: shelter, map boards, benches, tents and flags. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Prop } from '../world/centre';
import type { World } from '../world/world';
import { clothTexture, groundTextures } from './textures';

const GRADE_DOTS: Record<string, string> = { green: '#2f9e4f', blue: '#2f74d0', red: '#d6402f', jump: '#e07a1f', black: '#111111' };

export function buildHubs(world: World): THREE.Group {
  const group = new THREE.Group();
  const centre = world.centre!;
  const std = (color: number, roughness = 0.85, map: THREE.Texture | null = null): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ color, roughness, map, side: THREE.DoubleSide });
  const wood = std(0xd9bd94, 0.85, groundTextures().bark);
  const roof = std(0x3f5a47);
  const steel = std(0x8c9093, 0.4);
  const cloth = [std(0xd8552c, 0.9), std(0x2d6f9e, 0.9)];
  const map = std(0xffffff, 0.7, mapBoard(centre.trails));
  let tents = 0;

  const builders: Record<Prop['kind'], (add: (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rz?: number, rx?: number) => void) => void> = {
    shelter: (add) => {
      for (const x of [-3, 3]) for (const z of [-1.6, 1.6]) add(new THREE.CylinderGeometry(0.12, 0.14, 2.8, 8), wood, x, 1.4, z);
      for (const side of [-1, 1]) add(new THREE.BoxGeometry(7, 0.1, 2.3), roof, 0, 3.15, side * 1.03, 0, side * 0.34);
      add(new THREE.BoxGeometry(5.6, 0.08, 0.5), wood, 0, 0.5, -1.25);
      for (const x of [-2.4, 0, 2.4]) add(new THREE.BoxGeometry(0.12, 0.5, 0.4), wood, x, 0.25, -1.25);
    },
    map: (add) => {
      for (const x of [-0.9, 0.9]) add(new THREE.BoxGeometry(0.12, 2, 0.12), wood, x, 1, 0);
      add(new THREE.PlaneGeometry(1.8, 1.1), map, 0, 1.35, 0.07);
      add(new THREE.BoxGeometry(2.2, 0.08, 0.4), roof, 0, 2.05, 0);
    },
    table: (add) => {
      add(new THREE.BoxGeometry(1.8, 0.07, 0.8), wood, 0, 0.75, 0);
      for (const z of [-0.65, 0.65]) add(new THREE.BoxGeometry(1.8, 0.06, 0.28), wood, 0, 0.45, z);
      for (const x of [-0.7, 0.7]) add(new THREE.BoxGeometry(0.1, 0.75, 1.5), wood, x, 0.37, 0);
    },
    rack: (add) => {
      add(new THREE.BoxGeometry(2.8, 0.08, 0.08), wood, 0, 0.95, 0);
      for (const x of [-1.4, 0, 1.4]) add(new THREE.BoxGeometry(0.1, 1, 0.1), wood, x, 0.5, 0);
    },
    tent: (add) => {
      const mat = cloth[tents++ % cloth.length];
      for (const x of [-1.7, 1.7]) for (const z of [-1.7, 1.7]) add(new THREE.CylinderGeometry(0.035, 0.035, 2.2, 6), steel, x, 1.1, z);
      const top = new THREE.ConeGeometry(2.55, 0.9, 4, 1, true);
      top.rotateY(Math.PI / 4);
      add(top, mat, 0, 2.65, 0);
    },
    flag: (add) => {
      add(new THREE.CylinderGeometry(0.03, 0.045, 4.2, 6), steel, 0, 2.1, 0);
      add(new THREE.PlaneGeometry(0.75, 2.4), cloth[0], 0.4, 2.8, 0);
    },
  };

  for (const p of centre.props) {
    const g = new THREE.Group();
    const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
    builders[p.kind]((geo, mat, x, y, z, rz = 0, rx = 0) => {
      geo.rotateZ(rz);
      geo.rotateX(rx);
      geo.translate(x, y, z);
      byMat.set(mat, [...(byMat.get(mat) ?? []), geo]);
    });
    for (const [mat, geos] of byMat) {
      const mesh = new THREE.Mesh(mergeGeometries(geos)!, mat);
      mesh.castShadow = mesh.receiveShadow = true;
      g.add(mesh);
    }
    g.position.set(p.x, world.heightAt(p.x, p.z), p.z);
    g.rotation.y = p.heading;
    group.add(g);
  }
  return group;
}

/** The trail map: every trail drawn as it lies on the hill, with a key. */
function mapBoard(trails: NonNullable<World['centre']>['trails']): THREE.Texture {
  return clothTexture(
    (ctx, w, h) => {
      ctx.fillStyle = '#f1ede0';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#23272a';
      ctx.font = `700 ${h * 0.08}px Helvetica, Arial, sans-serif`;
      ctx.fillText('MACH SLAPPER TRAIL CENTRE', w * 0.04, h * 0.1);
      const p = { x: 0, y: 0, z: 0, tx: 0, tz: 0 };
      trails.forEach((t, i) => {
        ctx.strokeStyle = ctx.fillStyle = GRADE_DOTS[t.grade];
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (let s = 0; s <= t.track.length; s += 8) {
          t.track.pointAt(s, p);
          // As seen facing down the hill: +X is to the left.
          ctx.lineTo(w * 0.36 - p.x * w * 0.0013, h * 0.16 + p.z * h * 0.00112);
        }
        ctx.stroke();
        ctx.fillRect(w * 0.7, h * (0.24 + i * 0.13), h * 0.06, h * 0.06);
        ctx.fillStyle = '#23272a';
        ctx.font = `600 ${h * 0.065}px Helvetica, Arial, sans-serif`;
        ctx.fillText(t.name, w * 0.75, h * (0.29 + i * 0.13));
      });
    },
    640,
    400,
  );
}
