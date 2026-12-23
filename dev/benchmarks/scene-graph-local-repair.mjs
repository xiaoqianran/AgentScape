import {strict as assert} from 'node:assert';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
import {cpus} from 'node:os';
const root=resolve(process.env.BENCH_ROOT||'.');
const {HeadlessWorldHost}=await import(pathToFileURL(join(root,'apps/mcp-server/HeadlessWorldHost.js')));
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const worktreeBlob=digest(readFileSync(join(root,'modules/world/runtime/graph/SceneGraph.js'),'utf8'));
const h=await HeadlessWorldHost.create({codeExecution:{mode:'disabled'}}),w=h.world,g=w.sceneGraph,id=h.layout.refs.cupId;
const rows=[],runs=Number(process.env.GROUPS_PER_CASE||11);
const size=Number(process.env.SEMANTIC_INSTANCES||256), controls=process.argv.includes('--proof');
const pages=()=>w.observation.relations([id],{limit:8});
try{
  for(const scenario of ['workshop','rack','semantic-rack']){
    if(scenario==='rack'){
      await g.batch(async()=>{for(let i=0;i<60;i++)await w.spawn(i%4?'cup':'table',{id:'rack-'+i,
        position:[(i>>2)%5*3, i%4?1.10:0, Math.floor((i>>2)/5)*3+(i%4)*.17]});});
    }
    if(scenario==='semantic-rack'){
      g.setEnvironmentSemantics('catalog-room',{schemaVersion:2,categories:['shelf'],instances:Array.from({length:size},(_,i)=>({id:'bay-'+i,label:'shelf',center:[i,1,0],bbox:{min:[i-.2,0,-.3],max:[i+.2,2,.3]}})),provenance:{source:'synthetic-inventory-fixture'}});
    }
    const paths={warm:()=>{}, edit: i=>w.applyObjectTransform(id,{position:i%2?[-3,.3,-5]:[2.5,1.11,-3]}),
      batch:i=>{for(const [j,p] of [...w.store.entries()].slice(1,4).entries())w.applyObjectTransform(p[0],{position:[j*2+(i%2)*.1,1,j*.8]});},
      full:()=>g.invalidate()};
    for(const [mode,change] of Object.entries(paths)){
      const times=[],proofs=[],ev=[];g.update();
      const un=w.events.on('sceneGraph.updated',({edges})=>ev.push(edges));
      for(let group=0;group<runs+2;group++){
        const start=performance.now();
        for(let i=0;i<6;i++){change(i);const page=pages();if(controls)proofs.push(digest([g.list(),page]));}
        const ms=(performance.now()-start)/6;if(group>=2)times.push(ms);
      }
      un();const sorted=times.slice().sort((a,b)=>a-b);
      rows.push({scenario,mode,objects:w.store.size,derived:g.rebuiltKeys.size+(g.environmentKeys?.size||0),total:g.edges.size,
        medianMs:sorted[Math.floor(sorted.length/2)],p95GroupMs:sorted[Math.ceil(sorted.length*.95)-1],
        orderAndProvenance:digest(controls?proofs:g.list()),graphEvents:digest(ev),eventCount:ev.length,page:digest(pages())});
    }
    for(const mode of ['first-edit','public-edit','active-off-on','remove-readd']){
      const samples=[],out=[],events=[];
      const un=w.events.on('sceneGraph.updated',({edges})=>events.push(edges));
      for(let i=0;i<13;i++){
        if(mode==='first-edit'){g.invalidate();g.update();}
        const start=performance.now();
        if(mode==='first-edit'){
          w.applyObjectTransform(id,{position:[1+i%2,1.1,0]});pages();
        }else if(mode==='public-edit'){
          const result=await h.scene.apply({operations:[{type:'setTransform',id,transform:{position:[1+i%2,1.1,0]}}]});
          assert.equal(result.status,'succeeded');pages();
        }else if(mode==='active-off-on'){
          await w.setObjectActive(id,false);pages();await w.setObjectActive(id,true);pages();
        }else{
          w.remove(id);pages();await w.spawn('cup',{id,position:[1,1.1,0]});pages();
        }
        const ms=performance.now()-start;if(i>2)samples.push(ms);
        out.push(digest(g.list()));
      }
      un();samples.sort((a,b)=>a-b);
      rows.push({scenario,mode,objects:w.store.size,derived:g.rebuiltKeys.size+(g.environmentKeys?.size||0),total:g.edges.size,
        medianMs:(samples[4]+samples[5])/2,p95GroupMs:samples[9],orderAndProvenance:digest(out),
        graphEvents:digest(events),eventCount:events.length,page:digest(pages())});
    }
    w.applyObjectTransform(id,{position:[1,1.1,.5]});pages();
  }
  assert.equal(w.store.size,64);
  console.log('MEASURE '+JSON.stringify({node:process.version,cpu:cpus()[0].model,worktreeBlob,size,rows}));
}finally{h.close();}
