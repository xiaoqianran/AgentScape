import {AgentScape,EnvironmentPlugins,MemoryWorldBlocks,WorldStorage} from '../../../sdk/engine/src/index.ts';
import {displayStateCodec} from '../../../sdk/extras/display.js';

import {layouts,createRoom} from './room-content.js';
import contentSource from './room-content.js?raw';

const providerById=new Map(),plugins=new EnvironmentPlugins(),instances=new Map();
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
for(const layout of Object.values(layouts)){
  // A host-approved exact content descriptor, not a downloaded URL or executable archive.
  const descriptor={type:'provider',id:layout.id,version:1,sha256:await sha(new TextEncoder().encode(contentSource.replace(/\r\n/g,'\n')+'\n'+layout.id))};
  providerById.set(layout.id,{layout,descriptor});
  plugins.register(layout.id,{version:descriptor.version,sha256:descriptor.sha256,create:()=>{
    const room=createRoom(layout),screen=room.displaySurfaces.desk_screen;
    instances.set(layout.id,{screen,original:screen.material});return room;
  }});
}
const initial=layouts[new URLSearchParams(location.search).get('world')||'station'];
if(!initial)throw Error('Unknown authored world');
const project=w=>({schema:'agentscape.scene-project',schemaVersion:3,name:w.title,environment:providerById.get(w.id).descriptor,
  objects:[{id:w.actor,asset:'builtin://agent',level:'physical',transform:{position:w.actorPosition}}]});
const container=document.querySelector('#surface'),status=document.querySelector('#status'),title=document.querySelector('#title');
const options={canvas:container,plugins,extensionCodecs:[displayStateCodec],autoStart:typeof window.captureDesk!=='function',rendererMode:'webgl-legacy',pixelRatioScale:1};
let scene,display,preference={visible:true},layout=initial;
async function redraw(){
  scene.frame(performance.now());await new Promise(requestAnimationFrame);scene.frame(performance.now());
  await new Promise(requestAnimationFrame);
}
async function attach(){
  if(!preference.visible)return;
  // The web page gets a host-authorized passive frame binding only. There is
  // no workspace client, cookie, owner token, session ID or input capability.
  display=scene.attachDisplay({id:'desk_screen',width:320,height:180,capture:async signal=>{
    if(typeof window.captureDesk!=='function')throw Error('No approved local host');
    const bytes=await window.captureDesk();signal.throwIfAborted();
    return new Blob([Uint8Array.from(bytes)],{type:'image/png'});
  }});
  await display.clear();
}
async function open(bundle){
  scene=await AgentScape.open({...options,...(bundle?{bundle}:{project:project(initial)})});
  layout=providerById.get(scene.snapshot().metadata.environmentProvider.plugin).layout;
  title.textContent=layout.title;preference=scene.extensionState.get(displayStateCodec.id)??{visible:true};
  await attach();await redraw();status.textContent='Passive display · local host only';
}
await open();
const frameState=async()=>{
  await redraw();
  const {screen,original}=instances.get(layout.id),image=screen.material.map?.image;
  const pixels=image?.getContext?.('2d')?.getImageData(0,0,image.width,image.height).data;
  return {world:layout.id,provider:scene.snapshot().metadata.environmentProvider,actors:scene.actors().agents.map(a=>a.id),preference,
    map:!!screen.material.map,materialChanged:screen.material!==original,
    textureSHA256:pixels?await sha(pixels):null,display:display?.status()??'hidden'};
};
// A small explicit author/acceptance surface. The observer cannot create a
// session or claim a grant; the Node host controls those independently.
window.worldDesk=Object.freeze({
  state:frameState,
  async refresh(){const value=await display.refresh();await redraw();return value;},
  async clear(){const value=await display.clear();await redraw();return value;},
  async save(){await scene.extensionState.set(displayStateCodec.id,preference,{required:true});return (await scene.save()).value;},
  async reopen(bundle){scene.close();display=null;await open(bundle);return frameState();},
  async exportArchive(){const chunks=[];await scene.exportWorld(new WorldStorage(new MemoryWorldBlocks()),{write:bytes=>chunks.push(Array.from(bytes))});return chunks;},
  async replaceEnvironment(chunks){
    const old=display,oldScreen=instances.get(layout.id);display=null;
    async function* source(){for(const chunk of chunks)yield Uint8Array.from(chunk);}
    await scene.importWorld(new WorldStorage(new MemoryWorldBlocks()),source());
    const oldDetached=oldScreen.screen.material===oldScreen.original;
    let stale=false;try{old.status();}catch{stale=true;}
    layout=providerById.get(scene.snapshot().metadata.environmentProvider.plugin).layout;title.textContent=layout.title;
    preference=scene.extensionState.get(displayStateCodec.id)??{visible:true};await attach();await redraw();
    return {oldDetached,stale,world:layout.id};
  },
  close(){scene.close();}
});
status.textContent='Ready · passive display';
