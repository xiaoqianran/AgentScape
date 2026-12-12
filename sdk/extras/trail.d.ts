import type { ColorRepresentation, Mesh, Object3D } from 'three';
export declare function createTrail(options: {
  target: Object3D; lifetime?: number; capacity?: number; color?: ColorRepresentation; width?: number;
}): {object: Mesh; update(seconds:number): boolean; dispose(): void};
