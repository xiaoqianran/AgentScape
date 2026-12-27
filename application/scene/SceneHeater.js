// Explicit trusted local host composition, never an actor/model action.
import {managedHostWorld} from './ManagedHostBindings.js';
import {bindHeater} from '../../modules/world/runtime/systems/SurfaceConditions.js';
const fail=code=>{throw Object.assign(new Error(code),{code});};

export function mountSceneHeater(scene,{id,watts,nodeId='root'}={}){
  const world=managedHostWorld(scene);world.assertWritable();
  const record=typeof id==='string'&&world.store.has(id)?world.store.get(id):null;
  if(!record||record.active===false||!world.thermal?.has(id))fail('HEATER_BINDING_REQUIRED');
  const heater=bindHeater(world.thermal,id,{watts,nodeId});
  const current=()=>world.store.has(id)&&world.store.get(id)===record;
  let disposed=false,stopStore,stopDisposing,stopActivation;
  const check=()=>{if(disposed||world.disposed||!current()||scene.getLifecycleState()==='closed')fail('HEATER_BINDING_STALE');};
  function dispose(){
    if(disposed)return;heater.dispose();disposed=true;stopStore?.();stopDisposing?.();stopActivation?.();
  }
  try{
    stopStore=world.store.observe((key,next)=>{if(key===id&&next!==record)dispose();});
    stopDisposing=world.events.on('world.disposing',dispose);
    stopActivation=world.events.on('object.activation',event=>{
      if(event.id===id&&event.active===false&&current()){
        // Residency retains the exact thermal node. Stop its contribution
        // without transferring the grant or silently treating it as retired.
        try{heater.setPowered(false);}catch{/* Readback remains unverified. */}
      }
    });
  }catch(error){dispose();throw error;}
  return Object.freeze({
    readPowered(){check();const on=heater.readPowered();if(on&&record.active===false)fail('HEATER_BINDING_INACTIVE');return on;},
    setPowered(on){check();world.assertWritable();if(on&&record.active===false)fail('HEATER_BINDING_INACTIVE');heater.setPowered(on);},
    isRetired:heater.isRetired,
    dispose
  });
}
