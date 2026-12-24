import { describe, expect, it } from 'vitest';
import { buildStarterScene, highlightSelection } from '../../apps/spline-home/src/components/SceneViewport.jsx';
import { disposeObject3D } from '../../modules/rendering/disposeObject3D.js';

describe('prototype 3D scene', () => {
  it('preserves all starter pickable meshes, animation and unique selection', () => {
    const { root, animate } = buildStarterScene();
    try {
      expect(root.children.map(node => node.name)).toEqual(['Ground', 'Grid', 'sphere blue', 'sphere pink', 'sphere yellow', 'ring gold', 'cube glow', 'cup', 'Ground deck']);
      const sphere = root.getObjectByName('sphere yellow');
      const ring = root.getObjectByName('ring gold');
      expect(ring.material.color.equals(sphere.material.color)).toBe(true);
      expect(ring.material).not.toBe(sphere.material);
      for (const selected of ['sphere yellow', 'ring gold', 'Ground', 'missing']) {
        highlightSelection(root, selected);
        expect(root.children.filter(node => node.isMesh && node.material.emissiveIntensity > 0).map(node => node.name)).toEqual(selected === 'missing' ? [] : [selected]);
      }
      animate(1);
      expect(root.getObjectByName('sphere blue').position.y).toBeCloseTo(1.15 + Math.sin(1.4) * 0.08);
      expect(ring.rotation.z).toBeCloseTo(0.25);
    } finally {
      expect(disposeObject3D(root)).toEqual({ geometries:9, materials:9, textures:0 });
    }
  });
});
