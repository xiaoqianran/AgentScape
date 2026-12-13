import {init,spawn,go,npc,obs,order} from './lib.mjs'
await init()
const xs=[5,-4]
console.log((await spawn('shop',[...['a','b'].flatMap((p,i)=>[['guest','agent',xs[i],7],['staff','agent',xs[i],2.5],['bar','table',xs[i],1],['desk','table',xs[i],4],['cup','cup',xs[i],1,1.05]].map(([id,...args])=>[p+'_'+id,...args])),['runner','agent',-2,2.5],['supply','table',-2,1],['milk','cup',-2,1,1.05],['stock','table',-2,4]])).status)
for(let i=0;i<2;i++)await go('shop_'+['a','b'][i]+'_guest',xs[i],5.45)
console.log((await npc({operation:'step',steps:240})).value?.actors.map(a=>a.outcome))
for(let p of ['shop_a','shop_b'])console.log(await order(p,'desk'))
console.log((await obs()).relations.filter(r=>r.predicate==='ON'))
