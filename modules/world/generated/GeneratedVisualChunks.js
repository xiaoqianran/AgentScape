import * as THREE from 'three';
import { VisualChunkStream } from '../../rendering/spatial/VisualChunkStream.js';
import { transformGeneratedWorldBounds } from './GeneratedWorldCoordinates.js';

// Bounds use source coordinates. Activation distances use runtime meters.
export function prepareVisualChunks(spec, coordinateSystem, metersPerUnit, loadGeometry) {
  const { loadRadius, retainRadius = loadRadius, tiles } = spec;
  if (!Number.isFinite(loadRadius) || loadRadius <= 0 || !Number.isFinite(retainRadius) ||
      retainRadius < loadRadius || !Array.isArray(tiles)) throw new TypeError('Invalid visual chunk range or tiles');
  const ids = new Set();
  const entries = tiles.map(tile => {
    if (!tile || typeof tile.id !== 'string' || !tile.id || ids.has(tile.id) || !tile.source) {
      throw new TypeError('Visual chunk requires a unique id and mesh source');
    }
    ids.add(tile.id);
    const bounds = transformGeneratedWorldBounds(tile.bounds, coordinateSystem, metersPerUnit);
    if (tile.bounds.min.some((value, i) => value > tile.bounds.max[i])) throw new TypeError('Invalid visual chunk bounds');
    return { ...tile, box: new THREE.Box3(new THREE.Vector3(...bounds.min), new THREE.Vector3(...bounds.max)) };
  });
  return (scene, onError) => {
    const group = new THREE.Group();
    group.name = 'GeneratedVisualChunks';
    scene.add(group);
    const stream = new VisualChunkStream({ parent: group, onError,
      async load(tile, signal) {
        const geometry = await loadGeometry(tile.source, signal);
        const material = new THREE.MeshBasicMaterial({ vertexColors: Boolean(geometry.getAttribute('color')), side: THREE.DoubleSide });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = tile.id;
        return mesh;
      },
      release(mesh) { mesh.geometry.dispose(); mesh.material.dispose(); }
    });
    return {
      update(position) {
        const nearby = [];
        const retained = [];
        for (const tile of entries) {
          const distance = tile.box.distanceToPoint(position);
          if (distance <= loadRadius) nearby.push({ tile, distance });
          else if (distance <= retainRadius) retained.push(tile);
        }
        nearby.sort((a, b) => a.distance - b.distance);
        stream.update(nearby.map(item => item.tile), retained);
      },
      dispose() { stream.dispose(); group.removeFromParent(); }
    };
  };
}
