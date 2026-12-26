import { SceneOrganization } from './SceneOrganization.js';
import { bindMarquee,batchEdit,focusObjects } from './SceneSelection.js';
import { getAuthoringObjectId } from '../../../application/world-authoring/AuthoringIdentity.js';
import { resolvePointerSelection } from './PointerSelection.js';
import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';

const sameSelection = (a,b) => (
  a === b || (a?.source === b?.source && a?.id === b?.id)
);

export class EditorController {
  constructor(runtime, {
    getAuthoringRoot = ()=>null,
    getSelection = null,
    setSelection = null
  } = {}) {
    this.runtime = runtime;
    this.getAuthoringRoot=getAuthoringRoot;
    this.interactionMode = 'edit';

    let localSelection=null;
    this.getSelection = typeof getSelection === 'function' ? getSelection : () => localSelection;
    this.setSelection = typeof setSelection === 'function'
      ? setSelection
      : (selection) => { localSelection=selection; };

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.box = new THREE.BoxHelper(undefined, 0x7aa2ff);
    this.box.visible = false;
    this.dragBlocked = false;
    this.runtime.rendering.addDecoration(this.box);
    // A patch clears and rebuilds the tree in one turn. Resolve IDs only after both events.
    this.stopAuthoringChange=runtime.events.on('authoring.changed',()=>{
      if(this.selection?.source!=='authoring'||this.rebindPending)return;
      this.rebindPending=true;
      queueMicrotask(()=>{
        this.rebindPending=false;
        if(this.runtime&&this.selection?.source==='authoring')this.rebindSelection();
      });
    });

    const viewport = runtime.rendering?.viewport?.();
    if (!viewport) throw new Error('EditorController requires an initialized RenderingSystem viewport');
    this.camera = viewport.camera;
    this.element = viewport.element;
    this.controls = viewport.controls;
    this.organization=new SceneOrganization(this);
    this.extraBoxes=[];
    this.stopMarquee=bindMarquee(this);

    this.transform = new TransformControls(this.camera, this.element);
    this.transform.setMode('translate');
    this.transform.setTranslationSnap(this.organization.snap||null);
    this.transform.setRotationSnap(THREE.MathUtils.degToRad(5));
    this.transformHelper = this.transform.getHelper();
    runtime.rendering.addDecoration(this.transformHelper);

    this.onPointerDown = (event) => {
      if (event.button===0 && this.element.classList?.contains('asset-placement-armed')) {
        this.clickStart = null;
        return;
      }
      const context=event.button===2 && this.interactionMode==='edit' && !this.runtime.rendering.creativeView;
      this.clickStart = context || (event.button===0 && !this.transform.axis)
        ? { x:event.clientX, y:event.clientY, id:event.pointerId, context } : null;
    };
    this.onPointerUp = (event) => {
      const start = this.clickStart;
      this.clickStart = null;
      if (start && start.id === event.pointerId && Math.hypot(event.clientX-start.x,event.clientY-start.y)<6) {
        if (start.context && (this.interactionMode!=='edit' || this.transform.dragging || this.runtime.rendering.creativeView)) return;
        this.pick(event,!start.context && (event.ctrlKey || event.metaKey),start.context);
        if (start.context) this.runtime.events.emit('editor.context',{x:event.clientX,y:event.clientY,selection:this.selection});
      }
    };
    this.onPointerMove = (event) => {
      const start=this.clickStart;
      if(start && Math.hypot(event.clientX-start.x,event.clientY-start.y)>=6)this.clickStart=null;
    };
    this.onPointerCancel = () => { this.clickStart = null; this.cancelDrag(); };
    this.element.addEventListener('pointerdown', this.onPointerDown);
    this.element.addEventListener('pointerup', this.onPointerUp);
    this.element.addEventListener('pointermove', this.onPointerMove);
    this.element.addEventListener('pointercancel', this.onPointerCancel);

    this.transform.addEventListener('dragging-changed', ({ value }) => {
      this.controls.enabled = !value;
      const selectedId=this.selectedId;
      if (value) {
        if (!selectedId) return;
        this.dragBlocked = this.selectedIds.some(id=>runtime.store.get(id).state?.heldBy || runtime.interactions?.isHeld?.(id) || runtime.interactions?.carry?.agentHeld?.has(id)) || !runtime.beginMutation('editor:' + this.transform.getMode());
        if (this.dragBlocked) {
          this.transform.reset();
          this.controls.enabled = true;
          return;
        }
        this.drag={id:selectedId,poses:new Map()};
        try {
          for(const id of this.selectedIds){
            const object=runtime.store.get(id).object;
            runtime.commands.beginTransform(id);
            this.drag.poses.set(id,{position:object.position.toArray(),quaternion:object.quaternion.toArray(),scale:object.scale.x});
          }
        }
        catch(error) { this.cancelDrag(); throw error; }
      } else if (this.dragBlocked) {
        this.dragBlocked = false;
      } else if (this.drag) {
        const {id}=this.drag;
        try {
          for(const key of this.drag.poses.keys())runtime.commands.endTransform(key);
          runtime.commitMutation({ source:'editor', id, mode:this.transform.getMode() });
          this.drag=null;
        } catch(error) { this.cancelDrag(); throw error; }
      }
    });
    this.transform.addEventListener('objectChange', () => {
      const selectedId=this.drag?.id;
      if (!selectedId || this.dragBlocked) return;
      const object=runtime.store.get(selectedId).object;
      try {
        runtime.commands.transform(selectedId,{
          position:object.position.toArray(),
          quaternion:object.quaternion.toArray(),
          scale:object.scale.toArray()
        },{source:'editor'});
        const origin=this.drag.poses.get(selectedId).position;
        for(const [id,pose] of this.drag.poses){
          if(id===selectedId)continue;
          const position=pose.position.map((v,i)=>v+object.position.getComponent(i)-origin[i]);
          runtime.commands.transform(id,{position},{source:'editor'});
        }
        for(const box of this.extraBoxes)box.update();
        runtime.events.emit('editor.transform', { id:selectedId, mode:this.transform.getMode() });
        this.box.update();
      } catch (error) { this.cancelDrag(); throw error; }
    });
  }

  cancelDrag() {
    if (!this.drag) return;
    const {poses}=this.drag;
    this.drag=null;
    try {
      this.transform.dragging=false;
      for(const [id,pose] of poses){
        this.runtime.commands.endTransform(id);
        this.runtime.commands.transform(id,pose,{source:'editor-cancel'});
      }
    } finally {
      this.runtime.cancelEditorMutation();
      this.controls.enabled=true;
    }
  }

  get selection() {
    return this.getSelection?.() || null;
  }

  get selectedId() {
    const selection=this.selection;
    return selection?.source === 'runtime' ? selection.id : null;
  }

  get selectedIds(){
    return this.selection?.ids || (this.selectedId?[this.selectedId]:[]);
  }

  selectMany(ids){
    const expanded=new Set();
    for(const id of ids){
      if(!expanded.has(id))for(const member of this.organization.members(id))expanded.add(member);
    }
    const valid=[...expanded];
    this.selectSelection(valid.length>1?{source:'runtime',id:valid.at(-1),ids:valid}:
      valid.length?{source:'runtime',id:valid[0]}:null);
  }

  toggleSelection(id){
    const ids=this.selectedIds;
    const members=this.organization.members(id);
    this.selectMany(ids.includes(id)?ids.filter(v=>!members.includes(v)):[...ids,id]);
  }

  focusSelection(){focusObjects(this);}
  alignSelection(axis){return batchEdit(this,'align',axis);}

  pick(event,add=false,context=false) {
    if (this.transform.dragging) return;
    const rect = this.element.getBoundingClientRect();
    this.pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, this.camera);

    const replacement=this.runtime.rendering.replacementScene();
    const authoringRoot=this.getAuthoringRoot?.();
    const roots = replacement ? [replacement] : this.runtime.store.list().map(([, record]) => record.object);
    if(!replacement){
      if(this.runtime.environment?.root)roots.push(this.runtime.environment.root);
      if(authoringRoot && this.runtime.rendering.authoringScenes.get(authoringRoot)==='overlay')roots.push(authoringRoot);
    }
    const hits = this.raycaster.intersectObjects(roots, true);
    const hit=resolvePointerSelection(hits,this.runtime.environment);
    if(context && hit?.source==='runtime' && this.selectedIds.includes(hit.id))return;
    if(add && this.interactionMode==='edit'){
      if(hit?.source==='runtime')this.toggleSelection(hit.id);
      return;
    }
    if(hit?.source==='runtime')this.select(hit.id);
    else this.selectSelection(hit);
  }

  select(id) {
    if(id && this.interactionMode==='edit' && this.organization?.groups.has(id))return this.selectMany([id]);
    return this.selectSelection(id ? {source:'runtime',id} : null);
  }

  selectSelection(next, { rebind=false } = {}) {
    if(next && !['runtime','environment','authoring'].includes(next.source))throw new TypeError('Unknown selection source');
    if(next?.source==='runtime' && this.organization){
      const ids=next.ids||[next.id];
      const locked=ids.some(id=>this.organization.locked.has(id));
      const hidden=ids.some(id=>this.organization.hidden.has(id));
      const frozen=ids.some(id=>this.runtime.store.has(id)&&this.runtime.store.get(id).state?.physicsFrozen===true);
      const freezable=frozen||ids.some(id=>this.runtime.physics?.canFreeze?.(id));
      const grouped=ids.some(id=>this.organization.groups.has(id));
      next={source:'runtime',id:next.id,...(next.ids?{ids}:{}),...(locked?{locked}:{}),...(hidden?{hidden}:{}),...(grouped?{grouped}:{}),...(frozen?{frozen}:{}),...(freezable?{freezable}:{})};
    }
    if(!rebind&&next?.frozen===this.selection?.frozen&&next?.freezable===this.selection?.freezable&&!next?.locked&&!next?.hidden&&!this.selection?.locked&&!this.selection?.hidden&&sameSelection(next,this.selection)&&!next?.ids&&!this.selection?.ids)return;
    this.clearExtraBoxes();
    this.cancelDrag();
    this.transform.detach();this.box.visible=false;
    if(!rebind)this.setSelection(next);
    let object=null;
    if(next?.source==='runtime'&&this.runtime.store.has(next.id))object=this.runtime.store.get(next.id)?.object;
    if(next?.source==='environment')object=this.runtime.environment?.interactions?.find(item=>(item.contractId || item.id)===next.id)?.object;
    if(next?.source==='authoring'){
      const root=this.getAuthoringRoot?.();
      root?.traverse(node=>{if(getAuthoringObjectId(node)===next.id)object=node;});
      if(!object && rebind)return this.select(null);
      this.runtime.rendering?.setAuthoringSelection(root,object);
    }else this.runtime.rendering?.setAuthoringSelection(null,null);
    if(object && next.source!=='authoring') {
      if(next.ids){
        for(const id of next.ids.slice(0,-1)){
          if(!this.runtime.store.has(id)||this.organization.hidden.has(id))continue;
          const box=new THREE.BoxHelper(this.runtime.store.get(id).object,0x43c6ae);
          this.runtime.rendering.addDecoration(box);
          this.extraBoxes.push(box);
        }
      }
      if(next.source==='runtime' && this.interactionMode==='edit' && !next.locked && !next.hidden){
        this.transform.setMode(next.ids?'translate':this.singleMode||'translate');
        this.transform.attach(object);
      }
      this.box.setFromObject(object);this.box.visible=object.visible!==false;
    }
    this.runtime.events.emit('editor.selection',{id:next?.source==='runtime'?next.id:null,selection:next});
  }

  clearExtraBoxes(){
    for(const box of this.extraBoxes||[]){
      this.runtime.rendering.removeDecoration(box);
      box.dispose();
    }
    this.extraBoxes=[];
  }

  suspendSelectionBinding() {
    this.clearExtraBoxes();
    this.runtime.rendering?.setAuthoringSelection(null,null);
    this.cancelDrag();
    this.transform.detach();
    this.box.visible=false;
  }

  rebindSelection() {
    this.selectSelection(this.selection,{rebind:true});
  }

  setInteractionMode(mode) {
    if (!['explore','edit'].includes(mode)) return false;
    if (this.transform.dragging) this.transform.pointerUp({button:0});
    if(mode==='explore' && this.selection?.ids)this.selectSelection({source:'runtime',id:this.selectedId});
    this.interactionMode=mode;
    this.transform.detach();
    this.transform.enabled=mode==='edit';
    if(mode==='edit' && this.selectedId){this.select(this.selectedId);this.rebindSelection();}
    return true;
  }

  setMode(mode) {
    if (this.interactionMode !== 'edit') return;
    if (!['translate', 'rotate'].includes(mode) || (this.selection?.ids && mode==='rotate')) return;
    this.singleMode=mode;
    this.transform.setMode(mode);
    this.runtime.events.emit('editor.mode', { mode });
  }

  async duplicateSelected() {
    if(this.organization?.blocked(this.selectedIds))return;
    if(this.selection?.ids)return batchEdit(this,'duplicate');
    if (this.interactionMode !== 'edit') return null;
    const selectedId=this.selectedId;
    if (!selectedId) return null;
    const result = await this.runtime.mutate(
      'editor:duplicate',
      () => this.runtime.commands.duplicate(selectedId),
      { source:'editor', id:selectedId }
    );
    const id = typeof result === 'string' ? result : result?.id || null;
    if (id) this.select(id);
    return result;
  }

  deleteSelected() {
    if(this.organization?.blocked(this.selectedIds))return false;
    if(this.selection?.ids)return batchEdit(this,'delete');
    if (this.interactionMode !== 'edit') return false;
    const selectedId=this.selectedId;
    if (!selectedId) return false;
    this.select(null);
    return this.runtime.mutate(
      'editor:delete',
      () => this.runtime.commands.remove(selectedId),
      { source:'editor', id:selectedId }
    );
  }

  dispose() {
    this.organization.dispose();
    this.stopMarquee?.();
    this.clearExtraBoxes();
    this.stopAuthoringChange?.();
    this.runtime.rendering.setAuthoringSelection(null,null);
    this.cancelDrag();
    this.element.removeEventListener('pointerdown', this.onPointerDown);
    this.element.removeEventListener('pointerup', this.onPointerUp);
    this.element.removeEventListener('pointermove', this.onPointerMove);
    this.element.removeEventListener('pointercancel', this.onPointerCancel);
    this.transform.detach();
    this.transform.dispose();
    this.box.geometry.dispose();
    this.box.material.dispose();
    this.runtime.rendering.removeDecoration(this.box);
    this.runtime.rendering.removeDecoration(this.transformHelper);
    this.runtime=null;
  }
}
