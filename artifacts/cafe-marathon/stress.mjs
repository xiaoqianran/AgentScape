import {order,obs} from './lib.mjs'
import fs from 'node:fs'
let stock=10
for(let id=1;id<=100;id++){
const refill=stock===0
if(refill)stock=10
const reset=await order('shop_b','bar'),serve=await order('shop_b','desk')
const on=(await obs()).relations.some(r=>r.subject==='shop_b_cup'&&r.predicate==='ON'&&r.object==='shop_b_desk')
const pass=on&&[reset,serve].every(a=>a[0]==='verified'&&a[1]==='verified'&&a[2])
if(pass)stock--
fs.appendFileSync('orders.jsonl',JSON.stringify({id,stock,refill,reset,serve,on,pass})+'\n')
if(!pass)break
}
