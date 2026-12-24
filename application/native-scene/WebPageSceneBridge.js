import {bindPageAppearance} from './NativeEditableRegistry.js';
import {pageAppearanceSchema} from '../scene/NativeEditableContracts.js';

// Runs exclusively inside the opaque iframe. Only plain records cross the boundary.
const observer=String.raw`
(()=>{
  const bindings=new WeakMap();
  globalThis.__agentScapeBind=(object,index)=>bindings.set(object,index);
  const isolated=new WeakMap();
  function describe(child){
    const props={},mat=child.material;
    if(mat?.isMaterial&&mat.clone){
      if(mat.color?.isColor)props.materialColor='#'+mat.color.getHexString();
      for(const key of ['metalness','roughness','opacity'])if(mat[key]>=0&&mat[key]<=1)props[key]=mat[key];
    }
    if(child.isLight){
      if(child.color?.isColor)props.lightColor='#'+child.color.getHexString();
      if(child.intensity>=0&&child.intensity<=1e8)props.intensity=child.intensity;
    }
    if(child.isCamera){
      if(child.isPerspectiveCamera&&child.fov>=0.01&&child.fov<=179.99)props.fov=child.fov;
      if(child.zoom>=0.001&&child.zoom<=1e5)props.zoom=child.zoom;
    }
    return props;
  }
  function editAppearance(child,changes){
    if(child.material?.isMaterial&&['materialColor','metalness','roughness','opacity'].some(k=>k in changes)){
      if(isolated.get(child)?.material!==child.material){
        const original=child.material;
        child.material=original.clone();
        isolated.set(child,{material:child.material,transparent:original.transparent});
      }
      const mat=child.material;
      if(changes.materialColor)mat.color.set(changes.materialColor);
      for(const key of ['metalness','roughness','opacity'])if(key in changes)mat[key]=changes[key];
      if('opacity' in changes)mat.transparent=mat.opacity<1||isolated.get(child).transparent;
      mat.needsUpdate=true;
    }
    if(child.isLight){
      if(changes.lightColor)child.color.set(changes.lightColor);
      if('intensity' in changes)child.intensity=changes.intensity;
    }
    if(child.isCamera&&('zoom' in changes||'fov' in changes)){
      for(const key of ['zoom','fov'])if(key in changes)child[key]=changes[key];
      child.updateProjectionMatrix();
    }
  }
  const known=new WeakSet(), views=new Map(), objects=new Map();
  const MAX_ROWS=1024,MAX_SCAN=4096,MAX_DEPTH=24,PAGE_ROWS=256;
  let sceneLimit=false;
  const idFor=text=>{
    let a=2166136261,b=5381;
    for(let i=0;i<text.length;i++){
      a=Math.imul(a^text.charCodeAt(i),16777619);
      b=Math.imul(b,33)^text.charCodeAt(i);
    }
    return 'page_'+(a>>>0).toString(36)+'_'+(b>>>0).toString(36);
  };
  function sendViewport(view){
    const {camera,renderer,slot}=view;
    if(!camera.isPerspectiveCamera&&!camera.isOrthographicCamera)return;
    const {left,top,width,height}=renderer.domElement.getBoundingClientRect();
    const data={slot,rect:[left,top,width,height],orthographic:!!camera.isOrthographicCamera,
      matrix:camera.matrixWorld.toArray(),projection:camera.projectionMatrix.toArray()};
    const signature=JSON.stringify(data);
    if(signature===view.viewport)return;
    view.viewport=signature;
    parent.postMessage({pageViewport:data},'*');
  }
  for(const event of ['resize','scroll'])addEventListener(event,()=>{
    for(const view of views.values())sendViewport(view);
  },true);
  function capture(renderer,scene,camera,THREE){
    if(!scene?.isScene||!camera?.isCamera||!renderer.domElement?.isConnected)return;
    let view=views.get(scene);
    if(!view){
      if(views.size>=4){
        if(!sceneLimit){sceneLimit=true;parent.postMessage({pageSceneLimit:true},'*');}
        return;
      }
      view={slot:views.size,scene,at:-Infinity,ids:[],identity:new WeakMap(),revision:0};
      views.set(scene,view);
    }
    view.THREE=THREE;
    view.camera=camera;
    view.renderer=renderer;
    if(!view.viewport||performance.now()-view.sent>32){
      sendViewport(view);
      view.sent=performance.now();
    }
    if(performance.now()-view.at<1000)return;
    view.at=performance.now();
    const rows=[],refs=new Map(),seen=new Set(),conflicts=new Set(),explicitIds=new Set();
    let total=0,scanLimited=false,depthLimited=false;
    function row(child,id,parentId,label){
      seen.add(child);
      rows.push({id,parentId,label,appearance:describe(child),binding:bindings.get(child),
        position:child.position.toArray(),quaternion:child.quaternion.toArray(),
        scale:child.scale.toArray(),visible:child.visible});
      refs.set(id,{child,view});
    }
    function walk(parent,parentId,depth){
      if(depth>MAX_DEPTH){if(parent.children.length)depthLimited=true;return;}
      const counts=new Map();
      for(const child of parent.children){
        if(total>=MAX_SCAN){scanLimited=true;break;}
        total++;
        const label=String(child.name||child.type||'Object3D').slice(0,100);
        const key=JSON.stringify([child.type,label]);
        const index=counts.get(key)||0;
        counts.set(key,index+1);
        const stable=child.userData?.agentScapeId;
        const explicit=typeof stable==='string'&&stable.length>0&&stable.length<=128;
        let id=explicit?idFor('stable:'+view.slot+':'+stable):view.identity.get(child)||idFor(parentId+key+index);
        const duplicate=explicit&&explicitIds.has(id);
        if(explicit)explicitIds.add(id);
        if(duplicate)conflicts.add(id);
        const admitted=rows.length<MAX_ROWS&&parentId!==null&&!duplicate;
        if(admitted){
          if(refs.has(id))id=idFor('duplicate:'+child.uuid);
          view.identity.set(child,id);
          row(child,id,parentId,label);
        }
        walk(child,admitted?id:null,depth+1);
        if(scanLimited)break;
      }
    }
    walk(scene,'root_'+view.slot,0);
    // Keep ambiguous subtrees out of the editor until the page supplies unique IDs.
    if(conflicts.size){
      for(const row of rows)if(conflicts.has(row.parentId))conflicts.add(row.id);
      for(let i=rows.length-1;i>=0;i--)if(conflicts.has(rows[i].id)){
        refs.delete(rows[i].id);
        rows.splice(i,1);
      }
    }
    if(!seen.has(camera)&&!camera.parent){
      if(total<MAX_SCAN){total++;if(rows.length<MAX_ROWS)row(camera,idFor('camera:'+view.slot),'root_'+view.slot,String(camera.name||camera.type).slice(0,100));}
      else scanLimited=true;
    }
    const meta={total:scanLimited||depthLimited?null:total,scanned:total,discovered:rows.length,
      truncated:scanLimited||depthLimited||rows.length<total,depthLimited,scanLimited,conflicts:conflicts.size};
    const signature=JSON.stringify([meta,rows.map(row=>[row.id,row.parentId,row.label,refs.get(row.id).child.uuid,Object.keys(row.appearance)])]);
    if(view.signature===signature)return;
    view.signature=signature;
    for(const id of view.ids)objects.delete(id);
    view.ids=[...refs.keys()];
    for(const [id,ref] of refs)objects.set(id,ref);
    const revision=++view.revision;
    // Bound each message. Parent publishes the new registry only after all pages arrive.
    for(let offset=0;offset<Math.max(rows.length,1);offset+=PAGE_ROWS)
      parent.postMessage({pageScene:{slot:view.slot,revision,offset,meta,rows:rows.slice(offset,offset+PAGE_ROWS)}},'*');
  }
  globalThis.__agentScapeObserve=THREE=>{
    const proto=THREE?.Scene?.prototype;
    if(!proto||known.has(proto))return;
    known.add(proto);
    const before=proto.onBeforeRender;
    proto.onBeforeRender=function(...args){
      const result=before?.apply(this,args);
      try{capture(args[0],this,args[2],THREE)}catch{}
      return result;
    };
  };
  addEventListener('load',event=>{
    if(event.target?.tagName==='SCRIPT')globalThis.__agentScapeObserve(globalThis.THREE);
  },true);
  addEventListener('click',event=>{
    if(!event.altKey||event.button!==0)return;
    for(const [scene,view] of views){
      if(event.target!==view.renderer.domElement)continue;
      const rect=event.target.getBoundingClientRect();
      const ray=new view.THREE.Raycaster();
      ray.setFromCamera({x:(event.clientX-rect.left)*2/rect.width-1,
        y:1-(event.clientY-rect.top)*2/rect.height},view.camera);
      const hits=ray.intersectObjects(scene.children,true);
      for(const hit of hits){
        if(!hit.object.visible)continue;
        for(const [id,ref] of objects)if(ref.child===hit.object){
          parent.postMessage({pagePick:id},'*');
          return;
        }
      }
    }
  },true);
  addEventListener('message',event=>{
    if(event.source!==parent||!Array.isArray(event.data?.pageEdits))return;
    const redraw=new Set();
    for(const {id,changes} of event.data.pageEdits){
      const ref=objects.get(id);
      if(!ref||!ref.view.renderer.domElement?.isConnected)continue;
      if(ref.child!==ref.view.camera||ref.child.parent){
        let node=ref.child;
        while(node&&node!==ref.view.scene)node=node.parent;
        if(!node)continue;
      }
      for(const key of ['position','scale','quaternion'])if(changes[key])ref.child[key].fromArray(changes[key]);
      if(typeof changes.visible==='boolean')ref.child.visible=changes.visible;
      editAppearance(ref.child,changes);
      ref.child.updateMatrix();
      redraw.add(ref.view);
    }
    for(const [scene,view] of views)if(redraw.has(view)&&!view.renderer.getRenderTarget?.())
      view.renderer.render(scene,view.camera);
  });
})();
`;

export function installPageObserver(doc,requested,imports){
  const script=doc.createElement('script');
  script.textContent=observer;
  doc.head.prepend(script);
  const first=doc.querySelector('script[type="module"]');
  if(!first)return;
  const modules=['three','three/webgpu'].filter(name=>requested.has(name)&&imports[name]);
  if(!modules.length)return;
  const hook=doc.createElement('script');
  hook.type='module';
  hook.textContent=modules.map((name,i)=>'import * as t'+i+' from "'+name+'";globalThis.__agentScapeObserve(t'+i+');').join('\n');
  first.before(hook);
}

function vector(value,size){
  return Array.isArray(value)&&value.length===size&&value.every(n=>Number.isFinite(n)&&Math.abs(n)<=1e8);
}
const PAGE_ROWS=256,MAX_ROWS=1024,MAX_SCAN=4096;
function validPage(data){
  const meta=data?.meta;
  return Number.isInteger(data?.slot)&&data.slot>=0&&data.slot<4&&
    Number.isSafeInteger(data.revision)&&data.revision>0&&Number.isInteger(data.offset)&&
    data.offset>=0&&data.offset%PAGE_ROWS===0&&meta&&Object.keys(meta).length===7&&
    Number.isInteger(meta.scanned)&&meta.scanned>=0&&meta.scanned<=MAX_SCAN&&
    (meta.total===null||meta.total===meta.scanned)&&Number.isInteger(meta.discovered)&&
    meta.discovered>=0&&meta.discovered<=MAX_ROWS&&meta.discovered<=meta.scanned&&
    ['truncated','depthLimited','scanLimited'].every(key=>typeof meta[key]==='boolean')&&
    Number.isInteger(meta.conflicts)&&meta.conflicts>=0&&meta.conflicts<=MAX_SCAN&&
    meta.truncated===(meta.total===null||meta.discovered<meta.scanned)&&
    (meta.total===null)===(meta.depthLimited||meta.scanLimited)&&
    data.offset<Math.max(meta.discovered,1)&&Array.isArray(data.rows)&&
    data.rows.length===Math.min(PAGE_ROWS,meta.discovered-data.offset)&&data.rows.every(validRow);
}
function validRow(row){
  return row&&Object.keys(row).every(key=>['id','parentId','label','appearance','binding','position','quaternion','scale','visible'].includes(key))&&typeof row.id==='string'&&/^page_[a-z0-9]{1,7}_[a-z0-9]{1,7}$/.test(row.id)&&
    typeof row.parentId==='string'&&row.parentId.length<=32&&
    typeof row.label==='string'&&row.label.length>0&&row.label.length<=100&&
    (row.binding===undefined||Number.isInteger(row.binding)&&row.binding>=0&&row.binding<1024)&&
    vector(row.position,3)&&vector(row.scale,3)&&vector(row.quaternion,4)&&
    Math.abs(Math.hypot(...row.quaternion)-1)<=1e-4&&typeof row.visible==='boolean'&&
    pageAppearanceSchema.safeParse(row.appearance).success;
}
function validScene(data){
  const seen=new Set(['root_'+data.slot]);
  for(const row of data.rows){
    if(seen.has(row.id)||!seen.has(row.parentId))return false;
    seen.add(row.id);
  }
  return true;
}

// Mirror transforms only. Use the native registry for history, persistence and Studio editing.
export function pageSceneBridge(THREE,frame,onDispose,bindings=[]){
  const scene=new THREE.Scene(),pending=new Map(),slots=new Map(),objects=new Map();
  const viewports=new Map(),sourceBindings=new Map(),incoming=new Map(),revisions=new Map(),discovery=new Map();
  let sceneLimit=false;
  let api,events;
  const send=pageEdits=>{
    if(pageEdits.length)frame.contentWindow?.postMessage({pageEdits},'*');
  };
  function sync(data){
    const {slot,rows,meta}=data;
    const old=slots.get(slot)||[];
    if(rows.some(row=>objects.has(row.id)&&!old.includes(row.id)))return;
    for(const id of old){
      const record=objects.get(id);
      record.remove();
      record.object.removeFromParent();
      objects.delete(id);
      sourceBindings.delete(id);
    }
    const edits=api.exportNativeEdits()?.overrides||{},restore=[];
    slots.set(slot,[]);
    for(const row of rows){
      const object=new THREE.Group();
      object.name=row.label;
      object.position.fromArray(row.position);
      object.quaternion.fromArray(row.quaternion);
      object.scale.fromArray(row.scale);
      object.visible=row.visible;
      if(row.parentId!=='root_'+slot&&!objects.has(row.parentId))continue;
      (objects.get(row.parentId)?.object||scene).add(object);
      const id=row.id;
      const properties=bindPageAppearance(object,row.appearance);
      const saved=edits[id];
      if(saved&&Object.keys(saved).some(key=>!properties.includes(key))){
        object.removeFromParent();
        continue;
      }
      const remove=api.native.editables.register({id,object,label:row.label,properties});
      objects.set(id,{object,remove,slot});
      slots.get(slot).push(id);
      if(Number.isInteger(row.binding)&&bindings[row.binding])sourceBindings.set(id,bindings[row.binding]);
      if(edits[id])restore.push({id,changes:edits[id]});
    }
    discovery.set(slot,{...meta,discovered:slots.get(slot).length,truncated:meta.truncated||slots.get(slot).length<meta.discovered});
    for(let offset=0;offset<restore.length;offset+=PAGE_ROWS)send(restore.slice(offset,offset+PAGE_ROWS));
    events.emit('page.discovery.changed',{slot},{isolateListeners:true});
  }
  return {
    scene,
    bindings:sourceBindings,
    viewport(id){
      const view=viewports.get(objects.get(id)?.slot);
      return view&&{...view,container:frame.parentElement};
    },
    receiveViewport(data){
      if(Number.isInteger(data?.slot)&&data.slot>=0&&data.slot<4&&vector(data.rect,4)&&
        vector(data.matrix,16)&&vector(data.projection,16)&&typeof data.orthographic==='boolean')
        viewports.set(data.slot,data);
    },
    pick(id){
      if(objects.has(id))events.emit('page.object.selected',{id},{isolateListeners:true});
    },
    discovery(){
      const scenes=[...discovery.values()];
      return {scenes:scenes.length,total:sceneLimit||scenes.some(item=>item.total===null)?null:scenes.reduce((sum,item)=>sum+item.total,0),
        scanned:scenes.reduce((sum,item)=>sum+item.scanned,0),discovered:scenes.reduce((sum,item)=>sum+item.discovered,0),
        truncated:sceneLimit||scenes.some(item=>item.truncated),sceneLimit,
        depthLimited:scenes.some(item=>item.depthLimited),scanLimited:scenes.some(item=>item.scanLimited),
        conflicts:scenes.reduce((sum,item)=>sum+item.conflicts,0)};
    },
    receiveSceneLimit(){if(!sceneLimit){sceneLimit=true;events?.emit('page.discovery.changed',{}, {isolateListeners:true});}},
    receive(data){
      if(!validPage(data)||data.revision<=(revisions.get(data.slot)||0))return;
      let batch=incoming.get(data.slot);
      if(!batch||batch.revision!==data.revision){
        if(data.offset!==0||batch&&data.revision<batch.revision)return;
        batch={slot:data.slot,revision:data.revision,meta:data.meta,rows:[]};
        incoming.set(data.slot,batch);
      }
      if(data.offset!==batch.rows.length||JSON.stringify(data.meta)!==JSON.stringify(batch.meta))return;
      batch.rows.push(...data.rows);
      if(batch.rows.length!==batch.meta.discovered)return;
      incoming.delete(data.slot);
      if(!validScene(batch))return;
      revisions.set(data.slot,data.revision);
      pending.set(data.slot,batch);
    },
    setup({scene:facade,world}){
      api=facade;
      events=world.events;
      onDispose(world.events.on('native.edit.changed',({id,properties})=>{
        const object=objects.get(id)?.object;
        if(!object)return;
        const changes={};
        const current=api.native.editables.list().objects.find(item=>item.id===id)?.transform;
        if(!current)return;
        for(const key of properties)changes[key]=current[key];
        send([{id,changes}]);
      }));
    },
    update(){
      for(const data of pending.values())sync(data);
      pending.clear();
    }
  };
}
