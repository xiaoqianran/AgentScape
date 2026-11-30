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
    const levels = [{ id: tile.id, source: tile.source, distance: 0 }];
    for (const lod of tile.lods ?? []) {
      if (!lod.source || !Number.isFinite(lod.distance) || lod.distance <= levels.at(-1).distance ||
          lod.distance > loadRadius) throw new TypeError('Invalid visual chunk LOD source or distance');
      levels.push({ id: tile.id, source: lod.source, distance: lod.distance });
    }
    return { levels, box: new THREE.Box3(new THREE.Vector3(...bounds.min), new THREE.Vector3(...bounds.max)) };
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
        // Keep the resident level visible until update selects the replacement.
        mesh.visible = !group.getObjectByName(tile.id);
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
          if (distance > retainRadius) continue;
          const selected = tile.levels.findLast(level => distance >= level.distance);
          const loaded = stream.resident.get(selected);
          if (distance <= loadRadius) nearby.push({ tile: selected, distance });
          for (const level of tile.levels) {
            const mesh = stream.resident.get(level);
            if (mesh && loaded) mesh.visible = mesh === loaded;
            if (distance > loadRadius || (!loaded && mesh)) retained.push(level);
          }
        }
        nearby.sort((a, b) => a.distance - b.distance);
        stream.update(nearby.map(item => item.tile), retained);
      },
      dispose() { stream.dispose(); group.removeFromParent(); }
    };
  };
}
