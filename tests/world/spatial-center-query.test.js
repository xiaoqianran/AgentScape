import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {SpatialSystem} from '../../modules/world/runtime/systems/SpatialSystem.js';

describe('shared spatial center query',()=>{
  it('indexed and linear queries agree at rounded and exact radius boundaries, including sparse worlds',()=>{
    const store=new ObjectStore(),geometry=new THREE.BoxGeometry(.2,.2,.2),material=new THREE.MeshBasicMaterial();
    for(let i=0;i<300;i++){
      const object=new THREE.Mesh(geometry,material);
      object.position.set(i*.731-90,Math.sin(i)*6,Math.cos(i)*9);
      store.add('x'+i,{object,assetId:'prop',active:true});
    }
    const object=new THREE.Mesh(geometry,material);object.position.set(1.0004,0,0);
    store.add('boundary',{object,assetId:'prop',active:true});
    const spatial=new SpatialSystem({store}),snapshot=spatial.snapshot();
    const indexed=spatial.captureCenterQuery({snapshot}),linear=spatial.captureCenterQuery({snapshot,indexed:false});
    expect(indexed.axis).not.toBeNull();
    spatial.centerIndexFactory=centers=>()=>centers.map((_,i)=>centers.length-1-i);
    const reversed=spatial.captureCenterQuery({snapshot});
    spatial.centerIndexFactory=()=>()=>null;
    const declined=spatial.captureCenterQuery({snapshot});
    for(const [origin,radius] of [[[0,0,0],1],[[0,0,0],15],[[20,0,0],8],[[-90,0,0],12],[[0,0,0],1000]]){
      for(const rounded of [true,false]){
        const order=results=>results.map(x=>x.id).sort();
        const reference=indexed.within(origin,radius,{rounded});
        expect(order(reference)).toEqual(order(linear.within(origin,radius,{rounded})));
        expect(reversed.within(origin,radius,{rounded})).toEqual(reference);
        expect(declined.within(origin,radius,{rounded})).toEqual(reference);
      }
    }
    expect(indexed.within([0,0,0],1,{rounded:true}).map(x=>x.id)).toContain('boundary');
    expect(indexed.within([0,0,0],1,{rounded:false}).map(x=>x.id)).not.toContain('boundary');
    store.delete('boundary');
    expect(spatial.captureCenterQuery().getBounds('boundary')).toBeNull();
    geometry.dispose();material.dispose();
  });
  it('preserves fresh nearby queries after direct transforms without a persistent cache',()=>{
    const store=new ObjectStore(),geometry=new THREE.BoxGeometry(1,1,1),material=new THREE.MeshBasicMaterial();
    for(const [id,x] of [['a',0],['b',2],['c',10]]){
      const object=new THREE.Mesh(geometry,material);object.position.x=x;
      store.add(id,{object,assetId:'prop'});
    }
    const spatial=new SpatialSystem({store});
    expect(spatial.findNearby('a',3).map(x=>x.id)).toEqual(['b']);
    store.get('b').object.position.x=20;
    store.get('c').object.position.x=1;
    expect(spatial.findNearby('a',3).map(x=>x.id)).toEqual(['c']);
    geometry.dispose();material.dispose();
  });
});

describe('optional snapshot candidate index',()=>{
  function sample(factory) {
    const store=new ObjectStore(),geo=new THREE.BoxGeometry(.2,.2,.2),material=new THREE.MeshBasicMaterial();
    for(const [id,x] of [['zero',0],['rounded',1.0004],['far',40]]) {
      const object=new THREE.Mesh(geo,material);
      object.position.x=x; store.add(id,{object,assetId:'demo'});
    }
    return {spatial:new SpatialSystem({store,centerIndexFactory:factory}),store,close(){geo.dispose();material.dispose();}};
  }
  it('normalizes unsorted, repeated and false positive candidates; retains exact semantic filtering',()=>{
    let latest; const {spatial,store,close}=sample(centers=>{
      latest=centers;
      return function(origin,r){
        expect(this).toBeUndefined();
        expect(Object.isFrozen(origin)).toBe(true);
        const hits=centers.flatMap(([x],i)=>Math.abs(x-origin[0])<=r?[i]:[]);
        return [2,...hits.reverse(),...hits]; // conservative x index + a deliberate false positive
      };
    });
    try {
      const query=spatial.captureCenterQuery(),linear=spatial.captureCenterQuery({indexed:false});
      expect(Object.isFrozen(latest)).toBe(true);expect(Object.isFrozen(latest[1])).toBe(true);
      for(const rounded of [true,false])for(const excludeId of ['zero',null]) {
        const opts={rounded,excludeId};
        expect(query.within([0,0,0],1,opts)).toEqual(linear.within([0,0,0],1,opts));
      }
      store.get('far').object.position.x=.5;
      expect(query.within([0,0,0],1).map(x=>x.id)).toEqual(['zero']);
      expect(spatial.captureCenterQuery().within([0,0,0],1).map(x=>x.id)).toEqual(['zero','far']);
    } finally {close();}
  });
  it('detaches bounds returned by both public query methods',()=>{
    const {spatial,close}=sample(centers=>()=>centers.map((_,i)=>i));
    try {
      const capture=spatial.captureCenterQuery(), origin=[0,0,0], options={rounded:true};
      const expected=capture.within(origin,0,options);
      const bounds=capture.getBounds('zero'), hits=capture.within(origin,0,options);
      bounds.center[0]=10;
      bounds.min[1]=99;
      hits[0].bounds.center[2]=10;
      hits[0].bounds.size[0]=42;
      expect(capture.getBounds('zero')).toEqual(expected[0].bounds);
      expect(capture.within(origin,0,options)).toEqual(expected);
    } finally {close();}
  });
  it('supports declining a snapshot or query and rejects malformed output',()=>{
    for(const [valid,factory] of [[true,()=>null],[true,()=>()=>null],[false,()=>()=>[-1]],[false,()=>()=>[99]],[false,()=>()=>[NaN]],[false,()=>()=>Array(1)],[false,()=>()=>({})],[false,()=>42]]) {
      const {spatial,close}=sample(factory);
      try {
        if(valid)
          expect(spatial.captureCenterQuery().within([0,0,0],1)).toEqual(spatial.captureCenterQuery({indexed:false}).within([0,0,0],1));
        else expect(()=>spatial.captureCenterQuery().within([0,0,0],1)).toThrow(/candidate/i);
      } finally {close();}
    }
  });
});
