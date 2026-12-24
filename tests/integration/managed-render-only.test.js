import {it,expect} from 'vitest';
import {openScene} from '../../application/scene/SceneFacade.js';
import {openScenePackage} from '../../application/scene/ScenePackage.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
const project={schema:'agentscape.scene-project',schemaVersion:1,name:'Render only',environment:{type:'builtin',id:'monument-hall'},objects:[]};
const assets=()=>createAssetModule({volatile:true,manifestStore:null,libraryStore:null,gltfLoader:createHeadlessGLTFLoader()});
const recipe={schema:'agentscape.asset-recipe',schemaVersion:1,id:'audit/physical',parts:[{id:'body',geometry:{type:'box',size:[1,1,1]}}],capabilities:{level:'physical',physics:{body:'fixed',colliders:[{shape:'box',halfExtents:[.5,.5,.5]}]}}};
it('preserves minimum-level semantics and explicitly derives visual-only copies with no physics',async()=>{
 installHeadlessAssetIO();const w=await openScene({project,assetModule:assets()});let fresh;
 try{
   await w.addModel({id:'legacy',asset:recipe,level:'visual'});
   const original=w.observe({limit:20}).objects[0];
   expect(original.physicsRegistered).toBe(true);
   await w.addModel({id:'decor',asset:recipe}, {renderOnly:true});
   await w.addModel({id:'decorref',asset:'asset://sha256/'+original.asset.slice(6)}, {renderOnly:true});
   const before=w.observe({limit:20}).objects;
   expect(before.map(row=>row.physicsRegistered)).toEqual([true,false,false]);
   expect(w.inspectPhysics({id:'decor'}).source).toBe('transform-state');
   await expect(w.addModel({id:'conflict',asset:recipe,level:'physical'},{renderOnly:true})).rejects.toMatchObject({code:'RENDER_ONLY_LEVEL_CONFLICT'});
   const bundle=(await w.save()).value;
   expect(bundle.project.objects.map(row=>row.level)).toEqual(['physical','visual','visual']);
   fresh=await openScenePackage(bundle,{assetModule:assets()});
   expect(fresh.observe({limit:20}).objects.map(row=>row.physicsRegistered)).toEqual([true,false,false]);
 }finally{fresh?.close();w.close();}
});
it('reports portable asset budget before save and recommends world archive on overflow',async()=>{
 installHeadlessAssetIO();const w=await openScene({project,assetModule:assets()});
 try {
   for(let i=0;i<33;i++)await w.addModel({id:'x'+i,asset:{...recipe,id:'audit/x'+i,capabilities:{level:'visual',actions:[]}},level:'visual'});
   expect(w.saveBudget()).toMatchObject({resourceCount:33,resourceLimit:32,canSaveByCount:false,recommendedFormat:'world'});
   await expect(w.save()).rejects.toMatchObject({code:'RESOURCE_LIMIT',details:{resourceCount:33,resourceLimit:32,suggestedStorage:'world'}});
   expect(w.observe({limit:100}).total).toBe(33);
 }finally{w.close();}
});
