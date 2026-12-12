import * as z from 'zod/v4';
import { IncrementalSha256 } from '../../modules/artifact/IncrementalSha256.js';

const hex=z.string().regex(/^[0-9a-f]{64}$/);
const text=z.string().min(1).max(100).refine(s=>s.trim()===s);
const entry=z.object({key:hex,geometry:hex,label:text,category:text}).strict();
export const semanticReviewsSchema=z.object({
  version:z.literal(1),sourceHash:hex,
  entries:z.array(entry).max(8192).refine(values=>new Set(values.map(v=>v.key)).size===values.length)
}).strict();

const encoder=new TextEncoder();
const hash=data=>new IncrementalSha256().update(encoder.encode(JSON.stringify(data))).digestHex();
const validKey=s=>typeof s==='string'&&s.trim()&&s.length<=256;

// Do not reuse a path or UUID across runs. Anonymous or duplicate keys remain session-only.
function keyOf(object,parents,binding,code){
  const explicit=object.userData?.semantic?.id;
  if(validKey(explicit))return hash(['author',explicit]);
  if(validKey(binding?.id))return hash(['binding',binding.id]);
  if(validKey(code?.variable))return hash(['source',code.entry,code.variable]);
  if(validKey(object.name))return hash(['named',parents,object.name]);
  return null;
}

function geometryOf(object,budget){
  if(budget.cache.has(object))return budget.cache.get(object);
  budget.cache.set(object,null);
  const g=object.geometry;
  if(object.isInstancedMesh||object.isSkinnedMesh||object.isBatchedMesh)return null;
  const digest=new IncrementalSha256();
  digest.update(encoder.encode(JSON.stringify([object.type,g?.type,object.name,object.children.length])));
  if(g){
    if(!g.attributes?.position)return null;
    for(const attribute of [g.attributes.position,g.index].filter(Boolean)){
      const data=attribute.array;
      if(!ArrayBuffer.isView(data)||data.byteLength>budget.bytes)return null;
      budget.bytes-=data.byteLength;
      digest.update(encoder.encode(JSON.stringify([data.constructor.name,attribute.count,attribute.itemSize,
        attribute.normalized,attribute.offset,attribute.data?.stride,data.byteLength])));
      digest.update(data);
    }
  }
  for(const child of object.children){
    if(!budget.byObject.has(child))continue;
    const childHash=geometryOf(child,budget);
    if(!childHash)return null;
    // The group's world pose may change. Relative placement belongs to the assembly.
    const pose=child.matrixAutoUpdate?[child.position.toArray(),child.quaternion.toArray(),child.scale.toArray()]:child.matrix.toArray();
    digest.update(encoder.encode(JSON.stringify([childHash,pose])));
  }
  const result=digest.digestHex();
  budget.cache.set(object,result);
  return result;
}

export function reviewArchive({scene,internal,source,bindings,reviews}){
  let touched=false;
  function index(){
    const byKey=new Map(),byObject=new Map(),registered=bindings();
    let remaining=8192,complete=true;
    function walk(parent,parents){
      for(const object of parent.children){
        if(--remaining<0||parents.length>=128){complete=false;return;}
        if(internal(object))continue;
        const key=keyOf(object,parents,registered.get(object),source.get(object));
        byObject.set(object,key);
        if(key){
          byKey.set(key,byKey.has(key)?null:object);
        }
        if(object.children.length)walk(object,[...parents,[object.type,String(object.name).slice(0,256)]]);
        if(!complete)return;
      }
    }
    walk(scene,[]);
    return {byKey,byObject,complete,budget:{bytes:64*1024*1024,cache:new Map(),byObject}};
  }

  function snapshot(){
    if(!touched)return {entries:[],skipped:[]};
    const {byObject,byKey,complete,budget}=index();
    const entries=[],skipped=[];
    for(const [object,key] of byObject){
      const review=reviews.get(object);
      if(!review)continue;
      const reason=!complete?'SCAN_LIMIT':!key?'NO_STABLE_ID':byKey.get(key)!==object?'AMBIGUOUS_ID':null;
      const geometry=reason?null:geometryOf(object,budget);
      if(!geometry)skipped.push({label:review.label,reason:reason||'GEOMETRY_UNAVAILABLE'});
      else entries.push({key,geometry,...review});
    }
    return {entries,skipped};
  }

  function restore(snapshot,sourceHash){
    const {entries,sourceHash:expected}=semanticReviewsSchema.parse(snapshot);
    const skipped=[];
    if(expected!==sourceHash)return {restored:0,skipped:entries.map(({label})=>({label,reason:'SOURCE_CHANGED'}))};
    const {byKey,complete,budget}=index();
    const pending=[];
    for(const {key,geometry,label,category} of entries){
      const object=byKey.get(key);
      if(!complete||!object||geometryOf(object,budget)!==geometry){
        skipped.push({label,reason:!complete?'SCAN_LIMIT':object===null?'AMBIGUOUS_ID':!object?'MISSING':'GEOMETRY_CHANGED'});
        continue;
      }
      pending.push([object,{label,category}]);
    }
    if(pending.length)touched=true;
    for(const [object,review] of pending)reviews.set(object,review);
    return {restored:pending.length,skipped};
  }
  return {snapshot,restore,touch(){touched=true;}};
}
