// Local owner-only evidence projection. It is neither world state nor authority.
const mounted=new WeakMap();
const maxEntries=2048,maxBytes=2_000_000,maxPayload=4096;
const fail=code=>Object.assign(Error(code),{code});
const validLimit=value=>Number.isSafeInteger(value)&&value>=1&&value<=maxEntries;
const boundaryEvents=['scene.restored','simulation.reset','simulation.restored','environment.replaced','world.disposing'];
export function worldProvenanceEpoch(world){return mounted.get(world)?.epoch??null;}
export function identifyWorldEvidenceSubject(world,id){return mounted.get(world)?.entity(id)??null;}

// Internal publisher only; never grants a capability and never blocks the simulation.
export function recordWorldEvidence(world,input){
  const journal=mounted.get(world);
  if(!journal)return null;
  try{return journal.record(input);}
  catch{journal.markGap();return null;}
}
export function attachWorldProvenance(world,{limit=512}={}){
  if(!validLimit(limit))throw fail('WORLD_PROVENANCE_LIMIT');
  if(mounted.has(world))throw fail('WORLD_PROVENANCE_ALREADY_MOUNTED');
  const epoch=crypto.randomUUID();
  let seq=0,bytes=0,dropped=0,gaps=0,closed=false,incarnation=0;
  const entries=[],identities=new WeakMap(),stops=[];
  const entity=(id,create=true)=>{
    const row=world.store.has(id)?world.store.get(id):null;
    if(!row)return null;
    if(create&&!identities.has(row))identities.set(row,++incarnation);
    return identities.has(row)?{epoch,id,incarnation:identities.get(row)}:null;
  };
  const ref=entry=>({epoch,seq:entry.seq});
  function dispose(){
    if(closed)return;closed=true;mounted.delete(world);
    for(const stop of stops)stop();
  }
  const validIdentity=value=>value?.epoch===epoch&&typeof value.id==='string'&&Number.isSafeInteger(value.incarnation)&&value.incarnation>0&&value.incarnation<=incarnation;
  function record({kind,subject,related=[],parents=[],evidence}){
    if(closed)return null;
    const target=typeof subject==='string'?entity(subject):subject;
    if(!validIdentity(target)||!Array.isArray(related)||related.length>8||related.some(id=>!validIdentity(id))||typeof kind!=='string'||!kind||kind.length>80||!Array.isArray(parents)||parents.length>8)throw fail('WORLD_PROVENANCE_INPUT');
    // Only explicit, previously issued references in this epoch are admitted.
    if(new Set(parents.map(p=>p?.seq)).size!==parents.length||parents.some(p=>p?.epoch!==epoch||
        !Number.isSafeInteger(p.seq)||p.seq<0||p.seq>=seq))throw fail('WORLD_PROVENANCE_PARENT');
    const payload=JSON.stringify(evidence);
    if(typeof payload!=='string'||payload.length>maxPayload)throw fail('WORLD_PROVENANCE_PAYLOAD');
    const entry={epoch,seq,kind,subject:{...target},related:related.map(id=>({...id})),tick:world.simulation.tick,revision:world.revision,
      parents:parents.map(p=>({epoch,seq:p.seq})),evidence:JSON.parse(payload)};
    const size=JSON.stringify(entry).length*2; // conservative UTF-16 bound, not heap measurement
    seq++;entries.push({entry,size});bytes+=size;
    while(entries.length>limit||bytes>maxBytes){bytes-=entries.shift().size;dropped++;}
    return ref(entry);
  }
  const journal={epoch,entity,record,markGap:()=>{gaps++;}};
  mounted.set(world,journal);
  for(const event of boundaryEvents)stops.push(world.events.on(event,dispose));
  return Object.freeze({
    // Query current incarnation only, or an explicit previously returned identity.
    // Following evidence links never infers a missing parent from timestamps.
    explain({subject,incarnation:requested,limit:count=128}={}){
      if(typeof subject!=='string'||!subject||!validLimit(count)||requested!==undefined&&(!Number.isSafeInteger(requested)||requested<1))
        throw fail('WORLD_PROVENANCE_QUERY');
      const target=requested===undefined?(closed?null:entity(subject,false)):{epoch,id:subject,incarnation:requested};
      const index=new Map(entries.map(({entry})=>[entry.seq,entry]));
      const matches=id=>id.id===subject&&id.incarnation===target?.incarnation;
      const seeds=target?entries.filter(({entry:e})=>matches(e.subject)||e.related.some(matches)).map(({entry})=>entry).reverse():[];
      const pending=[...seeds],visited=new Map(),missing=new Set();
      while(pending.length&&visited.size<count){
        const item=pending.shift();if(visited.has(item.seq))continue;
        visited.set(item.seq,item);
        for(const parent of item.parents){
          const prior=index.get(parent.seq);
          if(!prior)missing.add(parent.seq);else pending.push(prior);
        }
      }
      return structuredClone({epoch,scope:'recorded-evidence-only',closed,target,
        entries:[...visited.values()].sort((a,b)=>a.seq-b.seq),
        missing:[...missing].sort((a,b)=>a-b).map(seq=>({epoch,seq})),
        dropped,gaps,truncated:pending.some(e=>!visited.has(e.seq)),latestTick:entries.at(-1)?.entry.tick??null});
    },
    dispose
  });
}
