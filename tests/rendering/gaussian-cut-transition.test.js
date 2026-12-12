import {it,expect} from 'vitest';
import {planGaussianCutTransition,applyGaussianTransitionAlpha} from '../../modules/rendering/GaussianCutTransition.js';
const node=(id,count)=>({id,page:{splatCount:count}});
it('keeps shared pages once, respects union budget and preserves exact endpoints',()=>{
 const a=node('a',1),b=node('b',1),c=node('c',1),old=new Map([['a',a],['b',b]]),next=new Map([['b',b],['c',c]]);
 expect(planGaussianCutTransition(old,next,2)).toBeNull();
 const plan=planGaussianCutTransition(old,next,3);expect(plan.count).toBe(3);
 const color=new Float32Array(12),data={color},source={a:{color:Float32Array.of(0,0,0,.8)},b:{color:Float32Array.of(0,0,0,.5)},c:{color:Float32Array.of(0,0,0,.8)}};
 const get=id=>source[id],alphas=()=>[color[3],color[7],color[11]];
 applyGaussianTransitionAlpha(data,plan.segments,get,0);expect(alphas()).toEqual([source.a.color[3],.5,0]);
 applyGaussianTransitionAlpha(data,plan.segments,get,.5);expect(1-(1-color[3])*(1-color[11])).toBeCloseTo(.8,6);expect(color[7]).toBe(.5);
 applyGaussianTransitionAlpha(data,plan.segments,get,1);expect(alphas()).toEqual([0,.5,source.c.color[3]]);
});
