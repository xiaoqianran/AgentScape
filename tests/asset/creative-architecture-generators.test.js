import {describe,it,expect} from 'vitest';
import * as THREE from 'three';
import {createCreativeWall,createCreativeColumn,createCreativeStaircase,buildCreativeWallGLB,buildCreativeColumnGLB,buildCreativeStaircaseGLB} from '../../application/creative/architectureGenerators.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {disposeObject3D} from '../../modules/rendering/disposeObject3D.js';
import {createAssetGLTFIO} from '../../modules/asset/production/compiler/gltfIO.js';
const box=obj=>new THREE.Box3().setFromObject(obj);
const ray=(g,x,y)=>new THREE.Raycaster(new THREE.Vector3(x,y,2),new THREE.Vector3(0,0,-1)).intersectObject(g,true);
const wall={length:8,height:3.4,thickness:.4,openings:[{x:-2.5,width:1,height:2.2,shape:'arch'},{x:0,y:1,width:1.2,height:1.2},{x:2.5,y:1,width:1,height:1,shape:'circle'}]};
describe('reusable architecture generators',()=>{
  it('creates real arched doors and rectangular/circular window voids with reveals',()=>{
    const g=createCreativeWall(wall);
    try{
      g.updateMatrixWorld(true);
      expect(box(g).getSize(new THREE.Vector3()).toArray()).toEqual([8,expect.closeTo(3.4),expect.closeTo(.4)]);
      for(const [x,y] of [[-2.5,1.7],[0,1.6],[2.5,1.5]])expect(ray(g,x,y)).toHaveLength(0);
      for(const [x,y] of [[-3.8,1.5],[-2.5,2.6],[0,.5],[2.99,1.05]])expect(ray(g,x,y).length).toBeGreaterThan(0);
    }finally{disposeObject3D(g);}
    expect(()=>createCreativeWall({...wall,openings:[{x:0,width:2,height:2},{x:0,y:1,width:2,height:1}]})).toThrow(/OVERLAP/);
    expect(()=>createCreativeWall({...wall,openings:[{x:4,width:2,height:2}]})).toThrow(/OUTSIDE/);
  });
  it('builds independently named column parts with tapered or fluted geometry',()=>{
    for(const style of ['tuscan','doric','fluted','square-pilaster']){
      const g=createCreativeColumn({style,height:5,radius:.3,flutes:24});
      try{
        expect(box(g).min.y).toBeCloseTo(0);
        expect(box(g).max.y).toBeCloseTo(5);
        expect(g.children.map(m=>m.name)).toEqual(expect.arrayContaining(['Plinth','Abacus','BaseMoulding','CapitalMoulding']));
        expect(g.children.length).toBe(5);
        if(style==='fluted')expect(g.getObjectByName('FlutedShaft').geometry.attributes.position.count).toBeGreaterThan(100);
      }finally{disposeObject3D(g);}
    }
    expect(()=>createCreativeColumn({height:2,baseHeight:1,capitalHeight:1})).toThrow();
  });
  it('builds exact uniform stair rise and clear tread spacing',()=>{
    for(const style of ['solid','open-treads']){
      const g=createCreativeStaircase({rise:2.4,width:1.1,treadDepth:.3,maxRiserHeight:.2,style});
      try{
        g.updateMatrixWorld(true);
        expect(g.userData.steps).toBe(12);
        expect(box(g).getSize(new THREE.Vector3()).x).toBeCloseTo(1.1);
        expect(box(g).max.y).toBeCloseTo(2.4);
        expect(box(g).max.z).toBeCloseTo(3.6);
        const cast=z=>new THREE.Raycaster(new THREE.Vector3(0,5,z),new THREE.Vector3(0,-1,0)).intersectObject(g,true)[0].point.y;
        expect(cast(.15)).toBeCloseTo(.2);
        expect(cast(3.45)).toBeCloseTo(2.4);
      }finally{disposeObject3D(g);}
    }
  });
  it('exports reusable GLBs and passes real asset admission',async()=>{
    const restore=installHeadlessAssetIO();
    try{
      const assets=createAssetModule({gltfLoader:createHeadlessGLTFLoader()});
      for(const [generate,p] of [[buildCreativeWallGLB,wall],[buildCreativeColumnGLB,{style:'fluted'}],[buildCreativeStaircaseGLB,{rise:1.5}]]){
        const bytes=await generate(p);
        const doc=await createAssetGLTFIO().readBinary(bytes);
        expect(doc.getRoot().listMeshes().length).toBeGreaterThan(0);
        expect(doc.getRoot().listMaterials().length).toBeGreaterThan(0);
        const admitted=await assets.importGLB({bytes});
        expect(admitted.asset).toBeDefined();
      }
      const a=await assets.importGLB({bytes:await buildCreativeWallGLB({length:4})});
      const b=await assets.importGLB({bytes:await buildCreativeWallGLB({length:5})});
      expect(a.asset).not.toEqual(b.asset);
    }finally{if(typeof restore==='function')restore();}
  },15000);
});
