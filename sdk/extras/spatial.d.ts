import type { Mesh, Raycaster, Intersection } from 'three';
export declare function createSpatialIndex(meshes: Iterable<Mesh>): {
  rebuild(mesh: Mesh): void; refit(mesh: Mesh): void;
  intersect(raycaster: Raycaster, options?: { exclude?: Mesh; filter?: (mesh: Mesh) => boolean }): Intersection[];
  dispose(): void;
};
