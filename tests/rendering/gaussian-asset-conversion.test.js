import {it,expect} from 'vitest';
import {convertGaussianAssetToSpz} from '../../dev/convert-gaussian-asset.mjs';
import {decodeGaussianSpz} from '../../modules/rendering/GaussianSpzData.js';
function ply({clip=false,bigEndian=false}={}){
 const names=['x','y','z','f_dc_0','f_dc_1','f_dc_2','opacity','scale_0','scale_1','scale_2','rot_0','rot_1','rot_2','rot_3',...Array.from({length:9},(_,i)=>'f_rest_'+i)];
 const header=Buffer.from('ply\nformat binary_'+(bigEndian?'big':'little')+'_endian 1.0\nelement vertex 2\n'+names.map(k=>'property float '+k).join('\n')+'\nend_header\n'),data=new Uint8Array(names.length*8),view=new DataView(data.buffer);
 for(let i=0;i<2;i++){
  const values=[1+i,2,3,0,0,0,0,-2,-2,-2,1,0,0,0,...Array.from({length:9},(_,j)=>clip&&j===0?5:j*.0625)];
  values.forEach((v,j)=>view.setFloat32((i*names.length+j)*4,v,!bigEndian));
 }
 return new Uint8Array(Buffer.concat([header,data]));
}
it.each([false,true])('converts standard binary PLY with SH order, endian=%s',async bigEndian=>{
 const result=await convertGaussianAssetToSpz(ply({bigEndian}),{format:'ply'});
 expect(result.report).toMatchObject({sourceCount:2,shDegree:1,clipping:{scale:0,color:0,sh:0}});
 const decoded=await decodeGaussianSpz(result.bytes,{includeRawHarmonics:true});
 expect([...decoded.data.position]).toEqual([1,2,3,0,2,2,3,0]);
 expect(decoded.data.harmonics[0].slice(0,9)).toEqual(new Float32Array([0,.1875,.375,.0625,.25,.4375,.125,.3125,.5]));
 expect(decoded.data.color[3]).toBeCloseTo(.5,2);
});
it('rejects malformed or clipped input unless explicitly authorized',async()=>{
 await expect(convertGaussianAssetToSpz(ply().subarray(0,-1),{format:'ply'})).rejects.toThrow('GS_PLY_LENGTH_MISMATCH');
 await expect(convertGaussianAssetToSpz(ply({clip:true}),{format:'ply'})).rejects.toThrow('GS_IMPORT_CLIPPING_sh');
 const out=await convertGaussianAssetToSpz(ply({clip:true}),{format:'ply',allowClipping:true});expect(out.report.clipping.sh).toBe(2);
});
it('converts one raw 32-byte splat without inventing SH',async()=>{
 const bytes=new Uint8Array(32),d=new DataView(bytes.buffer);
 [1,2,3,.1,.2,.3].forEach((v,i)=>d.setFloat32(i*4,v,true));bytes.set([100,150,200,220,255,128,128,128],24);
 const out=await convertGaussianAssetToSpz(bytes,{format:'splat'}),decoded=await decodeGaussianSpz(out.bytes);
 expect(out.report.shDegree).toBe(0);expect(decoded.data.position[2]).toBe(3);expect(decoded.data.color[3]).toBeCloseTo(220/255,3);
});
