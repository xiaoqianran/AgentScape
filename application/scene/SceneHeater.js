// Explicit trusted local host composition, never an actor/model action.
import {managedHostWorld} from './ManagedHostBindings.js';
import {bindHeater} from '../../modules/world/runtime/systems/SurfaceConditions.js';
const fail=code=>{throw Object.assign(new Error(code),{code});};

export function mountSceneHeater(scene,{id,watts,nodeId='root'}={}){
  const world=managedHostWorld(scene);world.assertWritable();
  const record=typeof id==='string'&&world.store.has(id)?world.store.get(id):null;
  if(!record||record.active===false||!world.thermal?.has(id))fail('HEATER_BINDING_REQUIRED');
  const heater=bindHeater(world.thermal,id,{watts,nodeId});
  const current=()=>world.store.has(id)&&world.store.get(id)===record&&record.active!==false;
  let disposed=false,stopStore,stopDisposing;
  const check=()=>{if(disposed||world.disposed||!current()||scene.getLifecycleState()==='closed')fail('HEATER_BINDING_STALE');};
  function dispose(){
    if(disposed)return;disposed=true;stopStore?.();stopDisposing?.();heater.dispose();
  }
  try{
    stopStore=world.store.observe((key,next)=>{if(key===id&&next!==record)dispose();});
    stopDisposing=world.events.on('world.disposing',dispose);
  }catch(error){dispose();throw error;}
  return Object.freeze({
    readPowered(){check();return heater.readPowered();},
    setPowered(on){check();world.assertWritable();heater.setPowered(on);},
    dispose
  });
}
