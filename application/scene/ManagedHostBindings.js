// Private application composition: managed SDK callers receive only the facade.
// A trusted local host may bind a transport to the exact existing runtime.
const bindings=new WeakMap();
export function bindManagedHost(scene,world){
  const binding={world,stop:null};
  bindings.set(scene,binding);
  binding.stop=world.events.on('world.disposing',()=>releaseManagedHost(scene));
}
export function aliasManagedHost(scene,alias){
  const binding=bindings.get(scene);
  if(binding?.world)bindings.set(alias,binding);
}
export function releaseManagedHost(scene){
  const binding=bindings.get(scene);
  if(!binding)return;
  bindings.delete(scene);
  // Invalidate every facade alias without retaining a closed runtime.
  binding.world=null;
  binding.stop?.();
  binding.stop=null;
}
export function managedHostWorld(scene){
  const world=bindings.get(scene)?.world;
  if(!world||world.disposed||scene.getLifecycleState()==='closed')throw Error('MANAGED_HOST_UNAVAILABLE');
  return world;
}
