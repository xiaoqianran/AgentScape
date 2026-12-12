// Editor-only state. Never serialize visibility or grouping into the runtime document.
export class SceneOrganization {
  constructor(editor){
    this.editor=editor;
    this.groups=new Map();
    this.locked=new Set();
    this.hidden=new Map();
    this.snap=0.05;
    this.stop=editor.runtime.events.on('scene.restored',()=>this.restore());
  }

  members(id){
    return (this.groups.get(id)||[id]).filter(key=>this.editor.runtime.store.has(key));
  }

  flags(id){
    return {locked:this.locked.has(id),hidden:this.hidden.has(id),grouped:this.groups.has(id)};
  }

  blocked(ids){
    return ids.some(id=>this.locked.has(id)||this.hidden.has(id));
  }

  setSnap(value){
    if(![0,0.01,0.05,0.1,0.25,0.5,1].includes(value))return;
    this.snap=value;
    this.editor.transform.setTranslationSnap(value||null);
  }

  change(action){
    const {editor}=this;
    const ids=editor.selectedIds;
    if(!ids.length||editor.interactionMode!=='edit'||editor.transform.dragging)return;
    if(action==='group'||action==='ungroup'){
      for(const id of ids)for(const member of this.groups.get(id)||[])this.groups.delete(member);
      if(action==='group' && ids.length>1)for(const id of ids)this.groups.set(id,ids);
    }else if(action==='lock'||action==='unlock'){
      for(const id of ids){
        if(action==='lock')this.locked.add(id);
        else this.locked.delete(id);
      }
    }else if(action==='hide'||action==='show'){
      for(const id of ids){
        const object=editor.runtime.store.get(id).object;
        if(action==='hide'){
          if(!this.hidden.has(id))this.hidden.set(id,object.visible);
          object.visible=false;
        }else if(this.hidden.has(id)){
          object.visible=this.hidden.get(id);
          this.hidden.delete(id);
        }
      }
    }
    editor.selectMany(ids);
    editor.runtime.events.emit('editor.organization',{ids});
  }

  restore(){
    const {runtime}=this.editor;
    const key=this.sceneKey?.()??runtime.environment?.id;
    if(this.key!==key){
      this.hidden.clear();
      this.groups.clear();
      this.locked.clear();
      this.key=key;
    }
    for(const id of this.hidden.keys())if(runtime.store.has(id))runtime.store.get(id).object.visible=false;
  }

  dispose(){
    this.stop?.();
    const {store}=this.editor.runtime;
    for(const [id,visible] of this.hidden)if(store.has(id))store.get(id).object.visible=visible;
  }
}
