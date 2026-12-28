import * as THREE from 'three';
const valve={schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Irrigation gate',type:'irrigation_gate',body:'fixed',components:[
 {id:'Foot',shape:'box',position:[0,.1,0],size:[.9,.2,.8],color:'#45635e',collision:true},
 {id:'Upright',shape:'box',position:[-.4,.85,0],size:[.12,1.3,.12],color:'#9d775b',collision:true},
 {id:'Lift',shape:'group',position:[0,.9,0],size:[1,1,1],color:'#8bb6a8',collision:false},
 {id:'Gate',shape:'box',position:[0,0,0],size:[.58,.12,.6],color:'#84ab9e',parent:'Lift',collision:true},
 {id:'Handle',shape:'box',position:[0,0,.34],size:[.14,.1,.08],color:'#e6bd84',parent:'Lift',collision:true}],
 motions:[{id:'tap',node:'Lift',type:'prismatic',axis:[0,1,0],limits:[0,.6],open:.5,mass:1,friction:.4,stiffness:600,damping:30}]};
export function createProject({container,state}){
 const scene=new THREE.Scene();scene.background=new THREE.Color('#151d25');scene.fog=new THREE.Fog('#151d25',18,45);
 const camera=new THREE.PerspectiveCamera(42,1,.1,100);camera.position.set(9,8,13);camera.lookAt(0,1,0);
 const renderer=container?new THREE.WebGLRenderer({antialias:true}):{render(){},extensions:{has:()=>false},dispose(){}};
 if(container){renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio||1,1.5));renderer.toneMapping=THREE.ACESFilmicToneMapping;container.appendChild(renderer.domElement)}
 scene.add(new THREE.HemisphereLight('#d8e9e4','#49404b',2));const sun=new THREE.DirectionalLight('#ffe0b7',2.6);sun.position.set(-4,9,6);scene.add(sun);
 const mat=(c,opts={})=>new THREE.MeshStandardMaterial({color:c,roughness:.8,...opts});
 const floorMat=mat('#52675f'),stone=mat('#576b68'),wood=mat('#b68d64'),metal=mat('#334e4e',{metalness:.5}),soil=mat('#655346'),leaf=mat('#638d68'),glass=mat('#a6d8cb',{transparent:true,opacity:.24,side:THREE.DoubleSide});
 const box=(w,h,d,x,y,z,m,parent=scene)=>{const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);o.position.set(x,y,z);parent.add(o);return o};
 const cyl=(r,h,x,y,z,m,parent=scene)=>{const o=new THREE.Mesh(new THREE.CylinderGeometry(r,r,h,12),m);o.position.set(x,y,z);parent.add(o);return o};
 const floor=box(14,.18,11,0,-.09,0,floorMat);floor.name='WorkshopFloor';box(12,.12,9,0,.01,0,wood);
 for(let i=-5;i<=5;i++)box(.025,.01,9,i,.08,0,stone);
 for(const x of [-5.2,5.2])for(const z of [-3.8,3.8])box(.18,4,.18,x,2,z,wood);
 for(const z of [-3.8,3.8]){box(10.6,.18,.18,0,4,z,wood);box(10.6,.1,.1,0,2.8,z,metal)}
 for(const x of [-5.2,5.2]){box(.18,.18,7.6,x,4,0,wood);box(.025,2.5,7.4,x,2.6,0,glass)}
 box(10.4,.025,7.4,0,4,0,glass);for(const x of [-3.5,0,3.5])box(.08,.08,7.4,x,4.06,0,wood);
 for(const x of [1.9,4]){if(x===4)box(1.6,.42,1.4,x,.3,-1.9,wood);box(1.38,.05,1.18,x,.54,-1.9,soil);
  for(let j=0;j<5;j++){const sx=x-.5+j*.25;cyl(.035,.32,sx,.72,-1.9,leaf);const l=new THREE.Mesh(new THREE.SphereGeometry(.14,8,6),leaf);l.position.set(sx,.92,-1.9);l.scale.set(1,.65,1);scene.add(l)}}
 cyl(.72,.1,-4,1.60,-2.6,wood);const pipe=cyl(.055,3,-2.55,1.55,-2.6,metal);pipe.rotation.z=Math.PI/2;
 box(2,.6,.7,-.1,.36,-3,stone);const lighting=new THREE.Group();lighting.position.set(0,3.72,-.6);scene.add(lighting);
 const shade=cyl(.45,.13,0,0,0,metal,lighting);const lamp=new THREE.PointLight('#ffcc8d',28,12);lamp.position.y=-.2;lighting.add(lamp);
 const bulb=new THREE.Mesh(new THREE.SphereGeometry(.14,12,10),new THREE.MeshBasicMaterial({color:'#ffe0a3'}));bulb.position.y=-.13;lighting.add(bulb);
 let lampOn=state?.lampOn!==false;const setLamp=v=>{lampOn=Boolean(v);lamp.visible=lampOn;bulb.material.color.set(lampOn?'#ffe0a3':'#4c5550')};setLamp(lampOn);
 const resize=()=>{if(!container)return;const w=container.clientWidth||800,h=container.clientHeight||600;renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix()};
 const obs=container&&typeof ResizeObserver==='function'?new ResizeObserver(resize):null;obs?.observe(container);resize();
 return {scene,camera,renderer,walkableMesh:floor,async setup({scene:api,world}){
   // The tank body and first planter are managed assets, not duplicate visual colliders.
   const part=(id,shape,position,size,color)=>({id,shape,position,size,color,collision:true});
   const fixed=(name,component)=>({schema:'agentscape.mechanical-draft',schemaVersion:1,name,type:name,body:'fixed',components:[component],motions:[]});
   const add=async(id,asset,position)=>{
     if(world.store.has(id))return;
     const result=await api.addModel({id,asset,position});
     if(result.status!=='succeeded')throw Error('WORKSHOP_ASSET_FAILED: '+id);
   };
   await add('rain_tank',fixed('rain_tank',part('Tank','cylinder',[0,.82,0],[1.4,1.5,1.4],'#334e4e')),[-4,0,-2.6]);
   const bed=fixed('heated_bed',part('Tray','box',[0,.3,0],[1.6,.42,1.4],'#b68d64'));
   bed.simulation={schema:'agentscape.simulation-profile',schemaVersion:1,model:'lumped-thermal-v1',
     material:{name:'test soil',densityKgM3:1000,specificHeatJkgK:1000,conductivityWmK:1,provenance:'authored'},
     thermal:{mass:{mode:'explicit',massKg:1},initialTemperatureK:293.15,heatPowerW:0,ambientTemperatureK:293.15,
       ambientConductanceWPerK:2,contactConductanceWPerK:0}};
   await add('heated_bed',bed,[1.9,0,-1.9]);
   if(!world.store.has('irrigation_gate'))await api.addModel({id:'irrigation_gate',asset:valve,level:'interactive',position:[-2.2,0,.3]});
   if(!world.store.has('workshop_keeper'))await api.addModel({id:'workshop_keeper',asset:'builtin://agent',position:[-2.2,0,3]});
   api.registerEntity({id:'workshop_lamp',label:'温室照明',object:shade,read:()=>({on:lampOn})});
   api.registerAction({target:'workshop_lamp',name:'set_light',description:'切换温室灯光（视觉状态，不模拟电力）',parameters:{type:'object',properties:{on:{type:'boolean'}},required:['on'],additionalProperties:false},execute({on}){setLamp(on)},verify({after,args}){return {verified:after.on===args.on&&lamp.visible===args.on}}});
  },serialize(){return {lampOn}},restore(saved){if(saved&&typeof saved.lampOn==='boolean')setLamp(saved.lampOn)},
  dispose(){obs?.disconnect();const g=new Set(),m=new Set();scene.traverse(o=>{if(o.geometry)g.add(o.geometry);if(o.material)m.add(o.material)});g.forEach(x=>x.dispose());m.forEach(x=>x.dispose());renderer.dispose()}};
}
