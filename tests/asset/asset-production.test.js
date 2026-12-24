import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { AssetManifestStore } from '../../modules/asset/persistence/AssetManifestStore.js';
import { createArtifactModule } from '../../modules/artifact/ArtifactModule.js';

const NOW = Date.parse('2026-08-28T00:00:00.000Z');
const sha = (bytes) => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
const harness = ({ manifestStore = null } = {}) => ({
  module:createAssetModule({ manifests:{}, manifestStore, now:() => NOW }),
  artifacts:createArtifactModule({ persistentStore:null, now:() => NOW })
});

const readyManifest = (id, label = 'Published Asset') => ({
  id,
  type: 'object',
  label,
  source: { kind: 'compiled', key: id },
  actions: ['move'],
  physics: {
    body: 'fixed',
    mass: 1,
    friction: 0.5,
    colliders: [{ shape: 'box', halfExtents: [0.5, 0.5, 0.5] }]
  },
  compiler: { quality: { status: 'ready' } },
  provenance: { compiler: 'publication-test' }
});

async function registerVerifiedGlb(artifacts, {
  id = 'artifact_publish_01',
  bytes = new Uint8Array([1, 2, 3, 4]),
  cacheKey = `${id}_cache`
} = {}) {
  const hash = sha(bytes);
  const createdAt = new Date(NOW).toISOString();
  artifacts.registry.register({
    id,
    role: 'primary-glb',
    type: 'asset-bundle',
    schema: { id: 'agentscape.artifact', version: '1' },
    displayName: id,
    mime: 'model/gltf-binary',
    format: 'glb',
    bytes: bytes.byteLength,
    hash,
    producer: {
      jobId: `${id}_job`,
      provider: 'test-provider',
      operation: 'test-provider.asset.image_to_3d.v1',
      stage: 'generation',
      attempt: 1,
      revision: 'provider-r1',
      model: { id: 'test-model', version: '1', revision: 'model-r1' },
      workflow: { id: 'image-to-3d', version: '1', revision: 'workflow-r1' }
    },
    lineage: { parents: [] },
    createdAt,
    retention: { class: 'project' },
    locations: []
  });
  const writer = artifacts.byteStore.begin({ artifactId: id, maxBytes: bytes.byteLength });
  await writer.write(bytes);
  await writer.commit({ key: cacheKey, hash, mime: 'model/gltf-binary', bytes: bytes.byteLength });
  artifacts.registry.updateLocation(id, {
    id: `${id}_location`,
    kind: 'local-cache',
    scope: 'application',
    state: 'available',
    verifiedAt: createdAt,
    access: { kind: 'cache-key', key: cacheKey }
  });
  artifacts.registry.verifyIntegrity(id, {
    hash,
    bytes: bytes.byteLength,
    mime: 'model/gltf-binary',
    verifiedAt: createdAt,
    method: 'test-sha256-v1'
  });
  return { id, hash, bytes };
}

describe('Asset module produceAsset public API', () => {
  it('fails closed until composition configures the compiler', async () => {
    const { module, artifacts } = harness();
    await expect(module.produceAsset({ artifactId: 'artifact_missing', assetId: 'asset_missing' }))
      .rejects.toMatchObject({ code: 'ASSET_PRODUCTION_NOT_CONFIGURED' });
  });

  it('publishes a verified Artifact and returns the stable AssetRef', async () => {
    const manifestStore={put:vi.fn(async()=> 'asset_publish_01'),list:vi.fn(async()=>[])};
    const { module, artifacts } = harness({manifestStore});
    const compile = vi.fn(async ({ assetId, label }) => ({
      manifest: readyManifest(assetId, label),
      quality: { status: 'ready', hard: [], advisory: [] }
    }));
    module.configureProduction({
      artifacts,
      getAssetCompiler: async () => ({ compile }),
      idFactory: () => 'lease_publication_01'
    });
    await registerVerifiedGlb(artifacts);

    const result = await module.produceAsset({
      artifactId: 'artifact_publish_01',
      assetId: 'asset_publish_01',
      label: 'Published Asset'
    });

    expect(result).toMatchObject({
      status: 'asset-ready',
      registered: true,
      artifactId: 'artifact_publish_01',
      assetId: 'asset_publish_01',
      assetRef: { assetId: 'asset_publish_01' },
      admission: { status: 'ready', reasons: [] }
    });
    expect(module.registry.has('asset_publish_01')).toBe(true);
    expect(module.catalog.resolveExisting('Published Asset')).toMatchObject({
      status: 'found',
      assets: [{ id: 'asset_publish_01' }]
    });
    expect(compile).toHaveBeenCalledOnce();
    expect(manifestStore.put).toHaveBeenCalledWith(expect.objectContaining({id:'asset_publish_01'}));
  });

  it('reuses identical publication without recompiling', async () => {
    const { module, artifacts } = harness();
    const compile = vi.fn(async ({ assetId }) => ({
      manifest: readyManifest(assetId),
      quality: { status: 'ready', hard: [], advisory: [] }
    }));
    module.configureProduction({
      artifacts,
      getAssetCompiler: async () => ({ compile }),
      idFactory: () => 'lease_publication_reuse'
    });
    await registerVerifiedGlb(artifacts);

    const request = { artifactId: 'artifact_publish_01', assetId: 'asset_publish_reuse' };
    const first = await module.produceAsset(request);
    const second = await module.produceAsset(request);

    expect(first.registered).toBe(true);
    expect(second).toMatchObject({
      status: 'asset-ready',
      registered: false,
      reused: true,
      assetRef: { assetId: 'asset_publish_reuse' }
    });
    expect(compile).toHaveBeenCalledOnce();
  });

  it('does not reuse an undurable publication after a failed manifest write', async () => {
    const manifestStore = new AssetManifestStore({ indexedDBImpl: null });
    const put = vi.spyOn(manifestStore, 'put');
    put.mockRejectedValueOnce(Object.assign(new Error('disk unavailable'), { code: 'STORE_OFFLINE' }));
    const { module, artifacts } = harness({ manifestStore });
    const events = { emit: vi.fn() };
    const compile = vi.fn(async ({ assetId, bytes }) => {
      await module.compiledStore.put(assetId, bytes);
      return { manifest: readyManifest(assetId), quality: { status: 'ready' } };
    });
    module.configureProduction({ artifacts, getAssetCompiler: async () => ({ compile }), events });
    const { id, bytes } = await registerVerifiedGlb(artifacts);
    const request = { artifactId: id, assetId: 'asset_retry_publication' };
    const reopen = async () => {
      const reopened = createAssetModule({ manifests: {}, manifestStore, compiledStore: module.compiledStore });
      await reopened.hydrate();
      return reopened;
    };

    const failure = await module.produceAsset(request).catch(error => error);
    const visibleAfterFailure = module.hasAsset(request.assetId);
    const restoredAfterFailure = (await reopen()).hasAsset(request.assetId);
    const publishedAfterFailure = events.emit.mock.calls.some(([name]) => name === 'assetProduction.registered');
    const leasesAfterFailure = artifacts.registry.leasesFor(id);
    const [published, reused] = await Promise.all([module.produceAsset(request), module.produceAsset(request)]);
    const reopened = await reopen();

    expect({ visibleAfterFailure, restoredAfterFailure, publishedAfterFailure, leasesAfterFailure,
      registeredOnRetry: published.registered, restoredOnRetry: reopened.hasAsset(request.assetId), writes: put.mock.calls.length
    }).toEqual({ visibleAfterFailure: false, restoredAfterFailure: false, publishedAfterFailure: false, leasesAfterFailure: [],
      registeredOnRetry: true, restoredOnRetry: true, writes: 2
    });
    expect(failure).toMatchObject({ code: 'MANIFEST_REGISTRATION_FAILED', details: { cause: 'STORE_OFFLINE' } });
    expect(published).toMatchObject({ registered: true, status: 'asset-ready' });
    expect(reused).toMatchObject({ registered: false, reused: true });
    expect(compile).toHaveBeenCalledTimes(2);
    expect(reopened.getManifest(request.assetId)).toEqual(published.manifest);
    expect(await reopened.readAssetBytes(request.assetId)).toEqual(bytes);
    expect(await module.produceAsset(request)).toMatchObject({ registered: false, reused: true });
    expect(put).toHaveBeenCalledTimes(2);
  });

  it('rejects a different Artifact trying to claim an existing assetId', async () => {
    const { module, artifacts } = harness();
    const compile = vi.fn(async ({ assetId }) => ({
      manifest: readyManifest(assetId),
      quality: { status: 'ready', hard: [], advisory: [] }
    }));
    module.configureProduction({
      artifacts,
      getAssetCompiler: async () => ({ compile }),
      idFactory: () => 'lease_publication_conflict'
    });
    await registerVerifiedGlb(artifacts, { id: 'artifact_publish_01' });
    await module.produceAsset({ artifactId: 'artifact_publish_01', assetId: 'asset_shared' });
    await registerVerifiedGlb(artifacts, {
      id: 'artifact_publish_02',
      bytes: new Uint8Array([9, 8, 7, 6])
    });

    await expect(module.produceAsset({ artifactId: 'artifact_publish_02', assetId: 'asset_shared' }))
      .rejects.toMatchObject({ code: 'ASSET_ID_CONFLICT' });
    expect(compile).toHaveBeenCalledOnce();
  });

  it('does not expose AssetRef or register when compilation is rejected', async () => {
    const { module, artifacts } = harness();
    module.configureProduction({
      artifacts,
      getAssetCompiler: async () => ({
        compile: async () => {
          const error = new Error('quality rejected');
          error.code = 'ASSET_COMPILE_REJECTED';
          error.details = { status: 'rejected', hard: ['BROKEN_GEOMETRY'] };
          throw error;
        }
      }),
      idFactory: () => 'lease_publication_rejected'
    });
    await registerVerifiedGlb(artifacts);

    const result = await module.produceAsset({
      artifactId: 'artifact_publish_01',
      assetId: 'asset_rejected'
    });

    expect(result).toMatchObject({
      status: 'asset-rejected',
      registered: false,
      admission: { status: 'rejected', reasons: ['COMPILER_REJECTED'] }
    });
    expect(result).not.toHaveProperty('assetRef');
    expect(module.registry.has('asset_rejected')).toBe(false);
  });
});
