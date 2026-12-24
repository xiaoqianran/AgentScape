import { expect, it } from 'vitest';
import { BoxGeometry, Mesh, MeshBasicMaterial, PerspectiveCamera, Raycaster, Scene, Vector3 } from 'three';
import { readFile } from 'node:fs/promises';
import { attach } from '../../sdk/engine/src/index.ts';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { assetManifests } from '../../modules/asset/registry/manifests/index.js';
import { createHeadlessGLTFLoader } from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import { disposeObject3D } from '../../modules/rendering/disposeObject3D.js';
import { bvhRuntimeStatus, disposeBoundsTrees, ensureBoundsTrees } from '../../modules/rendering/spatial/ThreeBvhRuntime.js';

it('releases every managed GLB clone BVH binding without destroying its still-shared geometry', async () => {
  const loader = createHeadlessGLTFLoader();
  const assets = createAssetModule({ manifests: structuredClone(assetManifests), gltfLoader: loader,
    volatile: true, manifestStore: null, libraryStore: null });
  const bytes = new Uint8Array(await readFile(new URL('../../public/assets/cabinet.glb', import.meta.url)));
  const host = new Scene(), borrowed = await loader.loadBytes(bytes);
  host.add(borrowed);
  const borrowedBody = borrowed.getObjectByName('Body');
  const borrowedGeometry = borrowedBody.geometry;
  let borrowedDisposals = 0;
  borrowedGeometry.addEventListener('dispose', () => borrowedDisposals++);
  const baseline = bvhRuntimeStatus().acceleratedObjectCount;
  const world = await attach(host, { camera: new PerspectiveCamera(), assetModule: assets, autoStart: false,
    renderer: { render() { throw new Error('HOST_RENDER_CALLED'); }, extensions: { has: () => false } } });
  try {
    world.register(borrowed, { id: 'host' });
    const visual = await assets.importGLB({ bytes, level: 'visual' });
    for (const [id, x] of [['a', 4], ['b', 8]]) {
      const result = await world.addModel({ id, asset: visual.asset, position: [x, 0, 0], level: 'visual' });
      expect(result.status).toBe('succeeded');
    }
    const a = world.get('a'), b = world.get('b');
    const meshA = a.getObjectByName('Body'), meshB = b.getObjectByName('Body'), geometry = meshA.geometry;
    expect(meshB.geometry).toBe(geometry);
    expect(bvhRuntimeStatus().acceleratedObjectCount).toBe(baseline + 4);
    const tree = geometry.boundsTree;
    expect(tree).toBeTruthy();
    let managedDisposals = 0;
    geometry.addEventListener('dispose', () => managedDisposals++);
    host.updateMatrixWorld(true);
    const ray = new Raycaster(new Vector3(8, 1, 4), new Vector3(0, 0, -1));
    const before = ray.intersectObject(b, true);
    expect(before.length).toBeGreaterThan(0);

    await world.remove({ id: 'a' });
    expect(meshA.raycast).toBe(Mesh.prototype.raycast);
    expect(bvhRuntimeStatus().acceleratedObjectCount).toBe(baseline + 2);
    expect(geometry.boundsTree).toBe(tree);
    expect(managedDisposals).toBe(0);
    expect(ray.intersectObject(b, true)).toEqual(before);

    world.close();
    expect(meshB.raycast).toBe(Mesh.prototype.raycast);
    expect(geometry.boundsTree).toBeFalsy();
    expect(bvhRuntimeStatus().acceleratedObjectCount).toBe(baseline);
    expect(managedDisposals).toBe(1);
    expect(assets.loader.stats()).toMatchObject({ resources: 0, references: 0 });
    expect(borrowed.parent).toBe(host);
    expect(borrowedBody.geometry).toBe(borrowedGeometry);
    expect(borrowedDisposals).toBe(0);

    world.close();
    disposeObject3D(a);
    disposeObject3D(b);
    expect(managedDisposals).toBe(1);
    expect(bvhRuntimeStatus().acceleratedObjectCount).toBe(baseline);
  } finally {
    world.close();
    disposeObject3D(borrowed);
  }
}, 30_000);

it('releases a previously registered BVH even if the mesh geometry was cleared before disposal', () => {
  const geometry = new BoxGeometry(), material = new MeshBasicMaterial(), mesh = new Mesh(geometry, material);
  const baseline = bvhRuntimeStatus().acceleratedObjectCount;
  try {
    ensureBoundsTrees(mesh);
    expect(geometry.boundsTree).toBeTruthy();
    mesh.geometry = null;
    disposeBoundsTrees(mesh);
    expect(mesh.raycast).toBe(Mesh.prototype.raycast);
    expect(geometry.boundsTree).toBeFalsy();
    expect(bvhRuntimeStatus().acceleratedObjectCount).toBe(baseline);
  } finally {
    mesh.geometry = geometry;
    disposeBoundsTrees(mesh);
    geometry.dispose();
    material.dispose();
  }
});
