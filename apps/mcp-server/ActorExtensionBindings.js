// Optional trusted-host API. Extension code never receives the mutable grant, its digest,
// Studio session, observation cache, request receipts, or the owning role registry.
export function actorExtensionBindings(registry){
  const byRole=new WeakMap(),byHandle=new WeakMap();
  function handle(role){
    if(!role)return null;
    if(!byRole.has(role)){
      const {owner,actorId,worldId,worldSessionId}=role;
      const view=Object.freeze({owner,actorId,worldId,worldSessionId});
      byRole.set(role,view);byHandle.set(view,role);
    }
    return byRole.get(role);
  }
  const bindings=Object.freeze({
    authenticate:token=>typeof token==='string'?handle(registry.authenticate(token)):null,
    active:view=>byHandle.has(view)&&registry.active(byHandle.get(view)),
  });
  return {handle,bindings};
}
