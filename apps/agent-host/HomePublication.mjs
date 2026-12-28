// Trusted single host/writer per owner. Only a registered display's frame callback goes to a viewer.
import {join} from 'node:path';
import {opendir,unlink} from 'node:fs/promises';
import {WorldStorage} from '../../application/scene/WorldStorage.js';
import {WorldDiskStorage} from '../shared/node/WorldDiskStorage.js';
import {ownerScopeHash,ownerSnapshotFile} from './OwnerSnapshotFile.mjs';
import {unpackArtifactSnapshot,validPublicText} from './AgentArtifacts.mjs';

const KIND='home-publication', limit=32;
const fail=code=>{throw Object.assign(new Error(code),{code});};
const id=s=>typeof s==='string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(s);
const exact=(o,keys)=>!!o && typeof o==='object' && !Array.isArray(o) &&
  Object.keys(o).length===keys.length && keys.every(k=>Object.hasOwn(o,k));
const png=b=>b.length>=8 && Buffer.from(b.subarray(0,8)).equals(Buffer.from([137,80,78,71,13,10,26,10]));
const future=t=>Number.isSafeInteger(t) && t>Date.now();

export async function createHomePublication(host,{directory,worldId,actorId,principal,displays}) {
  const file=ownerSnapshotFile(directory,{kind:KIND,worldId,actorId,maxBytes:32768});
  if(!host?.owns?.(principal,actorId) || !Array.isArray(displays) || displays.length>limit)
    fail('PUBLICATION_BAD_CONFIG');
  const targets=new Map(),credentials=new Map();
  for(const d of displays) {
    if(!id(d?.displayId) || d.worldId!==worldId || !d.principal || typeof d.principal!=='object' ||
       d.principal===principal || targets.has(d.displayId) || credentials.has(d.principal))fail('PUBLICATION_BAD_CONFIG');
    targets.set(d.displayId,d.principal); credentials.set(d.principal,d.displayId);
  }
  // Private CAS, separate from all publicly served world archives. Identical bytes use one block.
  const rootDir=join(directory,'publication-blocks-'+ownerScopeHash(worldId,actorId));
  const blocks=new WorldStorage(await new WorldDiskStorage(rootDir).initialize());
  const describe=bytes=>({hash:blocks.hashBytes(bytes),bytes:bytes.length});
  // Only this single writer's private CAS. A committed version can share its frame block with another.
  async function sweep(rs) {
    const referenced=new Set([...rs.values()].flatMap(r=>[r.root.hash,r.frame.hash]));
    for await(const e of await opendir(rootDir))
      if(e.isFile() && /^(?:[a-f0-9]{64}|\.pending-[a-f0-9-]{36})$/.test(e.name) && !referenced.has(e.name))
        await unlink(join(rootDir,e.name));
  }
  let records=new Map(),placements=new Map(),ready=false,busy=false,closed=false;
  const live=new Map(); // object capabilities only in memory, never in the snapshot
  const captions=new WeakMap(); // exact trusted proof, not its serializable fields
  const owner=p=>{if(closed || p!==principal || !host.owns(principal,actorId))fail('PUBLICATION_FORBIDDEN');};
  async function operation(p,fn,restoring=false) {
    owner(p);if(busy)fail('PUBLICATION_BUSY');busy=true;
    try {
      if(!ready && !restoring) {
        if(await file.read()!==undefined)fail('PUBLICATION_RESTORE_REQUIRED');
        ready=true;
      }
      owner(p);return await fn();
    } finally {busy=false;}
  }
  const save=(rs,ps)=>file.write({schema:1,worldId,actorId,
    versions:[...rs.values()].map(r=>r.root),placements:[...ps.values()]});
  function active(p) {
    if(closed || !ready || !host.owns(principal,actorId))fail('PUBLICATION_FORBIDDEN');
    const g=live.get(credentials.get(p));
    if(!g || !future(g.expiresAt) || !records.has(g.version))fail('PUBLICATION_FORBIDDEN');
    return g;
  }
  async function verified(root) {
    if(!exact(root,['kind','hash','bytes']) || root.kind!==KIND)fail('PUBLICATION_BAD_SNAPSHOT');
    const {data,refs}=await blocks.node(root);
    const hasCaption=Object.hasOwn(data??{},'publicText');
    if(!exact(data,['worldId','actorId','files',...(hasCaption?['publicText']:[])]) ||
      (hasCaption&&!validPublicText(data.publicText)) || data.worldId!==worldId || data.actorId!==actorId ||
      !Array.isArray(data.files) || data.files.length<1 || data.files.length>2 ||
      !data.files[0]?.path?.endsWith('.html') || (data.files.length===2 && !data.files[1]?.path?.endsWith('.css')) ||
      refs.length!==1 || !exact(refs[0],['hash','bytes']))fail('PUBLICATION_BAD_SNAPSHOT');
    unpackArtifactSnapshot({version:1,files:data.files});
    if(!png(await blocks.read(refs[0])))fail('PUBLICATION_BAD_FRAME');
    return {root,frame:refs[0],publicText:data.publicText};
  }
  return Object.freeze({
    publish:(p,{path,stylePath,publicText})=>operation(p,async()=>{
      if(publicText!==undefined&&!validPublicText(publicText))fail('PUBLICATION_BAD_PUBLIC_TEXT');
      const {files,frame}=await host.dispatch(p,{actorId,action:'artifact.capture',path,stylePath,...(publicText===undefined?{}:{publicText})});
      if(frame?.type!=='image/png'||frame.size>1048576)fail('PUBLICATION_BAD_FRAME');
      const bytes=new Uint8Array(await frame.arrayBuffer());if(!png(bytes))fail('PUBLICATION_BAD_FRAME');
      const image=describe(bytes);
      const node=Buffer.from(JSON.stringify({kind:KIND,data:{worldId,actorId,files,...(publicText===undefined?{}:{publicText})},refs:[image]}));
      const root={...describe(node),kind:KIND};
      if(!records.has(root.hash)) {
        if(records.size>=limit)fail('PUBLICATION_LIMIT');
        await sweep(records);await blocks.put(bytes,{expectedHash:image.hash});await blocks.put(node,{expectedHash:root.hash});
        const next=new Map(records).set(root.hash,{root,frame:image,publicText});
        owner(p);await save(next,placements);records=next;
      }
      return {version:root.hash,frameHash:image.hash};
    }),
    grant:(p,{version,displayId,expiresAt})=>operation(p,async()=>{
      if(!targets.has(displayId) || !records.has(version) || !future(expiresAt))fail('PUBLICATION_FORBIDDEN');
      const g={displayId,version,expiresAt},next=new Map([...placements].filter(([,v])=>future(v.expiresAt)));
      next.set(displayId,g);if(next.size>limit)fail('PUBLICATION_LIMIT');
      live.delete(displayId);await save(records,next);placements=next;owner(p);
      live.set(displayId,g);return {status:'granted'};
    }),
    revoke:(p,displayId)=>operation(p,async()=>{
      if(!targets.has(displayId) && !placements.has(displayId))fail('PUBLICATION_FORBIDDEN');
      live.delete(displayId);
      const next=new Map(placements);next.delete(displayId);
      await save(records,next);placements=next;return {status:'revoked'};
    }),
    withdraw:(p,version)=>operation(p,async()=>{
      if(!records.has(version))fail('PUBLICATION_NOT_FOUND');
      const next=new Map(records);next.delete(version);
      const ps=new Map(placements);
      for(const [k,g] of ps)if(g.version===version){ps.delete(k);live.delete(k);}
      await save(next,ps);records=next;placements=ps;await sweep(records);return {status:'withdrawn'};
    }),
    describe:(p,version)=>operation(p,()=>{
      const record=records.get(version);if(!record)fail('PUBLICATION_NOT_FOUND');
      return {worldId,actorId,version,frameHash:record.frame.hash};
    }),
    activeUntil:displayPrincipal=>active(displayPrincipal).expiresAt,
    async frame(displayPrincipal,expectedVersion) {
      const g=active(displayPrincipal);
      if(expectedVersion!==undefined && expectedVersion!==g.version)fail('PUBLICATION_FORBIDDEN');
      const bytes=await blocks.read(records.get(g.version).frame);
      if(active(displayPrincipal)!==g || !png(bytes))fail('PUBLICATION_FORBIDDEN');
      return new Blob([bytes],{type:'image/png'});
    },
    async readCaption(displayPrincipal,expectedVersion) {
      const g=active(displayPrincipal),record=records.get(g.version);
      if(g.version!==expectedVersion||!validPublicText(record.publicText))fail('PUBLICATION_FORBIDDEN');
      // Pin the exact verified frame; never reopen/render its stored source.
      const bytes=await blocks.read(record.frame);
      if(active(displayPrincipal)!==g||records.get(g.version)!==record||!png(bytes))fail('PUBLICATION_FORBIDDEN');
      const proof=Object.freeze({displayId:g.displayId,version:g.version,frameHash:record.frame.hash,text:record.publicText});
      captions.set(proof,()=>active(displayPrincipal)===g&&records.get(g.version)===record);
      return proof;
    },
    isCaptionCurrent(proof){
      try{return captions.get(proof)?.()===true;}catch{return false;}
    },
    restore:p=>operation(p,async()=>{
      ready=false;live.clear();records.clear();placements.clear();
      const state=await file.read();
      if(state===undefined){await sweep(records);ready=true;return {status:'missing'};}
      if(!exact(state,['schema','worldId','actorId','versions','placements']) || state.schema!==1 ||
         state.worldId!==worldId || state.actorId!==actorId ||
         !Array.isArray(state.versions) || state.versions.length>limit ||
         !Array.isArray(state.placements) || state.placements.length>limit)fail('PUBLICATION_BAD_SNAPSHOT');
      const rs=new Map(),ps=new Map();
      for(const root of state.versions){
        const r=await verified(root);if(rs.has(root.hash))fail('PUBLICATION_BAD_SNAPSHOT');rs.set(root.hash,r);
      }
      for(const g of state.placements){
        if(!exact(g,['displayId','version','expiresAt']) || !id(g.displayId) || !rs.has(g.version) ||
          !Number.isSafeInteger(g.expiresAt) || ps.has(g.displayId))fail('PUBLICATION_BAD_SNAPSHOT');
        ps.set(g.displayId,g);
      }
      await sweep(rs);owner(p);records=rs;placements=ps;ready=true;return {status:'restored',versions:[...rs.keys()]};
    },true),
    resume:(p,displayId)=>operation(p,()=>{
      const g=placements.get(displayId);
      if(!targets.has(displayId) || !g || !future(g.expiresAt))fail('PUBLICATION_FORBIDDEN');
      live.set(displayId,g);return {status:'granted',version:g.version};
    }),
    close(){closed=true;live.clear();},
  });
}
