import { describe, expect, it, vi } from 'vitest';
import { AnimationClip, AnimationMixer, BoxGeometry, Group, Mesh, MeshBasicMaterial, NumberKeyframeTrack, Scene, Vector3 } from 'three';
import { AgentScape } from '../../sdk/typescript/src/index.ts';

describe('host-owned Three.js lifecycle', () => {
  it('reports the final hierarchy if a reader reparents this or an earlier object', () => {
    const scene = new Scene(), foreign = new Scene(), first = new Group(), second = new Group();
    scene.add(first, second);
    const world = AgentScape.attach(scene);
    world.register(first, { id: 'first' });
    world.register(second, { id: 'second', read() { foreign.add(first, second); return {}; } });
    expect(world.inspect('second').attached).toBe(false);
    scene.add(first, second);
    expect(world.list({ attachedOnly: true })).toEqual([]);
    scene.add(first, second);
    expect(world.list().map(({ attached }) => attached)).toEqual([false, false]);
    world.dispose();
  });

  it('keeps explicit identities independent of host transforms, meshes, clones and animation', async () => {
    const scene = new Scene(), parent = new Group(), root = new Group();
    parent.position.x = 10;
    scene.add(parent, root);
    const material = new MeshBasicMaterial(), geometry = new BoxGeometry();
    const original = new Mesh(geometry, material);
    const onDispose = vi.fn();
    geometry.addEventListener('dispose', onDispose); material.addEventListener('dispose', onDispose);
    root.add(original);
    const world = AgentScape.attach(scene);
    const release = world.register(root, { id: 'drawer',
      read: () => root.getWorldPosition(new Vector3()).x,
      actions: { visibleChild: (_, { object }) => object.children[0] } });
    parent.add(root); root.position.x = 2;
    expect(world.inspect('drawer').state).toBe(12);
    const clip = new AnimationClip('slide', 1, [new NumberKeyframeTrack('.position[x]', [0, 1], [2, 4])]);
    const mixer = new AnimationMixer(root); mixer.clipAction(clip).play(); mixer.update(.25);
    expect(world.inspect('drawer').state).toBeCloseTo(12.5);
    const replacement = original.clone(); root.remove(original); root.add(replacement);
    expect(await world.invoke('drawer', 'visibleChild')).toBe(replacement);
    const clone = root.clone(); scene.add(clone);
    expect(world.getObject(clone)).toBeNull();
    world.register(clone);
    expect(world.getObject(clone.uuid)).toBe(clone);
    parent.remove(root);
    expect(world.list({ attachedOnly: true }).map(e => e.id)).toEqual([clone.uuid]);
    expect(world.inspect('drawer').attached).toBe(false);
    parent.add(root);
    expect(world.getObject('drawer')).toBe(root);
    expect(release()).toBe(true);
    world.register(replacement, { id: 'drawer' });
    expect(release()).toBe(false);
    expect(world.getObject('drawer')).toBe(replacement);
    world.dispose();
    expect(root.parent).toBe(parent); expect(replacement.parent).toBe(root);
    expect(replacement.geometry).toBe(geometry); expect(replacement.material).toBe(material);
    expect(onDispose).not.toHaveBeenCalled();
    mixer.update(.25); expect(root.position.x).toBeCloseTo(3);
    mixer.stopAllAction(); mixer.uncacheRoot(root); geometry.dispose(); material.dispose();
  });
});
