import {it,expect} from 'vitest';
import {openCodeProject,parseCodeProject} from '../../application/native-scene/CodeProject.js';
import {exportSourceFolder,importSourceZip} from '../../apps/studio/code-project/SourceFolder.js';

const source=`export function createProject({THREE,state}){
  const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera();
  const names=state?.names??['Mug','Desk'];
  for(const name of names){
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(state?.size??1,1,1));
    mesh.name=name;
    scene.add(mesh);
  }
  return {scene,camera,renderer:{render(){},extensions:{has:()=>false}}};
}`;
const base={schema:'agentscape.code-project',schemaVersion:1,id:'review_desk',name:'Review',source};
const open=project=>openCodeProject({project,authorized:true,autoStart:false});
async function saveReview(project=base){
  const host=await open(project);
  try{
    const api=host.scene.native.semantics;
    const [mug]=api.scan().items;
    api.review({...mug,label:'手工杯',category:'ceramic-cup'});
    return await host.save();
  }finally{host.close();}
}

it('restores by identity after reordering, clears on reset and round-trips through a source ZIP',async()=>{
  const saved=await saveReview();
  expect(saved.value.semanticReviews.entries).toHaveLength(1);
  const zip=await exportSourceFolder(saved.value);
  const project=await importSourceZip(zip);
  const host=await open({...project,state:{names:['Desk','Mug']}});
  try{
    expect(host.semanticRestore).toEqual({restored:1,skipped:[]});
    const api=host.scene.native.semantics;
    const [mug]=api.scan({query:'手工杯'}).items;
    expect(mug).toMatchObject({name:'Mug',nodePath:'1',source:'review',category:'ceramic-cup'});
    api.review({...mug,reset:true});
    expect((await host.save()).value.semanticReviews).toBeUndefined();
  }finally{host.close();}
});
it('recognizes moved assemblies but discards labels after a nested mesh changes shape or placement',async()=>{
  const project={...base,source:source.replace('scene.add(mesh);',`
    const group=new THREE.Group(),inner=new THREE.Group();
    group.name=name; mesh.name='part';
    group.position.z=state?.z??0; mesh.position.x=state?.offset??0;
    inner.add(mesh); group.add(inner); scene.add(group);
  `)};
  const {integrity,...value}=(await saveReview(project)).value;
  for(const state of [{z:5},{size:2},{offset:1}]){
    const host=await open({...value,state});
    try{
      if(state.z)expect(host.semanticRestore).toEqual({restored:1,skipped:[]});
      else expect(host.semanticRestore).toMatchObject({restored:0,skipped:[{reason:'GEOMETRY_CHANGED'}]});
    }finally{host.close();}
  }
});
it('rejects duplicate archive entries and changed integrity',async()=>{
  const {value}=await saveReview();
  value.semanticReviews.entries[0].label='Forged';
  await expect(parseCodeProject(value)).rejects.toThrow('INTEGRITY');
  delete value.integrity;
  value.semanticReviews.entries.push({...value.semanticReviews.entries[0]});
  await expect(parseCodeProject(value)).rejects.toThrow();
});
it.each([
  [{state:{size:2}},'GEOMETRY_CHANGED'],
  [{state:{names:['Mug','Mug']}},'AMBIGUOUS_ID'],
  [{state:{names:['Kettle','Desk']}},'MISSING'],
  [{source:source+'\n// different project version'},'SOURCE_CHANGED']
])('does not reuse unsafe annotation when %j',async(changes,reason)=>{
  const {integrity,...project}=(await saveReview()).value;
  const host=await open({...project,...changes});
  try{
    expect(host.semanticRestore).toMatchObject({restored:0,skipped:[{reason}]});
    expect(host.scene.native.semantics.scan({query:'手工杯'}).items).toHaveLength(0);
  }finally{host.close();}
});
it('reports ambiguous and anonymous targets and prevents edits during frozen saves',async()=>{
  for(const name of ['','Mug']){
    const result=await saveReview({...base,state:{names:[name,name]}});
    expect(result.value.semanticReviews).toBeUndefined();
    expect(result.diagnostics[0].reason).toBe(name?'AMBIGUOUS_ID':'NO_STABLE_ID');
  }
  const host=await open(base);
  let thaw;
  try{
    const api=host.scene.native.semantics;
    const [target]=api.scan().items;
    await host.save({retainFreeze:release=>{thaw=release;}});
    expect(()=>api.review({...target,category:'x',label:'Y'})).toThrow();
  }finally{thaw?.();host.close();}
});
