import { expect, it, vi } from 'vitest';
import { verifyBuildAsset, verifyArticulatedLayout } from '../../modules/world/compiler/ArticulatedLayout.js';
import { assetManifests } from '../../modules/asset/registry/manifests/index.js';
import { assetAdmission } from '../../modules/asset/model/admission.js';

const manifest = assetManifests.cabinet;
const actions = Object.entries(manifest.parts.door.targets).map(([action, target]) => ({ action, target, ok:true }));
const proof = { assetId:'cabinet', ok:true, tested:1, parts:[{ part:'door', ok:true, actions }] };

it('checks duplicate assets once per build without changing the registry', async () => {
  const assets = { verifyArticulation:vi.fn().mockResolvedValue(proof) };
  const checks = new Map();
  for (let i = 0; i < 2; i++) {
    const checked = await verifyBuildAsset(assets, 'cabinet', manifest, checks);
    expect(assetAdmission(checked).status).toBe('ready');
  }
  expect(assets.verifyArticulation).toHaveBeenCalledTimes(1);
  expect(assetAdmission(manifest).status).toBe('provisional');
});

it('keeps incomplete and unavailable verification provisional', async () => {
  const assets = { verifyArticulation:vi.fn().mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...proof, parts:[{ part:'door', ok:true, actions:actions.slice(0, 1) }] }) };
  for (let i = 0; i < 2; i++) {
    expect(await verifyBuildAsset(assets, 'cabinet', manifest, new Map())).toBe(manifest);
  }
});

it.each([
  ['clear', [{}], [], 'ready'],
  ['blocked', [{}], [{ objectId:'chair' }], 'provisional'],
  ['missing collider', [], [], 'provisional'],
])('checks final scene motion with %s geometry', (_, colliders, blockers, expected) => {
  const runtime = {
    store:new Map([['c', { assetId:'cabinet', manifest }]]),
    physics:{
      articulationColliderPoses:() => ({ checked:true, colliders }),
      articulationWorldCounterfactual:() => ({ checked:true, samples:{ count:33 }, actionEnvelope:{ blockers } }),
    },
  };
  const layout = {
    status:'provisional', reason:'LAYOUT_PROVISIONAL',
    placements:[{ id:'c', assetId:'cabinet', coverage:'root-only' }],
    issues:[{ id:'c', reason:'ARTICULATED_LAYOUT_ROOT_ONLY' }],
  };
  verifyArticulatedLayout(runtime, layout, new Map([['cabinet', proof]]));
  expect(layout.status).toBe(expected);
  if (blockers.length) expect(layout.placements[0].motionChecks[0]).toMatchObject({ passed:false, blockers });
  if (expected === 'ready') expect(layout.placements[0].motionChecks).toHaveLength(2);
});
