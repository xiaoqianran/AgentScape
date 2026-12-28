import {expect,it,vi} from 'vitest';
import {mkdtemp,rm,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHomePublication} from '../../apps/agent-host/HomePublication.mjs';
import {ownerScopeHash} from '../../apps/agent-host/OwnerSnapshotFile.mjs';
import {WorldStorage} from '../../application/scene/WorldStorage.js';

// Unit storage tests fix the rendered pixels; dev/acceptance/home-publication.mjs renders via real Chromium.
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aB1sAAAAASUVORK5CYII=','base64');
async function fixture(directory,worldId='house'){
  const p={},a={},actorId='resident',displayId='tv';
  const host={owns:(who,id)=>who===p&&id===actorId,
    dispatch:async(_,command)=>({files:[{path:command.path,content:'<p>fixed</p>'}],frame:new Blob([pixel],{type:'image/png'})})};
  const pub=await createHomePublication(host,{directory,worldId,actorId,principal:p,displays:[{worldId,displayId,principal:a}]});
  const blockDir=join(directory,'publication-blocks-'+ownerScopeHash(worldId,actorId));
  return {p,a,displayId,pub,blockDir,emit:i=>pub.publish(p,{path:'document'+i+'.html'})};
}
it('bounds committed blocks, rejects at capacity without writing, removes withdrawn and crash orphans only in the owning namespace',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'home-publication-quota-'));
  try{
    const x=await fixture(dir),other=await fixture(dir,'next-house');
    const survivor=await other.emit(0);
    const versions=[];for(let i=0;i<32;i++)versions.push((await x.emit(i)).version);
    const listing=()=>readdir(x.blockDir);
    expect(await listing()).toHaveLength(33); // all roots share the same image block
    for(let i=32;i<48;i++)await expect(x.emit(i)).rejects.toMatchObject({code:'PUBLICATION_LIMIT'});
    expect((await x.emit(0)).version).toBe(versions[0]);expect(await listing()).toHaveLength(33);
    for(const v of versions)await x.pub.withdraw(x.p,v);
    expect(await listing()).toHaveLength(0);
    for(let i=0;i<6;i++)await x.pub.withdraw(x.p,(await x.emit(i+50)).version);
    expect(await listing()).toHaveLength(0);
    const {version}=await x.emit(0);
    await writeFile(join(x.blockDir,'0'.repeat(64)),pixel); // uncommitted before abrupt exit
    await writeFile(join(x.blockDir,'.pending-00000000-0000-0000-0000-000000000000'),pixel);
    await x.pub.restore(x.p);expect(await listing()).toHaveLength(2);
    expect((await x.emit(0)).version).toBe(version);
    expect((await other.pub.restore(other.p)).versions).toEqual([survivor.version]);
    x.pub.close();other.pub.close();
  }finally{await rm(dir,{force:true,recursive:true});}
});
it('revoking then regranting during an in-flight read rejects its original delivery',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'home-publication-race-'));
  let unblock,reading;const gate=new Promise(r=>unblock=r),started=new Promise(r=>reading=r);
  try{
    const x=await fixture(dir),{version}=await x.emit(1);
    const grant=()=>x.pub.grant(x.p,{displayId:x.displayId,version,expiresAt:Date.now()+60000});
    await grant();
    const read=WorldStorage.prototype.read;
    vi.spyOn(WorldStorage.prototype,'read').mockImplementationOnce(async function(...args){reading();await gate;return read.call(this,...args);});
    const frame=x.pub.frame(x.a);await started;
    await x.pub.revoke(x.p,x.displayId);await grant();unblock();
    await expect(frame).rejects.toMatchObject({code:'PUBLICATION_FORBIDDEN'});
    expect((await x.pub.frame(x.a)).size).toBe(pixel.length);x.pub.close();
  }finally{unblock();vi.restoreAllMocks();await rm(dir,{force:true,recursive:true});}
});

it('explicit caption stays bound to its immutable frame and live grant, including restore',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'home-publication-caption-'));
  let release,reading;const started=new Promise(r=>reading=r),gate=new Promise(r=>release=r);
  try{
    const x=await fixture(dir),plain=await x.emit(1);
    const caption=await x.pub.publish(x.p,{path:'document1.html',publicText:'fixed'});
    expect(caption.version).not.toBe(plain.version);
    expect(caption.frameHash).toBe(plain.frameHash);
    const grant=version=>x.pub.grant(x.p,{displayId:x.displayId,version,expiresAt:Date.now()+60000});
    await grant(plain.version);
    await expect(x.pub.readCaption(x.a,plain.version)).rejects.toMatchObject({code:'PUBLICATION_FORBIDDEN'});
    await grant(caption.version);
    await expect(x.pub.readCaption({},caption.version)).rejects.toMatchObject({code:'PUBLICATION_FORBIDDEN'});
    await expect(x.pub.readCaption(x.a,plain.version)).rejects.toMatchObject({code:'PUBLICATION_FORBIDDEN'});
    const proof={displayId:x.displayId,version:caption.version,frameHash:caption.frameHash,text:'fixed'};
    const original=await x.pub.readCaption(x.a,caption.version);
    expect(original).toEqual(proof);
    expect(x.pub.isCaptionCurrent(original)).toBe(true);
    expect(x.pub.isCaptionCurrent({...original})).toBe(false);
    const read=WorldStorage.prototype.read;
    vi.spyOn(WorldStorage.prototype,'read').mockImplementationOnce(async function(...args){reading();await gate;return read.call(this,...args);});
    const pending=x.pub.readCaption(x.a,caption.version);pending.catch(()=>{});await started;
    await x.pub.revoke(x.p,x.displayId);await grant(caption.version);release();
    await expect(pending).rejects.toMatchObject({code:'PUBLICATION_FORBIDDEN'});
    expect(x.pub.isCaptionCurrent(original)).toBe(false);
    const renewed=await x.pub.readCaption(x.a,caption.version);
    expect(renewed).toEqual(proof);expect(x.pub.isCaptionCurrent(renewed)).toBe(true);
    await x.pub.restore(x.p);
    expect(x.pub.isCaptionCurrent(renewed)).toBe(false);
    await expect(x.pub.readCaption(x.a,caption.version)).rejects.toMatchObject({code:'PUBLICATION_FORBIDDEN'});
    await grant(caption.version);expect(await x.pub.readCaption(x.a,caption.version)).toEqual(proof);
    x.pub.close();await expect(x.pub.readCaption(x.a,caption.version)).rejects.toMatchObject({code:'PUBLICATION_FORBIDDEN'});
  }finally{release();vi.restoreAllMocks();await rm(dir,{force:true,recursive:true});}
});
