import { setImmediate } from 'node:timers/promises';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { attachNativeScene } from '../../application/native-scene/NativeSceneHost.js';
import { createLoft } from '../../examples/rehearsal-loft/loft.js';

async function openLoft({ removeTreads = false } = {}) {
  const scene = new THREE.Scene();
  const loft = createLoft({ THREE, scene });
  if (removeTreads) {
    // Keep the landing, guard and decorative stair details; remove only the
    // physical stair meshes that connect the two floors.
    const [architecture] = loft.staticMeshes;
    const treads = architecture.children.filter(mesh => mesh.name.startsWith('Stair tread '));
    expect(treads).toHaveLength(12);
    architecture.remove(...treads);
  }
  const host = await attachNativeScene({
    scene, camera: new THREE.PerspectiveCamera(),
    renderer: { render() {}, extensions: { has: () => false } },
    autoStart: false, staticMeshes: loft.staticMeshes
  });
  try {
    const actor = 'performer';
    await host.scene.addModel({ id: actor, asset: 'builtin://agent', position: loft.start });
    for (let i = 0; i < 30; i += 1) host.scene.step();
    return { loft, host, actor };
  } catch (error) {
    host.close();
    throw error;
  }
}

async function navigate({ host, actor }, position) {
  const current = () => host.world.physics.getPosition(actor);
  const route = await host.world.navigation.findPath(current(), position);
  const job = host.scene.interact({ action: 'navigate', actor, position });
  const heights = [current()[1]];
  for (let i = 0; i < 3000 && host.scene.getJob(job.id).status === 'running'; i += 1) {
    host.scene.step();
    heights.push(current()[1]);
    if (i % 12 === 0) await setImmediate();
    else await Promise.resolve();
  }
  expect(host.scene.getJob(job.id).status).not.toBe('running');
  return { route, terminal: await host.scene.waitJob(job.id), heights, position: current() };
}

describe('rehearsal loft physical navigation', () => {
  it('walks the twelve solid treads, then crosses the upper floor toward the piano', async () => {
    const fixture = await openLoft();
    try {
      const top = await navigate(fixture, fixture.loft.top);
      expect(top.route.reachable).toBe(true);
      expect(top.terminal.status).toBe('succeeded');
      expect(top.heights[0]).toBeLessThan(.1);
      expect(top.position[1]).toBeCloseTo(1.94, 1);
      const floor = 0.16;
      for (let rung = 1; rung <= 12; rung += 1) {
        const feet = floor * rung + .02; // Character-controller separation.
        expect(top.heights.some(y => Math.abs(y - feet) < .015)).toBe(true);
      }
      const maxFrameRise = Math.max(...top.heights.slice(1).map((y, i) => y - top.heights[i]));
      expect(maxFrameRise).toBeLessThan(.22);

      const [x, y, z] = fixture.loft.piano;
      const towardPiano = await navigate(fixture, [x, y, z + 1.82]);
      expect(towardPiano.route.reachable).toBe(true);
      expect(towardPiano.terminal.status).toBe('succeeded');
      expect(Math.min(...towardPiano.heights)).toBeGreaterThan(1.85);
      expect(towardPiano.position[0]).toBeLessThan(-2.9);
    } finally {
      fixture.host.close();
    }
  }, 20000);

  it('cannot enter the gallery when the physical treads are absent', async () => {
    const fixture = await openLoft({ removeTreads: true });
    try {
      const top = await navigate(fixture, fixture.loft.top);
      expect(top.route.reachable).toBe(false);
      expect(top.terminal.status).toBe('failed');
      expect(top.position).toEqual(top.position.map((_, i) => expect.closeTo(fixture.loft.start[i], 2)));
    } finally {
      fixture.host.close();
    }
  }, 20000);
});
