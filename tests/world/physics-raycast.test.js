import { createRapierPhysicsSystem } from '../helpers/createRapierPhysicsSystem.js';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ObjectStore } from '../../modules/world/runtime/ObjectStore.js';
import { createJoltPhysicsSystem } from '../helpers/createJoltPhysicsSystem.js';

const manifest=(id)=>({id,type:'prop',source:{kind:'builtin'},actions:[],physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.25,.5,.5],translation:[0,.5,0]}]}});

describe('PhysicsSystem ray ownership filters',()=>{
  it('ignores only requested object ids and still hits the next physical target',async()=>{
    const physics=createRapierPhysicsSystem(); await physics.init();
    const store=new ObjectStore();
    for(const [id,x] of [['near',-1],['far',1]]){
      const object=new THREE.Group(); object.position.set(x,0,0); object.updateMatrixWorld(true);
      const m=manifest(id); store.add(id,{id,assetId:id,object,manifest:m,state:{}}); physics.addObject(id,m,object);
    }
    physics.step(1/60,store);
    expect(physics.raycast([-3,.5,0],[3,.5,0])).toMatchObject({id:'near',environment:false});
    expect(physics.raycast([-3,.5,0],[3,.5,0],{excludeIds:['near']})).toMatchObject({id:'far',environment:false});
    physics.dispose();
  });
});

describe.each([['Rapier',createRapierPhysicsSystem],['Jolt',createJoltPhysicsSystem]])('%s articulated ray ownership',(_name,make)=>{
  it('excludes all current parts, preserves environment and follows a recreated object',async()=>{
    const physics=make();await physics.init();
    const store=new Map(),add=(id,x,withPart=false)=>{
      const root=new THREE.Group(),m=manifest(id);
      root.position.set(x,0,0);
      if(withPart){
        const node=new THREE.Group();node.name='Panel';node.position.set(-1,.5,0);root.add(node);
        m.parts={panel:{node:'Panel',physics:{body:'dynamic',mass:1,colliders:[{shape:'box',halfExtents:[.25,.25,.25]}]},
          joint:{type:'fixed',parentAnchor:[-1,.5,0],childAnchor:[0,0,0]}}};
      }
      root.updateMatrixWorld(true);store.set(id,{object:root});physics.addObject(id,m,root);
    };
    const ray=excludeIds=>physics.raycast([-5,.5,0],[6,.5,0],{excludeIds});
    try{
      add('assembly',-1,true);add('far',1);
      physics.addEnvironment([{shape:'box',halfExtents:[.2,.5,.5],translation:[3,.5,0]}]);
      physics.step(1/60,store);
      expect(ray(['unknown'])).toMatchObject({id:'assembly',part:'panel'});
      expect(ray(['assembly'])).toMatchObject({id:'far'});
      expect(ray(['assembly','far'])).toMatchObject({id:null,environment:true});
      physics.removeObject('assembly');store.delete('assembly');
      add('assembly',2);physics.step(1/60,store);
      expect(ray(['far'])).toMatchObject({id:'assembly',part:'$root'});
      expect(ray(['assembly','far'])).toMatchObject({id:null,environment:true});
    }finally{physics.dispose();}
  });
});
