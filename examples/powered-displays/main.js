import * as THREE from 'three';
import { attach } from 'agentscape3d/core';
import { poweredDisplayPlugin, elementSource, browserSource, displayStateCodec } from 'agentscape3d-extras/display';

const scene = new THREE.Scene(), world = attach(scene);
scene.background = new THREE.Color(0x182431);
const renderer = new THREE.WebGLRenderer({canvas:document.querySelector('#view')});
renderer.setSize(800, 300, false);
const camera = new THREE.OrthographicCamera(-4,4,1.5,-1.5,.1,10);
camera.position.z = 2;
const cards = [
  {id:'living-tv',text:'Studio • Local channel',color:'#ab5738',publication:'Public artwork',publishedColor:'#195a91',size:[3.6,1.8]},
  {id:'hall-board',text:'Weather • 18 °C · Clear',color:'#287968',publication:'Public notice',publishedColor:'#ba802e',size:[2.8,2.1]}
];
function cardCanvas(text,color){
  const canvas=document.createElement('canvas');canvas.width=480;canvas.height=240;
  const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,480,240);
  ctx.fillStyle='white';ctx.font='30px system-ui';ctx.fillText(text,22,58);return canvas;
}
const storageKey = 'agentscape.example.powered-displays.v1';
const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
const controls=new Map(),status=document.querySelector('output');
const devices=cards.map((card,index)=>{
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(...card.size),new THREE.MeshBasicMaterial());
  mesh.position.x=index?2:-2;scene.add(mesh);
  const local=cardCanvas(card.text,card.color),published=cardCanvas(card.publication,card.publishedColor);
  const sources=new Map([
    ['local',elementSource('canvas',local)],
    ['publication',browserSource({width:480,height:240,capture:()=>new Promise(resolve=>published.toBlob(resolve,'image/png'))})]
  ]);
  return {id:card.id,mesh,sources,authorize:id=>sources.has(id),
    initial:Object.hasOwn(saved,card.id)?displayStateCodec.parse(saved[card.id]):{visible:true}};
});
const removeDevices=world.use(poweredDisplayPlugin,{devices,controls});
for(const {id} of devices)if(controls.get(id).read().visible)await controls.get(id).switchSource('local');
const draw=()=>renderer.render(scene,camera);
function save(){
  localStorage.setItem(storageKey,JSON.stringify(Object.fromEntries(
    cards.map(({id})=>[id,displayStateCodec.parse({visible:controls.get(id).read().visible})]))));
}
function button(label,operation){
  const button=document.createElement('button');button.textContent=label;
  button.onclick=async()=>{
    status.textContent='Working';delete status.dataset.error;
    try{await operation();save();}catch(error){status.dataset.error=error.code??'FAILED';}
    finally{draw();status.textContent='Ready';}
  };
  document.querySelector('#buttons').append(button);
}
for(const {id} of cards){
  const control=controls.get(id);
  button('Switch '+id,async()=>{
    const on=!control.read().visible;await control.setPower(on);
    // Explicit local source selection, not automatic resumption of an old grant.
    if(on)await control.switchSource('local');
  });
  button('Show published '+id,()=>control.switchSource('publication'));
  button('Revoke publication '+id,async()=>{
    control.revoke('publication');
    if(control.read().visible)await control.switchSource('local');
  });
}
draw();status.textContent='Ready';
window.addEventListener('pagehide', event=>{
  if(event.persisted)return;
  removeDevices();world.dispose();
  for(const {mesh} of devices){mesh.geometry.dispose();mesh.material.dispose();}
  renderer.dispose();
});
