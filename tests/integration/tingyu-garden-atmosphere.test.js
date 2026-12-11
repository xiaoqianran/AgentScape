import {it,expect} from 'vitest';
import * as T from 'three';
import {createGardenRoute,createRain,koiPositions} from '../../examples/tingyu-garden/atmosphere.js';
import {discoverExampleWorlds,packageExampleWorld} from '../../dev/exampleWorldPlugin.js';
import {openCodeProject} from '../../application/native-scene/CodeProject.js';

it('clamps route endpoints and keeps bridge elevations and finite headings',()=>{
 const bridge=new T.Group();bridge.position.set(-2.2,0,.6);bridge.rotation.y=-.13;
 const route=createGardenRoute(T,bridge,x=>.12+1.25*Math.max(0,1-(x/8.8)**2));
 expect(route.length).toBeGreaterThan(30);
 expect(route.sample(-100).toArray()).toEqual(route.sample(0).toArray());
 expect(route.sample(1e5).toArray()).toEqual(route.sample(route.length).toArray());
 expect(route.sample(NaN).toArray()).toEqual(route.sample(0).toArray());
 let peak=0;for(let i=0;i<=200;i++){const d=route.length*i/200;const p=route.sample(d);peak=Math.max(peak,p.y);expect(route.heading(d).length()).toBeCloseTo(1);expect(p.toArray().every(Number.isFinite)).toBe(true);}
 expect(peak).toBeGreaterThan(1.4);
 expect(route.heading(-100).length()).toBeCloseTo(1);
 expect(route.heading(1e5).length()).toBeCloseTo(1);
});

it('keeps rain endpoints on the same wrap phase and koi within the pond',()=>{
 const rain=createRain(T,24);
 try{const p=rain.mesh.geometry.attributes.position,o=rain.mesh.geometry.attributes.dropOffset;
 expect(p.count).toBe(48);for(let i=0;i<48;i+=2){expect(p.getY(i)).toBe(p.getY(i+1));expect(o.getX(i)).toBe(0);expect(o.getX(i+1)).toBeGreaterThan(.4);expect(o.getX(i+1)).toBeLessThan(.7);}
 rain.update(3,true,true);expect(rain.mesh.visible).toBe(true);rain.update(4,false,false);expect(rain.mesh.visible).toBe(false);
 for(let t=0;t<100;t+=2)for(const k of koiPositions(T,t)){expect(Math.abs(k.x)).toBeLessThan(6);expect(Math.abs(k.y)).toBeLessThan(3.3);}
 }finally{rain.dispose();}
});

it('auto tour reverses at both endpoints, rejects invalid seeks and restores reverse direction',async()=>{
 const world=discoverExampleWorlds(process.cwd()).find(w=>w.slug==='tingyu-garden');
 const host=await openCodeProject({project:await packageExampleWorld(process.cwd(),world),authorized:true,autoStart:false});
 let fresh;
 const act=async(name,args)=>{const j=host.scene.interact({action:'custom',target:'walkway',name,args});return host.scene.waitJob(j.id)};
 const state=()=>host.scene.inspect('walkway').state;
 let t=0;const tick=()=>{t+=100;host.frame(t)};
 try{
  expect((await act('seek',{progress:1.1})).status).toBe('failed');
  expect(state().progress).toBe(0);
  expect((await act('seek',{progress:1})).status).toBe('succeeded');
  expect((await act('set_tour',{enabled:true})).status).toBe('succeeded');
  tick();tick();expect(state().direction).toBe(-1);tick();expect(state().progress).toBeLessThan(1);
  const saved=await host.scene.save();fresh=await openCodeProject({project:saved.value,authorized:true,autoStart:false});
  expect(fresh.scene.inspect('walkway').state.direction).toBe(-1);
  expect(fresh.scene.inspect('walkway').state.progress).toBeCloseTo(state().progress);
  await act('seek',{progress:0});tick();tick();expect(state().direction).toBe(1);tick();expect(state().progress).toBeGreaterThan(0);
  await act('set_walk',{enabled:false});expect(state().touring).toBe(false);expect(host.scene.native.camera.fov).toBe(42);
  const progress=state().progress;tick();expect(state().progress).toBe(progress);
 }finally{fresh?.close();host.close();}
},60000);
