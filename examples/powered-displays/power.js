import { displayStateCodec } from 'agentscape3d-extras/display';

// A trusted local plugin. Core supplies semantic discovery, dispatch and cleanup.
// The host owns the mesh, chooses the data source, and authenticates its caller.
export const powerPlugin = {
  manifest: { id: 'example.power', version: '1.0.0', apiVersion: 1,
    requires: { capabilities: ['display.surface'] }, provides: ['example.power'] },
  install(world, { devices, controls }, scope) {
    for (const { id, mesh, display, initial = {visible:true} } of devices) {
      let {visible} = displayStateCodec.parse(initial);
      const material=mesh.material, previous=material.visible;
      const read = () => ({visible});
      const set = value => {
        if (typeof value !== 'boolean') throw new TypeError('Expected boolean power');
        display.setVisible(value);
        visible = value;
        return read();
      };
      scope.defer(world.register(mesh, {id, type:'screen', read, actions:{setPower:set}}));
      scope.defer(() => { if (mesh.material===material) display.setVisible(previous); });
      set(visible);
      // The host may hand this closure to an authorized view. It cannot retarget
      // another device; uninstall invalidates it even if this same id is reused.
      controls.set(id, value => world.invoke(mesh, 'setPower', value, {signal:scope.signal}));
      scope.defer(() => controls.delete(id));
    }
  },
};
