import * as THREE from 'three';
import {browserSource, elementSource} from 'agentscape3d-extras/display';

// Optional, trusted-display Home. Screens in the living room and bedroom are passive native meshes.
export function mountHomeTVs({home, core, mount, canvas, nav, capture}) {
  const screens = new Map();
  const button = document.createElement('button'), status = document.createElement('output');
  button.textContent = 'Refresh room TVs'; button.id = 'room-tvs'; status.id = 'tv-status';
  nav.append(button, status);
  const update = () => { status.value = [...screens.values()].map(s => s.label + ': ' + s.state).join(' · '); };
  const fallback = async s => {
    ++s.epoch; await s.display.connect(s.card); s.state = 'no signal'; update();
  };
  for (const [id, x, label] of [['tv-a',-3,'Living TV A'],['tv-b',3,'Bedroom TV B']]) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(3,1.56), new THREE.MeshBasicMaterial());
    mesh.name = label; mesh.position.set(x,1.65,3.7); mesh.lookAt(home.camera.position); home.host.add(mesh);
    core.register(mesh,{id,type:'screen'});
    const card = document.createElement('canvas'); card.width=480; card.height=250;
    const ctx=card.getContext('2d'); ctx.fillStyle='#243747';ctx.fillRect(0,0,480,250);
    ctx.fillStyle='#ecf1db';ctx.font='36px system-ui';ctx.fillText(label,28,72);
    ctx.font='22px system-ui';ctx.fillText('No signal',28,174);
    const s={mesh, label, display:mount(mesh),card:elementSource('canvas',card),epoch:0,state:'no signal'};
    screens.set(id,s);
  }
  const refresh = async (id,s) => {
    const epoch=++s.epoch;
    try {
      await s.display.connect(browserSource({width:480,height:250,capture:async()=>
        new Blob([Uint8Array.from(await capture(id))],{type:'image/png'})}));
      if (s.epoch===epoch) s.state='published';
    } catch { if(s.epoch===epoch) await fallback(s); }
  };
  button.onclick = async () => {
    button.disabled=true;
    try {await Promise.all([...screens].map(([id,s]) => refresh(id,s)));}
    finally {button.disabled=false;update();}
  };
  const clear = ({detail}) => {const s=screens.get(detail);if(s) void fallback(s);};
  addEventListener('home-tv-unavailable',clear);
  // Read-only viewport coordinates for accessibility/verification. No actor methods or host handles.
  window.observeHomeTVs=()=>Object.fromEntries([...screens].map(([id,s])=>{
    const p=s.mesh.getWorldPosition(new THREE.Vector3()).project(home.camera),r=canvas.getBoundingClientRect();
    return [id,{state:s.state,x:r.left+(1+p.x)*r.width/2,y:r.top+(1-p.y)*r.height/2}];
  }));
  update();
  return {ready:Promise.all([...screens.values()].map(fallback)),close(){removeEventListener('home-tv-unavailable',clear);delete window.observeHomeTVs;}};
}
