import {mission,order,obs,act,call} from './lib.mjs'
import fs from 'node:fs'
const queue=['b','a','a','b'].map((p,i)=>({id:i+1,p}))
let stock=0
while(queue.length){
const {id,p}=queue[0]
if(stock===0){
for(let [a,b] of [['stock','supply'],['supply','stock']]){
if((await obs()).relations.some(r=>r.subject==='shop_milk'&&r.predicate==='ON'&&r.object==='shop_'+b))continue
if((await mission('shop_runner','shop_milk','shop_'+a,'shop_'+b)).status!=='completed')throw Error('refill')}
stock=2
}
const reset=await order('shop_'+p,'bar'),served=await order('shop_'+p,'desk')
const on=(await obs()).relations.some(r=>r.subject==='shop_'+p+'_cup'&&r.predicate==='ON'&&r.object==='shop_'+p+'_desk')
if(!on||![reset,served].every(a=>a[0]==='verified'&&a[1]==='verified'&&a[2]))throw Error('service')
stock--;queue.shift();fs.appendFileSync('v3.jsonl',JSON.stringify({id,p,stock,on})+'\n')
}
console.log((await call('scene_save',{format:'world-file'})).value)
