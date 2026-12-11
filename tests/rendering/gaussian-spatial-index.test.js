import {describe,it,expect} from 'vitest';
import {GaussianSpatialIndex,createGaussianResidentData,packGaussianRows} from '../../modules/rendering/GaussianSpatialIndex.js';
import {selectGaussianSpatialLod} from '../../modules/rendering/GaussianSpatialLod.js';

const fixture=()=>{
  const count=96,position=new Float32Array(count*4),color=new Float32Array(count*4),
    covariance=new Float32Array(count*8),sh1=new Uint32Array(count*2);
  for(let i=0;i<count;i++){position[i*4]=i<48?i%8*.1:20+i%8*.1;position[i*4+1]=i%6*.1;
    color[i*4]=i;color[i*4+3]=1;covariance[i*8]=i+1;sh1[i*2]=i+2;}
  return {position,color,covariance,extra:{sh1}};
};
describe('Gaussian spatial resident selection',()=>{
  it('matches static selection with globally ordered rows, reuses unchanged cell cuts and rejects overflow',()=>{
    const data=fixture(),index=new GaussianSpatialIndex(data,{cellSize:2});
    const options={nearDistance:3,farStride:4,capacity:64};
    const first=index.select([0,0,0],options),second=index.select([20,0,0],{...options,previous:first.near});
    expect(first.status).toBe('selected');expect(second.status).toBe('selected');
    expect(first.count).toBe(60);expect(second.count).toBe(60);
    expect(first.nearSplats).toBe(48);expect(second.nearSplats).toBe(48);
    expect(index.select([0.2,0,0],{...options,previous:first.near}).status).toBe('unchanged');
    expect(index.select([20,0,0],{...options,capacity:59}).status).toBe('budget-limited');
    for(const [focus,cut] of [[[0,0,0],first],[[20,0,0],second]]){
      const resident=createGaussianResidentData(data,64);
      packGaussianRows(data,resident,cut.indices);
      const reference=selectGaussianSpatialLod(data,{focus,cellSize:2,nearDistance:3,farStride:4});
      expect(resident.position.slice(0,60*4)).toEqual(reference.data.position);
      expect(resident.covariance.slice(0,60*8)).toEqual(reference.data.covariance);
      expect(resident.extra.sh1.slice(0,60*2)).toEqual(reference.data.extra.sh1);
      expect([60,61,62,63].map(i=>resident.color[i*4+3])).toEqual([0,0,0,0]);
    }
  });
});
