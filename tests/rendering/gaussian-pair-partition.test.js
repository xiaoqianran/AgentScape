import {it,expect} from 'vitest';
import {gaussianOverlap,gaussianPairCost,partitionGaussianPairs} from '../../dev/gaussian-pair-partition.mjs';
it('assigns lower mixture error to coincident like-colored primitives',()=>{
 const a={mean:[0,0,0],cov:[1,0,0,1,0,1],mass:1,coeff:[1,0,0],count:1};
 expect(gaussianOverlap(a,a)).toBeCloseTo(1/Math.sqrt(8),10);
 expect(gaussianPairCost(a,a)).toBeCloseTo(0,10);
 expect(gaussianPairCost(a,{...a,mean:[5,0,0],coeff:[0,0,1]})).toBeGreaterThan(0);
});
it('merges deterministically into the exact budget without dropping source rows',()=>{
 const n=67,data={position:new Float32Array(n*4),color:new Float32Array(n*4),covariance:new Float32Array(n*8)};
 for(let i=0;i<n;i++){data.position.set([i*.01,0,0,0],i*4);data.color.set([i%2,.2,.6,.8],i*4);data.covariance.set([.001,0,0,0,.001,0,.001,0],i*8);}
 const ordered=Uint32Array.from({length:n},(_,i)=>i),a=partitionGaussianPairs(data,ordered,{stride:4});
 expect(a).toHaveLength(Math.ceil(n/4));expect(a).toEqual(partitionGaussianPairs(data,ordered,{stride:4}));
 expect(a.flatMap(r=>Array.from(r)).sort((a,b)=>a-b)).toEqual([...ordered]);expect(a.every(g=>g.length<=8&&g.length>0)).toBe(true);
});
