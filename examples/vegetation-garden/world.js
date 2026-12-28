const defaults={enabled:true,seed:41907};
const patches=[
  {id:'meadow_west',style:'meadow',center:[-4.0,.5],width:4.9,depth:8.2,count:228,maturity:.7},
  {id:'iris_west',style:'iris',center:[-3.87,2.35],width:3.2,depth:3.6,count:48,maturity:.68},
  {id:'reed_north',style:'reed',center:[2.65,-3.4],width:3.2,depth:2.4,count:82,maturity:.86},
  {id:'meadow_east',style:'meadow',center:[4.6,.35],width:3.5,depth:5.2,count:142,maturity:.55},
  {id:'iris_east',style:'iris',center:[4.75,2.35],width:2.8,depth:2.1,count:53,maturity:.84}
];
const finiteSeed=value=>Number.isInteger(value)&&value>=0&&value<=0xffffffff?value:defaults.seed;

export async function createProject({THREE,container,state,rendering,signal,onDispose}){
  let enabled=state?.enabled??defaults.enabled,seed=finiteSeed(state?.seed);
  const mode=['webgpu','webgl2','webgl-legacy'].includes(state?.mode)?state.mode:'auto';
  const scene=new THREE.Scene();
  scene.background=new THREE.Color('#e7e7d0');scene.fog=new THREE.Fog('#e7e7d0',19,40);
  const camera=new THREE.PerspectiveCamera(43,1,.1,90);
  camera.position.set(7.8,7.15,11.65);camera.lookAt(0,.15,-.45);
  const view=container?await rendering.createRenderer({mode}):null;
  const renderer=view?.renderer??{render(){},extensions:{has(){return false;}}};
  if(view){
    container.append(renderer.domElement);
    renderer.setPixelRatio(Math.min(1.5,globalThis.devicePixelRatio||1));
    rendering.fitViewport(container,renderer,camera);
  }
  let environment,vegetation,pending=null,closing=false;
  const geometries=new Set(),materials=new Set();
  onDispose(()=>{
    closing=true;vegetation?.dispose();
    for(const g of geometries)g.dispose();
    for(const m of materials)m.dispose();
  });
  function mat(color){
    const m=new THREE.MeshLambertMaterial({color});materials.add(m);return m;
  }
  function mesh(geometry,material,x,y,z){
    geometries.add(geometry);
    const o=new THREE.Mesh(geometry,material);o.position.set(x,y,z);scene.add(o);return o;
  }
  function tile(w,h,d,x,y,z,material){
    return mesh(new THREE.BoxGeometry(w,h,d),material,x,y,z);
  }
  const earth=mat('#56654a'),stone=mat('#beb795'),water=mat('#699c95'),bank=mat('#626c58');
  const metal=mat('#414e48'),wood=mat('#ab9169'),soil=mat('#67724b'),marker=mat('#f6d378');
  const floor=tile(16,.24,13,0,-.12,0,earth);floor.name='Garden ground';
  tile(5.2,.11,4.75,3.73,.034,-1.7,bank);
  tile(4.87,.11,4.40,3.73,.055,-1.7,water);
  tile(4,.13,2.88,4.6,.08,1.1,soil);
  for(let i=0;i<20;i++){
    const z=5.45-i*.56;
    tile(1.72,.072,.49,.52+.56*Math.sin((z+.85)*.58),.031,z,stone).rotation.y=.084*Math.cos(z);
  }
  for(const x of [-7.2,6.9]){
    tile(.13,.74,10.9,x,.51,-.2,wood);
    for(let i=0;i<8;i++)tile(.14,.9,.14,x,.45,4.9-i*1.5,metal);
  }
  for(const x of [-3.7,-2.3,1.47])tile(.63,.20,.46,x,.29,-5.3,stone);
  const sign=tile(.88,.46,.09,2.28,.9,4.85,metal);
  tile(.085,.78,.085,2.28,.39,4.85,wood);
  tile(.16,.16,.023,2.04,.92,4.905,marker).rotation.z=Math.PI/4;
  const ambient=new THREE.HemisphereLight('#fff7df','#8f9d77',1.8);
  const sun=new THREE.DirectionalLight('#fff1d3',2.4);sun.position.set(-6,8,5);scene.add(ambient,sun);
  const display=()=>({enabled,seed,backend:view?.info.backend??'headless',groups:vegetation?.read()??[]});
  const refresh=(force=false)=>{
    if(!environment)return;
    vegetation?.update({tick:environment.simulation.tick,dt:environment.simulation.fixedDt,
      weather:environment.timeline.environmentState(),camera,force});
  };
  async function setEnabled(on){
    enabled=on;
    if(!on){vegetation?.dispose();vegetation=null;return;}
    if(!container||closing)return;
    if(!vegetation){
      // No module evaluation or GPU allocation when an archive opens disabled.
      pending??=import('./vegetation.js');
      const {createVegetation}=await pending;
      if(!enabled||closing||signal.aborted||vegetation)return;
      vegetation=createVegetation(THREE,scene,{seed,patches,groundHeight:(x,z)=>
        x<0?0:(x>=2.6&&z>-.34&&z<2.54?.146:.111)});
    }
    refresh(true);
  }
  return {scene,camera,renderer,walkableMesh:floor,
    async setup({scene:api,world}){
      environment=world;
      await setEnabled(enabled!==false);
      api.registerEntity({id:'vegetation_display',label:'花园植被显示',object:sign,read:display});
      api.registerAction({target:'vegetation_display',name:'set_display',description:'开启或停用植被绘制；不修改天气、物理和种植床。',
        parameters:{type:'object',properties:{enabled:{type:'boolean'}},required:['enabled'],additionalProperties:false},
        async execute({enabled}){await setEnabled(enabled);},
        verify({after,args}){return {verified:after.enabled===args.enabled&&(!container||Boolean(vegetation)===args.enabled)};}
      });
    },
    onFixedStep(_dt,tick){if(tick%3===0)refresh();},
    serialize(){return {enabled,seed,...(mode!=='auto'?{mode}:{})};},
    async restore(saved){if(saved){seed=finiteSeed(saved.seed);await setEnabled(saved.enabled!==false);}}
  };
}
