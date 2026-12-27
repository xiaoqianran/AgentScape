import { disposeObject3D } from './disposeObject3D.js';

// A detached view owns its nodes, never the host's camera, scene or renderer.
export function createThreeView({scene, camera, renderer, instantiate, release=disposeObject3D, update}) {
  const nodes = new Map();
  function remove(id) {
    const entry=nodes.get(id);
    if (!entry) return;
    nodes.delete(id);
    entry.node.removeFromParent();
    release(entry.node);
  }
  return {
    sync({upsert, removed}) {
      for (const id of removed) remove(id);
      for (const row of upsert) {
        const {id,assetId,transform,active}=row;
        if (!active) { remove(id); continue; }
        if (nodes.get(id)?.assetId !== assetId) remove(id);
        if (!nodes.has(id)) {
          const node=instantiate(assetId,id);
          if (!node?.isObject3D || node.parent) throw new TypeError('Expected a detached Object3D');
          scene.add(node);
          nodes.set(id,{assetId,node});
        }
        const {node}=nodes.get(id);
        node.position.fromArray(transform.position);
        node.quaternion.fromArray(transform.quaternion);
        node.scale.fromArray(transform.scale);
        update?.(node,row);
      }
    },
    render:()=>renderer.render(scene,camera),
    dispose() { for (const id of nodes.keys()) remove(id); }
  };
}
