import {describe,it,expect} from 'vitest';
import {createHash} from 'node:crypto';
import {SpzWriter} from '@sparkjsdev/spark';
import {parseGaussianPageManifest,downloadGaussianPage,decodeGaussianPage,readGaussianHttpBytes} from '../../modules/rendering/GaussianPageManifest.js';
import {selectGaussianPageCut,packGaussianPages} from '../../modules/rendering/GaussianPageCut.js';
const source=(count)=>({url:'cell.spz',splatCount:count,encodedBytes:100,sha256:'a'.repeat(64)});
const cell=(id,x)=>({id,bounds:{min:[x,-1,-1],max:[x+1,1,1]},coarse:source(10),fine:source(50)});
const manifest={schema:'agentscape.gaussian-pages',schemaVersion:1,shDegree:0,cells:[cell('a',0),cell('b',20),cell('c',40)]};
describe('Gaussian HTTP page manifests',()=>{
 it('keeps coarse coverage and selects nearest upgrades within budget',()=>{
   const m=parseGaussianPageManifest(manifest,'https://example.org/manifest.json');
   const cut=selectGaussianPageCut(m.cells,[20,0,0],{nearDistance:100,capacity:70});
   expect([...cut.target.values()].map(p=>p.id)).toEqual(['a:coarse','b:fine','c:coarse']);
   expect(cut.count).toBe(70);expect(cut.limited).toBe(2);
   expect(()=>selectGaussianPageCut(m.cells,[0,0,0],{nearDistance:2,capacity:29})).toThrow('GAUSSIAN_COARSE_CAPACITY');
 });
 it('rejects duplicate ids and invalid bounds',()=>{
   expect(()=>parseGaussianPageManifest({...manifest,cells:[cell('a',0),cell('a',20)]},'https://example.org/')).toThrow('GAUSSIAN_PAGE_CELL_INVALID');
   expect(()=>parseGaussianPageManifest({...manifest,cells:[{...cell('a',0),bounds:{min:[2,0,0],max:[1,1,1]}}]},'https://example.org/')).toThrow('GAUSSIAN_PAGE_CELL_INVALID');
 });
 it('checks streamed length, hash, decoded layout and spatial bounds',async()=>{
   const writer=new SpzWriter({numSplats:4,shDegree:0});
   for(let i=0;i<4;i++){writer.setCenter(i,.25,0,i*.1);writer.setAlpha(i,1);writer.setRgb(i,.5,.3,.2);writer.setScale(i,.1,.1,.1);writer.setQuat(i,0,0,0,1);}
   const bytes=await writer.finalize();
   const page={...source(4),url:'https://example.org/cell.spz',encodedBytes:bytes.length,decodedBytes:256,sha256:createHash('sha256').update(bytes).digest('hex'),bounds:{min:[0,-1,-1],max:[1,1,1]},shDegree:0};
   const fetcher=async()=>new Response(bytes);
   const result=await downloadGaussianPage(page,undefined,fetcher),data=await decodeGaussianPage(result);
   expect(data.position.length).toBe(16);
   await expect(downloadGaussianPage({...page,sha256:'0'.repeat(64)},undefined,fetcher)).rejects.toThrow('GAUSSIAN_PAGE_INTEGRITY');
   await expect(readGaussianHttpBytes(page.url,{maxBytes:bytes.length-1,fetcher})).rejects.toThrow('GAUSSIAN_PAGE_ENCODED_LIMIT');
   await expect(decodeGaussianPage({...result,page:{...page,bounds:{min:[5,5,5],max:[6,6,6]}}})).rejects.toThrow('GAUSSIAN_PAGE_BOUNDS_MISMATCH');
   const target={position:new Float32Array(40),color:new Float32Array(40),covariance:new Float32Array(80),extra:{}};
   expect(packGaussianPages([data,data],target)).toBe(8);
   expect([...target.position.slice(0,16)]).toEqual([...data.position]);
   expect(target.color[35]).toBe(0);
 });
});
