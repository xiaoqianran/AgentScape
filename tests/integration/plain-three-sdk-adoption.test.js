import { expect, it, vi } from 'vitest';
import { AgentScape } from '../../sdk/engine/src/index.ts';
import { startWorkbench } from '../fixtures/plain-three-workbench/main.js';
import { pumpScene } from '../helpers/pumpScene.js';

function manualFrames() {
  const pending = new Map();
  let nextId = 0;
  return {
    requestAnimationFrame(callback) { pending.set(++nextId, callback); return nextId; },
    cancelAnimationFrame(id) { pending.delete(id); },
    draw(timestamp) {
      const callbacks = [...pending.values()];
      pending.clear();
      callbacks.forEach(callback => callback(timestamp));
    },
  };
}

it('adopts an unmodified multi-file Three.js host through the public Engine SDK', async () => {
  const scheduler = manualFrames();
  const renderer = { render: vi.fn(), setSize: vi.fn(), dispose: vi.fn(), extensions: { has: () => false } };
  const host = startWorkbench({ scheduler, renderer });
  const originalChildren = [...host.scene.children];
  const originalMeshes = [host.parcel, host.bench, host.floor].map(mesh => [mesh, mesh.parent, mesh.geometry, mesh.material]);
  const attach = () => AgentScape.attach({
    scene: host.scene, camera: host.camera, renderer, autoStart: false, walkableMesh: host.floor,
  });
  let session;
  try {
    scheduler.draw(0);
    expect(renderer.render).toHaveBeenCalledExactlyOnceWith(host.scene, host.camera);
    session = await attach();
    const { scene } = session;
    expect(scene.native.renderer).toBe(renderer);
    expect(scene.native.camera).toBe(host.camera);
    const [candidate] = scene.native.semantics.scan({ query: 'Parcel' }).items;
    expect(candidate).toMatchObject({ objectUuid: host.parcel.uuid, category: 'unknown', binding: null });
    const target = { id: 'load', nodePath: candidate.nodePath, objectUuid: candidate.objectUuid, mass: 1 };
    expect(() => scene.native.bindScannedCarryable({ ...target, objectUuid: host.bench.uuid })).toThrow('CONFLICT');
    expect(scene.native.semantics.scan({ query: 'Parcel' }).items[0].binding).toBeNull();
    scene.native.bindScannedCarryable(target);
    expect(scene.native.semantics.scan({ query: 'Parcel' }).items[0].binding).toMatchObject({ id: 'load', physicsRegistered: true });
    scene.native.bindComponent({
      id: 'support', object: host.bench, physics: { body: 'fixed', colliders: 'mesh-bounds' },
      surfaces: [{ id: 'top', localPosition: [0, .4, 0], size: [1.1, 1.1] }],
    });
    await scene.addModel({ id: 'actor', asset: 'builtin://agent', position: [0, 0, 0] });
    for (let i = 0; i < 30; i++) scene.step();

    const run = ({ id }) => pumpScene(scene, scene.waitJob(id), { maxSteps: 2000 });
    const invoke = (name, target, args = {}) => run(scene.interact({
      action: 'invoke', name, target, args, actor: 'actor', source: 'native-physics',
    }));
    const receipt = (targetId, capability) => scene.verify([{
      id: 'receipt', kind: 'interaction-verified', targetId, capability, source: 'native-physics',
    }]).verification.status;

    expect(await invoke('pickup', 'load')).toMatchObject({ status: 'succeeded', result: { value: { status: 'held' } } });
    expect(receipt('load', 'PICKUP')).toBe('verified');
    expect(await run(scene.interact({ action: 'navigate', actor: 'actor', position: [1.25, 0, -.8] })))
      .toMatchObject({ status: 'succeeded', result: { value: { status: 'arrived', heldId: 'load' } } });
    expect(receipt('load', 'CARRY')).toBe('verified');
    expect(await invoke('place', 'support', { surfaceId: 'top' })).toMatchObject({
      status: 'succeeded', result: { value: {
        status: 'placed', settled: true, supportVerified: true, physicsVerified: true, support: { contactVerified: true },
      } },
    });
    expect(receipt('support', 'PLACE')).toBe('verified');
    expect(scene.verify([{
      id: 'on-support', kind: 'relation-exists', subject: 'load', predicate: 'ON', object: 'support', surfaceId: 'top',
    }]).value.checks[0]).toMatchObject({
      verified: true, source: 'physics-support', evidenceKind: 'solver-contact+spatial-geometry',
    });
    expect(host.parcel.position.y).toBeCloseTo(.93, 1);

    scene.frame(16);
    expect(renderer.render).toHaveBeenCalledTimes(1); // The overlay never owns rendering.
    scheduler.draw(16);
    expect(renderer.render).toHaveBeenCalledTimes(2);
    const overlay = scene.native.root;
    session.close();
    session = null;
    expect(overlay.parent).toBeNull();
    expect(host.scene.children).toEqual(originalChildren);
    for (const [mesh, parent, geometry, material] of originalMeshes) {
      expect(mesh.parent).toBe(parent);
      expect(mesh.geometry).toBe(geometry);
      expect(mesh.material).toBe(material);
    }
    expect(renderer.dispose).not.toHaveBeenCalled();
    host.resize(640, 320);
    scheduler.draw(32);
    expect(renderer.setSize).toHaveBeenCalledExactlyOnceWith(640, 320);
    expect(renderer.render).toHaveBeenCalledTimes(3);
    expect(host.camera.aspect).toBe(2);

    session = await attach();
    expect(host.scene.children).toEqual([...originalChildren, session.scene.native.root]);
    expect(session.scene.native.semantics.scan({ query: 'Parcel' }).items[0].binding).toBeNull();
  } finally {
    session?.close();
    host.stop();
  }
});
