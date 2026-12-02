import { expect,it } from 'vitest';
import * as THREE from 'three';
import { ScenePresentation } from '../../modules/world/runtime/ScenePresentation.js';
import { SceneSerializer } from '../../modules/world/runtime/SceneSerializer.js';

it('owns one live rig without mutating the viewport or environment lights',()=>{
  const scene=new THREE.Scene(),environmentLight=new THREE.AmbientLight();
  scene.add(environmentLight);
  const rig=new ScenePresentation(scene);
  const camera={name:'Shot',position:[4,3,2],target:[0,0,0],fov:40};
  const light={type:'directional',name:'Sun',position:[2,5,2],target:[0,0,0],intensity:3};
  const state=rig.replace({camera,lights:[light]});
  const root=scene.getObjectByName('AgentScapePresentation');
  expect(root.children).toHaveLength(2);
  expect(root.getObjectByName('Shot').isPerspectiveCamera).toBe(true);
  expect(root.getObjectByName('Sun').isDirectionalLight).toBe(true);
  state.camera.position[0]=999;
  expect(rig.snapshot().camera.position).toEqual([4,3,2]);
  expect(()=>rig.replace({camera:{...camera,near:10,far:1}})).toThrow('SCENE_EXPORT_CAMERA_INVALID');
  expect(scene.getObjectByName('AgentScapePresentation')).toBe(root);
  rig.replace({lights:[light]});
  expect(scene.children).toHaveLength(2);
  expect(root.parent).toBeNull();
  expect(scene.getObjectByName('Shot')).toBeUndefined();
  rig.replace({});
  expect(scene.children).toEqual([environmentLight]);
  expect(rig.snapshot()).toBeNull();
  rig.replace({camera});
  rig.dispose();
  expect(scene.children).toEqual([environmentLight]);
});

it('validates presentation before an imported snapshot can mutate its world',()=>{
  const serializer=new SceneSerializer();
  const base={schema:'agentscape.scene',schemaVersion:1,objects:[],assets:[]};
  expect(serializer.validate(base)).toBe(base);
  expect(()=>serializer.validate({...base,presentation:{camera:{position:[0,0,0],target:[0,0,0]}}})).toThrow('SCENE_EXPORT_DIRECTION_INVALID');
  expect(()=>serializer.validate({...base,presentation:{lights:[{type:'point',position:[0,0,0],intensity:-1}]}})).toThrow();
});

it('persists HDRI-only settings and shadow flags independently of the object rig',()=>{
  const scene=new THREE.Scene(),changes=[];
  const rig=new ScenePresentation(scene,(state,camera)=>changes.push({state,camera}));
  expect(rig.replace({environment:{preset:'interior',intensity:1.4,background:true}})).toEqual({camera:null,lights:[],environment:{preset:'interior',intensity:1.4,background:true}});
  expect(scene.children).toHaveLength(0);
  const saved=rig.snapshot();
  expect(()=>rig.replace({environment:{preset:'https://untrusted.example/test.hdr'}})).toThrow();
  expect(rig.snapshot()).toEqual(saved);
  rig.replace({...saved,lights:[{type:'point',position:[0,2,0],intensity:20,castShadow:true}]});
  expect(scene.getObjectByName('point').castShadow).toBe(true);
  expect(changes).toHaveLength(2);
  rig.replace({});
  expect(rig.snapshot()).toBeNull();
});

it('projects authored high-resolution shadow settings onto Three lights without changing legacy defaults',()=>{
  const scene=new THREE.Scene(),rig=new ScenePresentation(scene);
  const directional={type:'directional',name:'Cinematic Sun',position:[10,15,8],target:[0,0,0],intensity:3,castShadow:true};
  rig.replace({lights:[{...directional,shadow:{mapSize:4096,extent:30,bias:-.0002,normalBias:.025,radius:2}}]});
  const light=scene.getObjectByName('Cinematic Sun');
  expect(light.shadow.mapSize.toArray()).toEqual([4096,4096]);
  expect(light.shadow.camera).toMatchObject({left:-30,right:30,top:30,bottom:-30});
  expect(light.shadow).toMatchObject({bias:-.0002,normalBias:.025,radius:2});
  expect(rig.snapshot().lights[0].shadow).toEqual({mapSize:4096,extent:30,bias:-.0002,normalBias:.025,radius:2});
  rig.replace({lights:[directional]});
  expect(scene.getObjectByName('Cinematic Sun').shadow.mapSize.toArray()).toEqual([1024,1024]);
  expect(rig.snapshot().lights[0].shadow).toBeUndefined();
  rig.dispose();
});

it('rejects oversized authored shadow atlases and preserves the installed rig on failure',()=>{
  const scene=new THREE.Scene(),rig=new ScenePresentation(scene);
  const point={type:'point',position:[0,3,0],intensity:10,castShadow:true};
  const sun={type:'directional',position:[10,10,10],target:[0,0,0],intensity:2,castShadow:true,shadow:{mapSize:4096}};
  rig.replace({lights:[sun]});const previous=rig.snapshot();
  expect(()=>rig.replace({lights:[{...point,shadow:{mapSize:4096}}]})).toThrow();
  expect(()=>rig.replace({lights:[sun,sun,sun]})).toThrow();
  expect(rig.snapshot()).toEqual(previous);expect(scene.children).toHaveLength(1);
  expect(()=>rig.replace({lights:Array.from({length:8},()=>point)})).not.toThrow();
  rig.dispose();
});
