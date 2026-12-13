import {mission,obs} from './lib.mjs'
import fs from 'node:fs'
const run=async (a,b)=>{let r=await mission('shop_b_staff','shop_b_cup','shop_b_'+a,'shop_b_'+b);return r.status==='completed'&&r.goals[1].evidence.contactVerified}
let stock=7
for(let id=64;id<=100;id++){
const refill=stock===0
if(refill)stock=10
const reset=id===64?true:await run('desk','bar'),serve=await run('bar','desk')
const on=(await obs()).relations.some(r=>r.subject==='shop_b_cup'&&r.predicate==='ON'&&r.object==='shop_b_desk')
const pass=reset&&serve&&on
if(pass)stock--
fs.appendFileSync('orders.jsonl',JSON.stringify({id,stock,refill,reset,serve,on,pass})+'\n')
if(!pass)break
}
