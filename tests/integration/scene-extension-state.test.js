import {expect,it} from 'vitest';
import {AgentScape,WorldStorage} from '../../sdk/engine/src/index.ts';

const id='example.wall-label';
const v1={id,version:1,parse(value){
  if(typeof value?.label!=='string')throw Error('LABEL_REQUIRED');
  return {label:value.label};
}};
const v2={id,version:2,parse(value){
  if(typeof value?.caption!=='string')throw Error('CAPTION_REQUIRED');
  return {caption:value.caption};
},migrate:{1:value=>({caption:value.label})}};
const open=(codecs=[],options={})=>AgentScape.open({environment:'monument-hall',autoStart:false,extensionCodecs:codecs,...options});
const memoryStorage=()=>{const blocks=new Map();return new WorldStorage({
  write:async(key,bytes)=>blocks.set(key,bytes.slice()),read:async key=>blocks.get(key)?.slice()
});};

it('round-trips an optional extension through a host without the codec, then migrates with the installed host codec',async()=>{
  const source=await open([v1]);let opaque,fresh;
  try {
    await source.extensionState.set(id,{label:'North',session:'temporary-session',token:'test-secret'});
    const first=(await source.save()).value;
    expect(first.snapshot.extensions[id]).toEqual({version:1,required:false,state:{label:'North'}});
    expect(JSON.stringify(first)).not.toMatch(/temporary-session|test-secret/);
    opaque=await open([],{bundle:JSON.stringify(first)});
    expect(opaque.extensionState.get(id)).toBeUndefined();
    await expect(opaque.extensionState.set(id,{label:'overwrite'})).rejects.toThrow('not installed');
    const second=(await opaque.save()).value;
    expect(second.snapshot.extensions).toEqual(first.snapshot.extensions);
    fresh=await open([v2],{bundle:JSON.stringify(second)});
    const data=fresh.extensionState.get(id);data.caption='changed outside';
    expect(fresh.extensionState.get(id)).toEqual({caption:'North'});
    expect((await fresh.save()).value.snapshot.extensions[id]).toEqual({version:2,required:false,state:{caption:'North'}});
  } finally {source.close();opaque?.close();fresh?.close();}
});

it('preserves the original world on unsupported required version and failed migration; older reader cannot overwrite an optional newer envelope',async()=>{
  const scene=await open([v1]);
  try {
    await scene.addModel({id:'cup',asset:'builtin://cup',position:[2,1,3]});
    await scene.extensionState.set(id,{label:'Keep'},{required:true});
    const before=scene.snapshot(),revision=scene.getRevision(),bad=structuredClone(before);
    bad.objects=[];bad.extensions[id]={version:5,required:true,state:{newField:'opaque'},vendorNote:'keep'};
    await expect(scene.restoreSnapshot(bad,{prepared:true})).rejects.toMatchObject({code:'SCENE_EXTENSION_UNSUPPORTED'});
    expect(scene.snapshot().objects).toEqual(before.objects);
    expect(scene.getRevision()).toBe(revision);
    expect(scene.extensionState.get(id)).toEqual({label:'Keep'});
    bad.extensions[id].required=false;
    await scene.restoreSnapshot(bad,{prepared:true});
    expect(scene.extensionState.get(id)).toBeUndefined();
    await expect(scene.extensionState.set(id,{label:'override'})).rejects.toMatchObject({code:'SCENE_EXTENSION_UNSUPPORTED'});
    expect(scene.snapshot().extensions).toEqual(bad.extensions);
  } finally {scene.close();}
  const scene2=await open([{...v2,migrate:{1:()=>{throw Error('MIGRATION_FAILED');}}}]);
  try {
    await scene2.extensionState.set(id,{caption:'Keep'});
    const snapshot=scene2.snapshot();snapshot.extensions[id]={version:1,required:true,state:{label:'old'}};
    await expect(scene2.restoreSnapshot(snapshot,{prepared:true})).rejects.toThrow('MIGRATION_FAILED');
    expect(scene2.extensionState.get(id)).toEqual({caption:'Keep'});
  } finally {scene2.close();}
});

it('checks required codecs at streamed world commit, before removing any original objects',async()=>{
  const source=await open([v1]), missing=await open(), next=await open([v2]), storage=memoryStorage();
  try {
    await source.extensionState.set(id,{label:'Workshop'},{required:true});
    const root=(await source.exportWorld(storage)).value;
    await missing.addModel({id:'kept',asset:'builtin://cup',position:[1,2,3]});
    const staged=await missing.prepareWorld(storage,root);
    await expect(staged.commit()).rejects.toMatchObject({code:'SCENE_EXTENSION_UNSUPPORTED'});
    expect(missing.snapshot().objects.map(o=>o.id)).toContain('kept');
    const accepted=await next.prepareWorld(storage,root);
    await accepted.commit();
    expect(next.extensionState.get(id)).toEqual({caption:'Workshop'});
    expect(next.snapshot().extensions[id].required).toBe(true);
  } finally {source.close();missing.close();next.close();}
});

it('restores the required extension before trusted code project setup on fresh open',async()=>{
  const project={schema:'agentscape.code-project',schemaVersion:1,id:'extension-demo',name:'Demo',
    source:`export function createProject({THREE}){const scene=new THREE.Scene();return {
      scene,camera:new THREE.PerspectiveCamera(),renderer:{render(){},extensions:{has:()=>false}},
      setup({scene:api}){scene.name=api.extensionState.get('example.wall-label')?.caption||'empty';}
    }}`};
  const openProject=(project,codec)=>AgentScape.openProject({project,extensionCodecs:[codec],autoStart:false,authorized:true});
  const first=await openProject(project,v1);let second;
  try {
    await first.scene.extensionState.set(id,{label:'Hello'},{required:true});
    const archive=(await first.save()).value;
    second=await openProject(JSON.stringify(archive),v2);
    expect(second.scene.native.scene.name).toBe('Hello');
    expect(second.scene.extensionState.get(id)).toEqual({caption:'Hello'});
  } finally {first.close();second?.close();}
});
