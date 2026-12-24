import { MeshBVH } from 'three-mesh-bvh';

/** Explicit static meshes. No prototype patches, geometry indexing or persistent world. */
export function createSpatialIndex(meshes) {
  const entries = new Map();
  let closed = false;
  function rebuild(mesh) {
    if (closed) throw new Error('INDEX_CLOSED');
    if (!mesh?.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh || mesh.isBatchedMesh ||
        mesh.geometry.morphAttributes.position?.length) throw new TypeError('STATIC_MESH_REQUIRED');
    entries.set(mesh, new MeshBVH(mesh.geometry, {indirect:true, setBoundingBox:false}));
  }
  for (const mesh of meshes) rebuild(mesh);
  return { rebuild, refit(mesh) {
    const tree = entries.get(mesh);
    if (!tree || tree.geometry !== mesh.geometry) throw new Error('REBUILD_REQUIRED');
    tree.refit();
  }, intersect(raycaster, {exclude, filter} = {}) {
    if (closed) throw new Error('INDEX_CLOSED');
    const hits = [];
    for (const [mesh, tree] of entries) {
      if (mesh === exclude || !mesh.layers.test(raycaster.layers) || (filter && !filter(mesh))) continue;
      if (tree.geometry !== mesh.geometry) throw new Error('REBUILD_REQUIRED');
      mesh.updateWorldMatrix(true, false);
      if (mesh.matrixWorld.determinant()) tree.raycastObject3D(mesh, raycaster, hits);
    }
    return hits.sort((a,b) => a.distance - b.distance);
  }, dispose() { closed = true; entries.clear(); }};
}

export { createPointSnapshot } from './point-snapshot.js';
