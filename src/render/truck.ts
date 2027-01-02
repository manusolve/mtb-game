import * as THREE from 'three';

/** The uplift truck: a pickup with an open bed, built facing +Z with its wheels on y = 0. */
export function buildTruck(): THREE.Group {
  const g = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: 0xc8481f, roughness: 0.45, metalness: 0.3 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.8 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1d2a33, roughness: 0.15, metalness: 0.6 });
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): void => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = m.receiveShadow = true;
    g.add(m);
  };
  const box = (w: number, h: number, d: number): THREE.BoxGeometry => new THREE.BoxGeometry(w, h, d);

  add(box(1.9, 0.3, 4.8), dark, 0, 0.55, 0);
  // Bed: floor, sides and a padded tailgate for the bikes to hang over.
  add(box(1.85, 0.08, 2.2), dark, 0, 0.74, -1.25);
  for (const side of [-1, 1]) add(box(0.1, 0.48, 2.2), paint, side * 0.9, 1.02, -1.25);
  add(box(1.9, 0.48, 0.1), paint, 0, 1.02, -2.35);
  add(box(1.5, 0.08, 0.18), dark, 0, 1.3, -2.35);
  // Cab and bonnet.
  add(box(1.9, 0.65, 1.55), paint, 0, 1.03, 0.6);
  add(box(1.75, 0.58, 1.25), glass, 0, 1.64, 0.5);
  add(box(1.8, 0.09, 1.3), paint, 0, 1.97, 0.5);
  add(box(1.88, 0.5, 1.05), paint, 0, 0.97, 1.88);
  const tyre = new THREE.CylinderGeometry(0.42, 0.42, 0.32, 20);
  tyre.rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.2, 0.2, 0.34, 12);
  hub.rotateZ(Math.PI / 2);
  for (const x of [-0.95, 0.95]) {
    for (const z of [-1.6, 1.6]) {
      add(tyre, dark, x, 0.42, z);
      add(hub, glass, x, 0.42, z);
    }
  }
  return g;
}
