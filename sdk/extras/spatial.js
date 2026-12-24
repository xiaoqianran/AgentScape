import { MeshBVH } from 'three-mesh-bvh';
import { requireSync } from './lifecycle.js';

/** Explicit static meshes, sharing local BVHs by geometry without prototype patches. */
export function createSpatialIndex(meshes) {
  const entries = new Map(), geometries = new Map();
  let closed = false, querying = false;
  function writable() {
    if (closed) throw new Error('INDEX_CLOSED');
    if (querying) throw new Error('INDEX_QUERY_ACTIVE');
  }
  function geometryOf(mesh) {
    if (!mesh?.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh || mesh.isBatchedMesh ||
        !mesh.geometry?.isBufferGeometry || mesh.geometry.morphAttributes.position?.length)
      throw new TypeError('STATIC_MESH_REQUIRED');
    return mesh.geometry;
  }
  function bind(mesh, rebuild = false) {
    writable();
    const geometry = geometryOf(mesh), previous = entries.get(mesh);
    let entry = geometries.get(geometry);
    // Prepare before changing membership, so a failed rebuild is non-destructive.
    if (!entry || rebuild) {
      const tree = new MeshBVH(geometry,{indirect:true,setBoundingBox:false});
      if (entry) entry.tree = tree;
      else geometries.set(geometry,entry={tree,refs:0});
    }
    if (previous === geometry) return;
    if (previous && --geometries.get(previous).refs === 0) geometries.delete(previous);
    entry.refs++;
    entries.set(mesh,geometry);
  }
  for (const mesh of meshes) bind(mesh);
  return {
    rebuild: mesh => bind(mesh,true),
    refit(mesh) {
      writable();
      const geometry = entries.get(mesh);
      if (!geometry || geometry !== mesh.geometry) throw new Error('REBUILD_REQUIRED');
      geometries.get(geometry).tree.refit();
    },
    intersect(raycaster, {exclude,filter} = {}) {
      writable();
      querying = true;
      try {
        const hits=[];
        for (const [mesh,geometry] of entries) {
          if (mesh === exclude || !mesh.layers.test(raycaster.layers) ||
              (filter && !requireSync(filter(mesh),'INDEX_FILTER_MUST_BE_SYNCHRONOUS'))) continue;
          if (mesh.geometry !== geometry) throw new Error('REBUILD_REQUIRED');
          mesh.updateWorldMatrix(true,false);
          const determinant = mesh.matrixWorld.determinant();
          if (Number.isFinite(determinant) && determinant !== 0)
            geometries.get(geometry).tree.raycastObject3D(mesh,raycaster,hits);
        }
        return hits.sort((a,b)=>a.distance-b.distance);
      } finally { querying=false; }
    },
    dispose() {
      if (closed) return;
      writable();
      closed=true; entries.clear(); geometries.clear();
    }
  };
}

export { createPointSnapshot } from './point-snapshot.js';
