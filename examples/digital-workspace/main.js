import * as THREE from 'three';
import { attach } from 'agentscape3d';
import { DisplayCleanupError, displayPlugin, elementSource, browserSource } from 'agentscape3d-extras/display';

const scene = new THREE.Scene(), world = attach(scene);
const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1.6,.9),new THREE.MeshBasicMaterial());
scene.add(mesh); world.register(mesh,{id:'desk-monitor',type:'screen'});
const camera = new THREE.OrthographicCamera(-.9,.9,.58,-.58,.1,10); camera.position.z=2;
const renderer = new THREE.WebGLRenderer({antialias:false});
renderer.setClearColor(0x192d32); renderer.setSize(640,412,false);
const view = renderer.domElement; document.querySelector('#surface').append(view);
const status = document.querySelector('#status'), remote = document.querySelector('#remote');
let display; world.use(displayPlugin, mount => { display = mount(mesh); });
const card = document.createElement('canvas'); card.width=320;card.height=180;
const ctx=card.getContext('2d');ctx.fillStyle='#354747';ctx.fillRect(0,0,320,180);
ctx.fillStyle='white';ctx.font='18px system-ui';ctx.fillText('Desk monitor | local card',48,92);
const local = elementSource('canvas', card), render=()=>renderer.render(scene,camera);
// Persist only the application's source preference. Never restore an authenticated live session.
const key='agentscape.desk.preferred-source';
function remember(value){try{localStorage.setItem(key,value);}catch{/* optional */}}
function prefersBrowser(){try{return localStorage.getItem(key)==='browser';}catch{return false;}}
let generation=0;
async function select(source,label) {
  const current=++generation;
  try {await display.connect(source);if(current!==generation)return false;render();status.value=label;return true;}
  catch(error){
    if (current===generation && error instanceof DisplayCleanupError) {
      render();status.value=label+' · previous source cleanup failed';return true;
    }
    if(current===generation && source!==local) await select(local,'Browser unavailable · local card');
    return false;
  }
}
document.querySelector('#local').onclick=async()=>{if(await select(local,'Local card'))remember('card');};
if (window.deskFrame && window.deskClick) {
  const session = {width:320,height:180,
    async capture(){const bytes=await window.deskFrame();return new Blob([Uint8Array.from(bytes)],{type:'image/png'});},
    click:pixel=>window.deskClick(pixel)};
  remote.disabled=false; remote.onclick=async()=>{if(await select(browserSource(session),'Desk browser'))remember('browser');};
}
const raycaster=new THREE.Raycaster();
view.onclick=async e=>{
  const rect=view.getBoundingClientRect();
  raycaster.setFromCamera({x:2*(e.clientX-rect.left)/rect.width-1,y:1-2*(e.clientY-rect.top)/rect.height},camera);
  const uv=raycaster.intersectObject(mesh)[0]?.uv;
  const current=generation;
  try {if(uv && await display.click(uv)){await display.refresh();if(current===generation){render();status.value='Desk updated';}}}
  catch{if(current===generation)await select(local,'Browser unavailable · local card');}
};
await select(local,prefersBrowser()?'Local card · reconnect browser':'Local card');
window.addEventListener('pagehide',()=>{world.dispose();mesh.geometry.dispose();mesh.material.dispose();renderer.dispose();},{once:true});
