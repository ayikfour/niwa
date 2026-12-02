import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Bake child transforms and combine a static model's meshes by material, keeping its root selectable. */
export function mergeStatic(root: THREE.Group): THREE.Group {
  root.updateMatrixWorld(true);
  const parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const original: THREE.Mesh[] = [];
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || Array.isArray(mesh.material)) return;
    original.push(mesh);
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
    (parts.get(mesh.material) ?? parts.set(mesh.material, []).get(mesh.material)!).push(geometry);
  });
  const merged: { material: THREE.Material; geometry: THREE.BufferGeometry }[] = [];
  for (const [material, geometries] of parts) {
    const geometry = mergeGeometries(geometries);
    if (!geometry) {
      for (const entry of merged) entry.geometry.dispose();
      for (const source of parts.values()) source.forEach(g => g.dispose());
      return root;
    }
    merged.push({ material, geometry });
  }
  for (const geometries of parts.values()) geometries.forEach(g => g.dispose());
  root.clear();
  for (const { material, geometry } of merged) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = mesh.receiveShadow = true;
    root.add(mesh);
  }
  original.forEach(mesh => mesh.geometry.dispose());
  return root;
}

/** The same for a group that already stands somewhere (under a parent, moved, turned): merged in its own frame, left where it is. */
export function mergeInPlace(g: THREE.Group): THREE.Group {
  const parent = g.parent, at = g.position.clone(), turn = g.quaternion.clone(), size = g.scale.clone();
  parent?.remove(g);
  g.position.set(0, 0, 0); g.quaternion.identity(); g.scale.set(1, 1, 1);
  mergeStatic(g);
  g.position.copy(at); g.quaternion.copy(turn); g.scale.copy(size);
  parent?.add(g);
  return g;
}

/** Give each placed object its own geometry so removal can dispose it independently. */
export function cloneStatic(root: THREE.Group): THREE.Group {
  const copy = root.clone(true);
  copy.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) mesh.geometry = mesh.geometry.clone();
  });
  return copy;
}

export function disposeStatic(root: THREE.Group) {
  root.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) mesh.geometry.dispose();
  });
}
