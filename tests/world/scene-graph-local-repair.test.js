import * as THREE from 'three';
import {describe,it,expect,vi} from 'vitest';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {SpatialSystem} from '../../modules/world/runtime/systems/SpatialSystem.js';
import {SceneGraph} from '../../modules/world/runtime/graph/SceneGraph.js';

function make(){
  const store=new ObjectStore(),spatial=new SpatialSystem({store});
  const events={emit:vi.fn()},graph=new SceneGraph({store,spatial,events});
  const add=(id,x,scale=1)=>{const object=new THREE.Mesh(new THREE.BoxGeometry(scale,scale,scale));
    object.position.set(x,1,0);store.add(id,{id,object,active:true,manifest:{actions:[]}});};
  add('bin',0,2);add('vial',0,.3);add('marker',5,.25);
  graph.setEnvironmentSemantics('harbor',{schemaVersion:2,categories:['pier'],instances:[{id:'p',label:'pier',center:[1,0,0],bbox:{min:[0,-1,-1],max:[2,1,1]}}],provenance:{source:'survey'}});
  const move=(id,x)=>{store.get(id).object.position.x=x;graph.invalidate(id);};
  const oracle=()=>{
    const other=new SceneGraph({store,spatial});other.environmentFacts=graph.environmentFacts;other.update();
    expect(graph.edges).toEqual(other.edges);
  };
  return {store,spatial,graph,events,add,move,oracle};
}

describe('local graph repair',()=>{
  it('retains ordered geometric, reciprocal and semantic evidence through repeated and batched edits',async()=>{
    const {graph,events,move,oracle}=make();
    const initial=graph.list(),metadata=initial.filter(e=>e.predicate==='HAS_INSTANCE');
    expect(metadata[0].meta.provenance).toEqual({source:'survey'});
    for(const x of [0,1,5,-5,5,0]){
      move('vial',x);graph.update();oracle();
      expect(graph.list().filter(e=>e.predicate==='HAS_INSTANCE')).toEqual(metadata);
    }
    events.emit.mockClear();move('vial',0);graph.update();expect(events.emit).not.toHaveBeenCalled();
    await graph.batch(async()=>{
      move('vial',6);move('marker',6);graph.update();oracle();
      const near=graph.list({subject:'vial',predicate:'NEAR'});
      expect(near.map(e=>e.object)).toContain('marker');
    });
  });

  it('keeps ID collisions with managed objects editable and restores catalog facts only on full rebuild',()=>{
    const {graph,add,move}=make();
    add('semantic-instance:p',3,.15);graph.changed();
    expect(graph.list({object:'semantic-instance:p',predicate:'HAS_INSTANCE'})).toHaveLength(1);
    move('semantic-instance:p',4);graph.update();
    expect(graph.list({object:'semantic-instance:p',predicate:'HAS_INSTANCE'})).toEqual([]);
    graph.changed();
    expect(graph.list({object:'semantic-instance:p',predicate:'HAS_INSTANCE'})).toHaveLength(1);
    graph.set('environment:harbor','HAS_CATEGORY','semantic-category:pier',{source:'user'});
    move('marker',6);graph.update();
    expect(graph.list({predicate:'HAS_CATEGORY'})[0].meta).toEqual({source:'user'});
    graph.delete('environment:harbor','HAS_CATEGORY','semantic-category:pier');
    expect(graph.list({predicate:'HAS_CATEGORY'})).toEqual([]);
    graph.changed();expect(graph.list({predicate:'HAS_CATEGORY'})[0].meta.provenance).toEqual({source:'survey'});
    graph.setEnvironmentSemantics('other',['dock']);
    expect(graph.list({subject:'environment:harbor'})).toEqual([]);
  });

  it('falls back once for an active ID not indexed in this generation, exactly as explicit full invalidation',()=>{
    const keyed=make(),fresh=make();
    for(const env of [keyed,fresh]){
      env.events.emit.mockClear();env.add('new-sample',0,.1);
    }
    const snapshot=vi.spyOn(keyed.spatial,'snapshot');
    keyed.graph.invalidate('new-sample');fresh.graph.invalidate();
    keyed.graph.update();fresh.graph.update();
    expect(snapshot).toHaveBeenCalledTimes(1);
    expect(keyed.graph.list()).toEqual(fresh.graph.list());
    expect(keyed.events.emit.mock.calls).toEqual(fresh.events.emit.mock.calls);
    expect(keyed.graph.dirty).toBe(false);
    keyed.graph.update();expect(snapshot).toHaveBeenCalledTimes(1);
    keyed.move('new-sample',5);keyed.graph.update();expect(snapshot).toHaveBeenCalledTimes(1);
    expect(keyed.graph.list({subject:'new-sample',object:'marker',predicate:'NEAR'})).toHaveLength(1);
  });

  it('tracks external edge replacement and deletion, and drops lifetime state across identity reuse and reset',()=>{
    const {graph,store,add,move,oracle}=make();
    move('vial',.01);graph.update();
    graph.set('vial','USER_FACT','external',{version:1});
    graph.set('vial','USER_FACT','external',{version:2});
    graph.set('external','USER_FACT','marker',{version:3});
    graph.delete('external','USER_FACT','marker');
    move('vial',.04);graph.update();oracle();
    expect(graph.list({predicate:'USER_FACT'})).toEqual([]);
    store.delete('vial');graph.removeObject('vial');graph.changed();oracle();
    add('vial',9,.25);graph.invalidate('vial');graph.update();oracle();
    store.get('bin').active=false;graph.invalidate('bin');graph.update();oracle();
    store.get('bin').active=true;graph.changed();oracle();
    graph.reset();graph.changed();oracle();
    expect(graph.list({predicate:'HAS_INSTANCE'})).toEqual([]);
  });
});
