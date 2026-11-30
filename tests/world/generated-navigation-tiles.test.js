import { RecastNavigationBackend } from '../../modules/navigation/RecastNavigationBackend.js';
import { expect, it } from 'vitest';
import { loadGeneratedWorld } from '../../modules/world/generated/GeneratedWorldLoader.js';
import { NavigationSystem } from '../../modules/world/runtime/systems/NavigationSystem.js';

function ground(x) {
  const ply = [
    'ply', 'format ascii 1.0', 'element vertex 4', 'property float x', 'property float y', 'property float z',
    'element face 2', 'property list uchar int vertex_indices', 'end_header',
    [x,0,-4], [x+8,0,-4], [x+8,0,4], [x,0,4], [3,0,2,1], [3,0,3,2]
  ].map(line => Array.isArray(line) ? line.join(' ') : line).join('\n') + '\n';
  return { format: 'ply', data: new TextEncoder().encode(ply) };
}

it('routes across touching navigation files with Recast and keeps visual geometry independent', async () => {
  const world = await loadGeneratedWorld({ mesh: ground(100), navigation: { tiles: [ground(-8), ground(0)] } });
  const navigation = new NavigationSystem({ backend: new RecastNavigationBackend(), environmentRoots: [world.navigationRoot] });
  try {
    const route = await navigation.findPath([-6,0,0], [6,0,0]);
    expect(route).toMatchObject({ reachable: true, sameIsland: true });
    expect(route.path[0][0]).toBeCloseTo(-6);
    expect(route.path.at(-1)[0]).toBeCloseTo(6);
    expect(world.generated.navigation.tiles).toHaveLength(2);
    expect(world.colliders[0].vertices[0]).toBe(100);
  } finally { navigation.dispose(); world.dispose(); }
});
