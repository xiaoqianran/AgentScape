// Runs exclusively inside the opaque iframe. Only plain records cross the boundary.
const observer=String.raw`
(()=>{
  const bindings=new WeakMap();
  globalThis.__agentScapeBind=(object,index)=>bindings.set(object,index);
  const known=new WeakSet(), views=new Map(), objects=new Map();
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
      if(views.size>=4)return;
      view={slot:views.size,at:-Infinity,ids:[]};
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
    const rows=[],refs=new Map();
    function walk(parent,parentId,depth){
      if(depth>24)return;
      const counts=new Map();
      for(const child of parent.children){
        if(rows.length>=256)break;
        const label=String(child.name||child.type).slice(0,100);
        const key=JSON.stringify([child.type,label]);
        const index=counts.get(key)||0;
        counts.set(key,index+1);
        const id=idFor(parentId+key+index);
        rows.push({id,parentId,label,binding:bindings.get(child),position:child.position.toArray(),quaternion:child.quaternion.toArray(),
          scale:child.scale.toArray(),visible:child.visible});
        refs.set(id,{child,view});
        walk(child,id,depth+1);
      }
    }
    walk(scene,'root_'+view.slot,0);
    const signature=JSON.stringify(rows.map(row=>[row.id,refs.get(row.id).child.uuid]));
    if(view.signature===signature)return;
    view.signature=signature;
    for(const id of view.ids)objects.delete(id);
    view.ids=[...refs.keys()];
    for(const [id,ref] of refs)objects.set(id,ref);
    parent.postMessage({pageScene:{slot:view.slot,rows,renderer:renderer.isWebGPURenderer?'WebGPU':'WebGL',
      camera:camera.type}},'*');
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
      if(!ref)continue;
      for(const key of ['position','scale','quaternion'])if(changes[key])ref.child[key].fromArray(changes[key]);
      if(typeof changes.visible==='boolean')ref.child.visible=changes.visible;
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
function validScene(data){
  if(!Number.isInteger(data?.slot)||data.slot<0||data.slot>=4||
    !Array.isArray(data.rows)||data.rows.length>256)return false;
  const seen=new Set(['root_'+data.slot]);
  for(const row of data.rows){
    if(!row||typeof row.id!=='string'||!/^page_[a-z0-9]{1,7}_[a-z0-9]{1,7}$/.test(row.id)||
      seen.has(row.id)||!seen.has(row.parentId)||typeof row.label!=='string'||!row.label.length||row.label.length>100||
      !vector(row.position,3)||!vector(row.scale,3)||!vector(row.quaternion,4)||
      Math.abs(Math.hypot(...row.quaternion)-1)>1e-4||typeof row.visible!=='boolean')return false;
    seen.add(row.id);
  }
  return true;
}

// Mirror transforms only. Use the native registry for history, persistence and Studio editing.
export function pageSceneBridge(THREE,frame,onDispose,bindings=[]){
  const scene=new THREE.Scene(),pending=new Map(),slots=new Map(),objects=new Map();
  const viewports=new Map(),sourceBindings=new Map();
  let api,events;
  const send=pageEdits=>{
    if(pageEdits.length)frame.contentWindow?.postMessage({pageEdits},'*');
  };
  function sync(data){
    const {slot,rows}=data;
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
      (objects.get(row.parentId)?.object||scene).add(object);
      const id=row.id;
      const remove=api.native.editables.register({id,object,label:row.label});
      objects.set(id,{object,remove,slot});
      slots.get(slot).push(id);
      if(Number.isInteger(row.binding)&&bindings[row.binding])sourceBindings.set(id,bindings[row.binding]);
      if(edits[id])restore.push({id,changes:edits[id]});
    }
    send(restore);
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
    receive(data){if(validScene(data))pending.set(data.slot,data)},
    setup({scene:facade,world}){
      api=facade;
      events=world.events;
      onDispose(world.events.on('native.edit.changed',({id,properties})=>{
        const object=objects.get(id)?.object;
        if(!object)return;
        const changes={};
        for(const key of properties)changes[key]=key==='visible'?object.visible:object[key].toArray();
        send([{id,changes}]);
      }));
    },
    update(){
      for(const data of pending.values())sync(data);
      pending.clear();
    }
  };
}
