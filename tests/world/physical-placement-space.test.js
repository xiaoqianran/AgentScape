import * as THREE from 'three';
import {describe,expect,it,vi} from 'vitest';
import {ObjectStore} from '../../modules/world/runtime/ObjectStore.js';
import {SpatialSystem} from '../../modules/world/runtime/systems/SpatialSystem.js';
import {createRapierPhysicsSystem} from '../helpers/createRapierPhysicsSystem.js';
import {createJoltPhysicsSystem} from '../helpers/createJoltPhysicsSystem.js';

const box=(halfExtents,translation=[0,0,0])=>({shape:'box',halfExtents,translation});
const side=sign=>box([.1,1,2],[sign*2,1,0]), end=sign=>box([2,1,.1],[0,1,sign*2]);
describe.each([['Rapier',createRapierPhysicsSystem],['Jolt',createJoltPhysicsSystem]])('%s placement space',(_,factory)=>{
  async function use(fn){
    const store=new ObjectStore(),physics=factory(),spatial=new SpatialSystem({store,physics});
    await physics.init();
    const add=(id,position,shapes,{visual=shapes,physical=true,surfaces=[],...spec}={})=>{
      const object=new THREE.Group();
      for(const shape of visual){
        const mesh=new THREE.Mesh(new THREE.BoxGeometry(...shape.halfExtents.map(n=>n*2)));
        mesh.position.fromArray(shape.translation);object.add(mesh);
      }
      object.position.fromArray(position);object.updateMatrixWorld(true);
      const manifest={id,actions:[],surfaces,physics:{body:'fixed',colliders:shapes,...spec}};
      store.add(id,{id,object,manifest});
      if(physical)physics.addObject(id,manifest,object);
    };
    const top=(id,x,z,width=.8)=>add(id,[x,.2,z],[box([width/2,.2,width/2])],
      {surfaces:[{id:'top',localPosition:[0,.2,0],size:[width,width]}]});
    const free=(id,opts={})=>spatial.findFreeSpace('load',id,{surfaceId:'top',grid:1,...opts});
    try{
      add('load',[0,.7,5],[box([.1,.1,.1])],{body:'dynamic',mass:1});
      await fn({physics,store,spatial,add,top,free});
    }finally{physics.dispose();}
  }
  it.each([
    ['double room',[side(-1),side(1),end(-1),end(1),box([.06,1,1.2],[0,1,0])],[-1,0],[1,0],[0,0]],
    ['L-shaped corner',[side(-1),end(1)],[.6,-.2],[-.9,0],[-2,0]]
  ])('accepts open space in a managed %s, but not the wall itself',async(_,shapes,a,b,wall)=>{
    await use(({spatial,add,top,free,physics})=>{
      add('shell',[0,0,0],shapes);
      for(const [id,[x,z]] of [['a',a],['b',b],['wall',wall]]){
        top(id,x,z);
        const p=[x,.53,z];
        // The original whole-shell bounds cannot distinguish these three cases.
        const snapshot=spatial.snapshot();
        snapshot.set('load',spatial.translate(snapshot.get('load'),spatial.interactionPosition('load'),new THREE.Vector3(...p)));
        expect(spatial.overlappingIds('load',{ignore:[id],snapshot})).toContain('shell');
        expect(physics.checkBodyPose('load',p).clear).toBe(id!=='wall');
        if(id==='wall')expect(free(id)).toBeNull();
        else expect(free(id)?.y).toBeCloseTo(.53,4);
      }
    });
  });
  it('checks environment obstacles outside the managed snapshot, honoring explicit actor exclusions',async()=>{
    await use(({add,top,free,physics})=>{
      top('surface',0,0);
      add('trigger',[0,.55,0],[box([.1,.1,.1])],{sensor:true});
      add('filtered',[0,.55,0],[box([.1,.1,.1])],{collision:{groups:['ghost'],collidesWith:[]}});
      expect(free('surface')).not.toBeNull();
      add('actor',[0,.55,0],[box([.3,.1,.3])]);
      expect(free('surface')).toBeNull();expect(free('surface',{ignore:['actor']})).not.toBeNull();
      physics.addEnvironment([box([.2,.1,.2],[0,.55,0])]);
      expect(free('surface',{ignore:['actor']})).toBeNull();
    });
  });
  it('uses the held collider footprint rather than smaller decorative geometry',async()=>{
    await use(({store,physics,top,free})=>{
      top('narrow',0,0,.21);
      store.get('load').object.children[0].scale.setScalar(.1);
      expect(free('narrow')).toBeNull();
      top('wide',1,0);
      expect(free('wide')?.y).toBeCloseTo(.53,4);
      expect(physics.getPosition('load')[2]).toBe(5);
    });
  });
  it('uses a fresh solver footprint immediately after moving an attached body, before the next step',async()=>{
    await use(({physics,top,free})=>{
      top('surface',0,0);
      expect(physics.setHeld('load',true)).toBe(true);
      expect(physics.setHeldPose('load',[0,.25,5])).toBe(true);
      const point=free('surface');
      expect(point?.toArray()).toEqual([0,expect.closeTo(.53,4),0]);
      expect(physics.getPosition('load')).toEqual([0,.25,5]);
    });
  });
  it('cannot verify unregistered supports, unresolved obstacles, empty colliders or a provider without scene query',async()=>{
    await use(({add,top,store,physics,free})=>{
      top('surface',0,0);
      add('unbound',[0,.54,0],[box([.1,.1,.1])],{physical:false});
      expect(free('surface')).toBeNull();
      store.delete('unbound');
      const has=physics.backend.hasCapability.bind(physics.backend);
      const spy=vi.spyOn(physics.backend,'hasCapability').mockImplementation(k=>k!=='scene-query'&&has(k));
      expect(free('surface')).toBeNull();spy.mockRestore();
      add('empty',[3,0,0],[],{visual:[box([.1,.1,.1])]});
      expect(physics.checkBodyPose('empty',[0,.54,0]).clear).toBe(false);
      add('falseTop',[2,.2,0],[box([.4,.2,.4])],{physical:false,surfaces:[{id:'top',localPosition:[0,.2,0],size:[.8,.8]}]});
      expect(free('falseTop')).toBeNull();
      const current=store.get('surface');
      store.delete('surface');store.add('surface',{...current,object:current.object.clone()});
      expect(free('surface')).toBeNull();
    });
  });
});
