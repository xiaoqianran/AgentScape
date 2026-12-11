import {it,expect} from 'vitest';
import {SpzWriter} from '@sparkjsdev/spark';
import {buildGaussianPages} from '../../dev/build-gaussian-pages.mjs';
import {parseGaussianPageManifest,decodeGaussianPage} from '../../modules/rendering/GaussianPageManifest.js';
import {decodeGaussianSpz} from '../../modules/rendering/GaussianSpzData.js';
it('exports independent coarse and fine SPZ pages with SH3 and verifiable counts',async()=>{
 const writer=new SpzWriter({numSplats:32,shDegree:3});
 for(let i=0;i<32;i++){
  writer.setCenter(i,(i<16?1:21)+i%16*.1,.5,.25);
  writer.setAlpha(i,.8);writer.setRgb(i,.3,.5,.8);writer.setScale(i,.06,.1,.08);writer.setQuat(i,0,0,0,1);
  writer.setSh(i,new Float32Array(9).fill(.1),new Float32Array(15).fill(.05),new Float32Array(21).fill(.03));
 }
 const input=await writer.finalize(),original=await decodeGaussianSpz(input);
 const result=await buildGaussianPages(input,{cellSize:4,farStride:4});
 const manifest=parseGaussianPageManifest(result.manifest,'https://example.org/manifest.json');
 expect(manifest.cells.length).toBe(2);expect(manifest.sourceCount).toBe(32);
 for(const [i,cell] of manifest.cells.entries()){
  const fine=await decodeGaussianPage({data:result.files.get(result.manifest.cells[i].fine.url),page:cell.fine});
  const coarse=await decodeGaussianPage({data:result.files.get(result.manifest.cells[i].coarse.url),page:cell.coarse});
  expect(fine.position).toEqual(original.data.position.slice(i*64,(i+1)*64));
  expect(fine.extra.sh3).toEqual(original.data.extra.sh3.slice(i*64,(i+1)*64));
  expect(coarse.position.length).toBe(16);
  for(let j=0;j<4;j++)expect(coarse.position.slice(j*4,j*4+4)).toEqual(fine.position.slice(j*16,j*16+4));
 }
 await expect(buildGaussianPages(input,{cellSize:4,maxCellSplats:15})).rejects.toThrow('GAUSSIAN_PAGE_BUILD_CELL_SIZE');
});
