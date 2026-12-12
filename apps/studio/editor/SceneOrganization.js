const STEPS=[0,0.01,0.05,0.1,0.25,0.5,1];
const SNAP_KEY='agentscape.studio.snap.v1';
function preference(key,fallback){
  try{return JSON.parse(globalThis.localStorage?.getItem(key)??'null')??fallback;}
  catch{return fallback;}
}

export class SceneOrganization {
  constructor(editor){
    this.editor=editor;
    this.groups=new Map();
    this.locked=new Set();
    this.hidden=new Map();
    this.localOverrides=new Map();
    const step=preference(SNAP_KEY,.05);
    this.snap=STEPS.includes(step)?step:.05;
    this.stops=['scene.restored','environment.replaced','scene.cleared'].map(event=>
      editor.runtime.events.on(event,()=>this.restore()));
  }

  members(id){
    return (this.groups.get(id)||[id]).filter(key=>this.editor.runtime.store.has(key));
  }

  flags(id){
    return {locked:this.locked.has(id),hidden:this.hidden.has(id),grouped:this.groups.has(id),
      frozen:this.editor.runtime.store.has(id)&&this.editor.runtime.store.get(id).state?.physicsFrozen===true};
  }

  blocked(ids){
    return ids.some(id=>this.locked.has(id)||this.hidden.has(id));
  }

  savePreference(key,value){
    try{
      globalThis.localStorage.setItem(key,JSON.stringify(value));
      this.localOverrides.delete(key);
    }catch{
      this.localOverrides.set(key,value);
      this.editor.runtime.events.emit('editor.preferenceFailed',{});
    }
  }

  setSnap(value){
    if(!STEPS.includes(value))return;
    this.snap=value;
    this.editor.transform.setTranslationSnap(value||null);
    this.savePreference(SNAP_KEY,value);
  }

  async change(action){
    const {editor}=this;
    const {runtime,selectedIds:ids}=editor;
    if(!ids.length||editor.interactionMode!=='edit'||editor.transform.dragging)return;
    if(action==='hide'||action==='show'){
      for(const id of ids){
        const object=runtime.store.get(id).object;
        if(action==='hide'){
          if(!this.hidden.has(id))this.hidden.set(id,{object,visible:object.visible});
          object.visible=false;
        }else if(this.hidden.has(id)){
          object.visible=this.hidden.get(id).visible;
          this.hidden.delete(id);
        }
      }
      this.savePreference(this.key,[...this.hidden.keys()]);
    }else{
      if(!['group','ungroup','lock','unlock','freeze','thaw'].includes(action))return;
      const group=action==='group'&&ids.length>1?crypto.randomUUID():null;
      await runtime.mutate('editor:'+action,()=>{
        let changed=false;
        for(const id of ids){
          const record=runtime.store.get(id);
          const state=record.state;
          if(action==='group'||action==='ungroup'){
            if(group)state.studioGroup=group;
            else delete state.studioGroup;
          }else if(action==='lock')state.studioLocked=true;
          else if(action==='unlock')delete state.studioLocked;
          else {
            const frozen=action==='freeze';
            if(!runtime.physics?.setFrozen?.(id,frozen))continue;
            if(frozen)state.physicsFrozen=true;
            else delete state.physicsFrozen;
            runtime.invalidateNavigationForObject?.(id,'physics.freeze');
          }
          changed=true;
        }
        if(!changed)throw new Error('请选择未被持有的动态刚体');
      },{source:'editor',ids});
      if(!editor.runtime)return;
      this.index();
    }
    if(editor.selectedIds.length===ids.length && ids.every((id,i)=>editor.selectedIds[i]===id))editor.selectMany(ids);
    runtime.events.emit('editor.organization',{ids});
  }

  index(){
    this.groups.clear();
    this.locked.clear();
    const groups=new Map();
    for(const [id,{state}] of this.editor.runtime.store.list()){
      if(state?.studioLocked===true)this.locked.add(id);
      const key=state?.studioGroup;
      if(typeof key!=='string'||!key)continue;
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(id);
    }
    for(const ids of groups.values())if(ids.length>1)for(const id of ids)this.groups.set(id,ids);
  }

  restore(){
    const {runtime}=this.editor;
    this.index();
    this.key='agentscape.studio.hidden.v1:'+encodeURIComponent(this.sceneKey?.()||runtime.environment?.id||'default');
    const saved=this.localOverrides.get(this.key)??preference(this.key,[]);
    for(const [id,previous] of this.hidden){
      if(runtime.store.has(id)&&runtime.store.get(id).object===previous.object)previous.object.visible=previous.visible;
    }
    this.hidden=new Map();
    if(Array.isArray(saved))for(const id of saved){
      if(typeof id!=='string'||!runtime.store.has(id))continue;
      const object=runtime.store.get(id).object;
      this.hidden.set(id,{object,visible:object.visible});
      object.visible=false;
    }
  }

  dispose(){
    for(const stop of this.stops)stop?.();
    const {store}=this.editor.runtime;
    for(const [id,{object,visible}] of this.hidden)if(store.has(id)&&store.get(id).object===object)object.visible=visible;
  }
}
