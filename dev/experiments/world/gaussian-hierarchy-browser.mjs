import * as THREE from 'three/webgpu';
import {createRenderer,disposeOwnedRenderer} from '../../../modules/rendering/createRenderer.js';
import {loadGaussianSplatVisual} from '../../../modules/rendering/loadGaussianSplatVisual.js';
import {decodeGaussianSpz} from '../../../modules/rendering/GaussianSpzData.js';
import {parseGaussianHierarchy,selectGaussianHierarchyCut} from '../../../modules/rendering/GaussianHierarchyCut.js';
import {packGaussianPages} from '../../../modules/rendering/GaussianPageCut.js';
import {GSMesh} from 'three-gsmesh';
import {releaseGaussianMesh} from '../../../modules/rendering/GaussianMeshStorage.js';
import {disposeObject3D} from '../../../modules/rendering/disposeObject3D.js';
const check=(v,m)=>{if(!v)throw Error(m);};
export async function runHierarchyCheck({url,manifest}){
 const {renderer,info}=await createRenderer({mode:'webgpu',antialias:false});
 renderer.setSize(640,360);document.body.appendChild(renderer.domElement);
 const device=renderer.backend.device,errors=[];
 device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(55,16/9,.1,400);
 scene.background=new THREE.Color(0x101010);
 const m=parseGaussianHierarchy(manifest,url),capacity=m.sourceCount,pixelError=40;
 const pose=z=>{camera.position.set(16,4,z);camera.lookAt(16,4,2);camera.updateMatrixWorld(true);};
 const draw=async()=>{renderer.render(scene,camera);await device.queue.onSubmittedWorkDone();};
 const capture=async()=>{await draw();await draw();const blob=await new Promise(r=>renderer.domElement.toBlob(r)),b=await createImageBitmap(blob),c=new OffscreenCanvas(b.width,b.height),ctx=c.getContext('2d');ctx.drawImage(b,0,0);b.close();return ctx.getImageData(0,0,c.width,c.height).data;};
 let loaded;
 try{
   pose(-200);
   loaded=await loadGaussianSplatVisual({source:{format:'gaussian-pages',url,maxResidentSplats:capacity,pixelError,updateDistance:1,
      maxDecodedBytes:2*1024*1024,maxEncodedBytes:1024*1024,focus:camera.position.toArray()},renderer});
   scene.add(loaded.object);const mesh=loaded.object.children[0],initial=loaded.status();
   check(initial.activeLevels[0]===m.roots.length&&initial.pipeline.downloaded===m.roots.length,'ROOT_COVERAGE');
   const samples=[];let retryVerified=false,lastCount=initial.activeSplats;
   for(const z of [-200,-85,-5,-200,-5]){
     pose(z);
     const expectedCut=selectGaussianHierarchyCut(m.roots,camera.position.toArray(),{projectionScale:360/(2*Math.tan(camera.fov*Math.PI/360)),pixelError,capacity});
     const expectedIds=[...expectedCut.target.keys()].sort();
     let status;
     for(let i=0;i<300;i++){
       status=loaded.update(camera);await draw();
       if(status.status==='page-failed'){
         check(!retryVerified&&status.activeSplats===lastCount,'FAILED_TRANSITION_LOST_COVERAGE '+JSON.stringify(status));
         retryVerified=true;loaded.retryFailed();
       }
       if(status.status==='ready'&&status.focus[2]===z&&status.stream.pending===0)break;
       check(status.activeSplats===lastCount||status.activeSplats===expectedCut.count,'PARTIAL_CUT_PUBLISHED');
       await new Promise(r=>setTimeout(r,5));
     }
     status=loaded.status();check(status.status==='ready'&&status.activeSplats===expectedCut.count&&status.focus[2]===z,'CUT_NOT_READY '+JSON.stringify(status));
     check(mesh===loaded.object.children[0],'MESH_RECREATED');
     lastCount=status.activeSplats;
     const actual=await capture(),memory=renderer.info.memory.storageAttributesSize;
     loaded.object.visible=false;
     async function reference(ids){
       const selected=await Promise.all(ids.map(async id=>(await decodeGaussianSpz(new Uint8Array(await(await fetch(m.pages.get(id).url+'?reference=1')).arrayBuffer()))).data));
       const data={position:new Float32Array(capacity*4),color:new Float32Array(capacity*4),covariance:new Float32Array(capacity*8),extra:{}};
       packGaussianPages(selected,data);
       const ref=new GSMesh(data,{sortIntervalFrames:1});ref.traverse(n=>{if(n.isMesh)n.frustumCulled=false;});scene.add(ref);
       try{return await capture();}finally{ref.removeFromParent();releaseGaussianMesh(ref,data,renderer);disposeObject3D(ref);}
     }
     const expected=await reference(expectedIds);let max=0,changed=0,visible=0;
     for(let i=0;i<actual.length;i++){const d=Math.abs(actual[i]-expected[i]);max=Math.max(max,d);if(d)changed++;}
     for(let i=0;i<actual.length;i+=4)if(Math.max(actual[i],actual[i+1],actual[i+2])>60)visible++;
     const full=status.activeSplats===capacity?expected:await reference([...m.nodes.values()].filter(n=>!n.children.length).map(n=>n.id).sort());
     let sum=0,squared=0,channels=0;
     for(let i=0;i<actual.length;i+=4){
       if(Math.max(...actual.subarray(i,i+3),...full.subarray(i,i+3))<=60)continue;
       for(let a=0;a<3;a++){const d=Math.abs(actual[i+a]-full[i+a]);sum+=d;squared+=d*d;channels++;}
     }
     const optical={foregroundPixels:channels/3,mae:channels?sum/channels:0,psnr:channels&&squared?10*Math.log10(255*255*channels/squared):null};
     loaded.object.visible=true;
     check(max===0,'HIERARCHY_PIXEL_MISMATCH '+JSON.stringify({z,max,changed}));
     check(renderer.info.memory.storageAttributesSize===memory,'REFERENCE_STORAGE_LEAK');
     samples.push({z,count:status.activeSplats,levels:status.activeLevels,downloaded:status.pipeline.downloaded,decodedBytes:status.decodedBytes,visible,max,changed,optical,error:status.requestedMaxProjectedError});
   }
   check(samples.some(s=>s.levels[1]>0)&&samples.some(s=>s.levels[2]>0)&&retryVerified,'LEVEL_OR_RETRY_NOT_EXERCISED '+JSON.stringify({samples,retryVerified}));
   loaded.object.removeFromParent();loaded.dispose();await device.queue.onSubmittedWorkDone();
   const closed=loaded.status();check(closed.stream.reservedBytes===0&&closed.pipeline.encodedBytes===0&&renderer.info.memory.storageAttributesSize===0,'CLOSE_LEAK');
   check(!errors.length,'GPU_ERRORS '+errors);
   return {info,initial:{count:initial.activeSplats,levels:initial.activeLevels,downloaded:initial.pipeline.downloaded},samples,retryVerified,closed:{decoded:closed.decodedBytes,encoded:closed.pipeline.encodedBytes,storage:renderer.info.memory.storageAttributesSize},errors};
 }finally{loaded?.dispose();renderer.domElement.remove();await disposeOwnedRenderer(renderer);}
}
