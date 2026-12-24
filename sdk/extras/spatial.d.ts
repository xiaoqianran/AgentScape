import type { Mesh, Raycaster, Intersection } from 'three';
export declare function createSpatialIndex(meshes: Iterable<Mesh>): {
  rebuild(mesh: Mesh): void; refit(mesh: Mesh): void;
  intersect(raycaster: Raycaster, options?: { exclude?: Mesh; filter?: (mesh: Mesh) => boolean }): Intersection[];
  dispose(): void;
};

/** Explicit sampling of root world positions, not mesh bounds or individual instances. */
export declare function createPointSnapshot<T extends import('three').Object3D>(objects: Iterable<T>): {
  readonly size: number; readonly skipped: number;
  refresh(objects?: Iterable<T>): void;
  within(origin: T | import('three').Vector3 | readonly [number,number,number], radius: number,
    options?: { exclude?: T; filter?: (object:T)=>boolean }): T[];
  nearest(origin: T | import('three').Vector3 | readonly [number,number,number],
    options?: { exclude?: T; filter?: (object:T)=>boolean }): T | null;
  dispose(): void;
};
