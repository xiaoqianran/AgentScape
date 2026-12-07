import {describe,it,expect,vi} from 'vitest';
import {mergeCodeProjectBranches,previewLocalCodeMerge,saveLocalCodeMerge} from '../../apps/studio/code-project/WorldBranchMerge.js';
import {AuthoringWorldStore} from '../../apps/studio/persistence/AuthoringWorldStore.js';

const id='world_'+'c'.repeat(32);
const make=()=>({schema:'agentscape.code-project',schemaVersion:1,id,name:'Observatory',
  entry:'main.js',source:'export function createProject(){}',files:{'a.js':'export const a=1;','b.js':'export const b=1;'},
  resources:{'old.txt':{mime:'text/plain',base64:'YQ=='}},state:{tick:2},runtime:{snapshot:{objects:[]}}});
const branch=()=>{const base=make();return {base,local:structuredClone(base),remote:structuredClone(base)};};

describe('three-way authored world merge',()=>{
  it('merges independent source/resource changes and preserves the originals without importing code',async()=>{
    const inputs=branch();
    inputs.local.source+='\nthrow new Error("must not execute");';
    inputs.remote.files['b.js']='export const b=2;';
    delete inputs.remote.resources['old.txt'];
    inputs.local.resources['new.txt']={mime:'text/plain',base64:'Yg=='};
    const snapshot=structuredClone(inputs);
    const result=await mergeCodeProjectBranches(inputs);
    expect(result).toMatchObject({status:'mergeable',conflicts:[],omittedState:['state','runtime'],
      project:{source:inputs.local.source,files:{'a.js':inputs.base.files['a.js'],'b.js':inputs.remote.files['b.js']},resources:{'new.txt':inputs.local.resources['new.txt']}}});
    // The remote deletion also wins; the added file remains.
    expect(Object.keys(result.project.resources)).toEqual(['new.txt']);
    expect(result.project).not.toHaveProperty('runtime');
    expect(result.project).not.toHaveProperty('state');
    expect(inputs).toEqual(snapshot);
  });
  it('does not guess when two branches edit or delete the same item',async()=>{
    const inputs=branch();
    inputs.local.files['a.js']='export const a=2;';
    delete inputs.remote.files['a.js'];
    inputs.local.name='Local';
    inputs.remote.name='Remote';
    const result=await mergeCodeProjectBranches(inputs);
    expect(result).toMatchObject({status:'conflict',project:null,conflicts:[
      {scope:'project',key:'name',local:'modified',remote:'modified'},
      {scope:'file',key:'a.js',local:'modified',remote:'deleted'}
    ]});
  });
  it('deduplicates equal additions, rejects missing imported dependencies and mismatched identities',async()=>{
    const inputs=branch();
    inputs.local.files['extra.js']=inputs.remote.files['extra.js']='export const value=1;';
    expect((await mergeCodeProjectBranches(inputs)).project.files['extra.js']).toBe('export const value=1;');
    inputs.local.source="import './a.js'; export function createProject(){}";
    delete inputs.remote.files['a.js'];
    await expect(mergeCodeProjectBranches(inputs)).rejects.toThrow('PROJECT_IMPORT_NOT_FOUND');
    inputs.remote.id='world_other';
    await expect(mergeCodeProjectBranches(inputs)).rejects.toThrow('WORLD_MERGE_ID_MISMATCH');
  });
  it('preserves branch symmetry across deterministic independent changes',async()=>{
    let seed=123;
    const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32);
    for(let i=0;i<48;i++){
      const inputs=branch();
      for(let j=0;j<12;j++){
        const key='f'+j+'.js';
        inputs.base.files[key]=inputs.local.files[key]=inputs.remote.files[key]='export const v=0;';
        const side=random()<.5?inputs.local:inputs.remote;
        if(random()<.5)delete side.files[key];else side.files[key]='export const v='+j+';';
      }
      const left=await mergeCodeProjectBranches(inputs);
      const right=await mergeCodeProjectBranches({base:inputs.base,local:inputs.remote,remote:inputs.local});
      expect(left.status).toBe('mergeable');
      expect(left.project).toEqual(right.project);
      for(const [key,value] of Object.entries(inputs.base.files)){
        const expected=inputs.local.files[key]===value?inputs.remote.files[key]:inputs.local.files[key];
        expect(left.project.files[key]).toBe(expected);
      }
    }
  });
  it('saves a new explicit-run draft only when the preview still matches both heads',async()=>{
    const {base,local,remote}=branch();
    local.files['a.js']='export const a=2;';remote.files['b.js']='export const b=2;';
    const store=new AuthoringWorldStore({indexedDBImpl:null});
    await store.save({id,document:{project:local,revision:1}});
    const record=(version,content)=>({id,version,kind:'code-project',content});
    const repository={version:vi.fn(async()=>record(1,base)),get:vi.fn(async()=>record(2,remote))};
    const preview=await previewLocalCodeMerge({id,baseVersion:1,repository,store});
    const saved=await saveLocalCodeMerge({preview,repository,store});
    expect(saved.id).not.toBe(id);
    expect((await store.load(saved.id)).document).toMatchObject({requiresExplicitRun:true,project:{id:saved.id,files:{'a.js':local.files['a.js'],'b.js':remote.files['b.js']}}});
    expect((await store.load(id)).document.project).toEqual(local);
    repository.get.mockResolvedValue(record(3,remote));
    await expect(saveLocalCodeMerge({preview,repository,store})).rejects.toThrow('WORLD_MERGE_PREVIEW_STALE');
    expect(await store.list()).toHaveLength(2);
  });
});
