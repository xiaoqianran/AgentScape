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
    for(const [origin,radius] of [[[0,0,0],1],[[0,0,0],15],[[20,0,0],8],[[-90,0,0],12],[[0,0,0],1000]]){
      for(const rounded of [true,false]){
        const order=results=>results.map(x=>x.id).sort();
        expect(order(indexed.within(origin,radius,{rounded}))).toEqual(order(linear.within(origin,radius,{rounded})));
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
