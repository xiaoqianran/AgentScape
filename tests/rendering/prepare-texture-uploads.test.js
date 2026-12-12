import * as THREE from 'three';
import {describe,it,expect,vi} from 'vitest';
import {collectStaticTextures,prepareTextureUploads} from '../../modules/rendering/prepareTextureUploads.js';

function texture(width=1024,height=1024){
 const value=new THREE.Texture({width,height,complete:true});value.needsUpdate=true;return value;
}
function mesh(map){return new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial({map}));}
describe('bounded startup texture preparation',()=>{
 it('deduplicates shared textures, skips hidden/dynamic resources and respects a byte ceiling',()=>{
   const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),shared=texture(),other=texture(),hidden=mesh(other),large=texture(8192,8192);
   hidden.visible=false;
   const dynamic=texture();dynamic.isVideoTexture=true;
   scene.add(mesh(shared),mesh(shared),hidden,mesh(large),mesh(dynamic));
   expect(collectStaticTextures(scene,camera,{maxBytes:8*1024*1024}).map(entry=>entry.texture)).toEqual([shared]);
 });
 it('yields between batches and checks lifecycle before starting the next upload',async()=>{
   const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),a=texture(),b=texture();
   scene.add(mesh(a),mesh(b));
   let active=true;
   const renderer={initTexture:vi.fn()},yieldToMain=vi.fn(async()=>{active=false;});
   const result=await prepareTextureUploads(renderer,scene,camera,{batchBytes:4*1024*1024,yieldToMain,isCurrent:()=>active});
   expect(renderer.initTexture).toHaveBeenCalledExactlyOnceWith(a);
   expect(yieldToMain).toHaveBeenCalledOnce();
   expect(result).toMatchObject({status:'stale',count:1,yields:1});
 });
 it('does not upload an asset whose texture version changed while yielding',async()=>{
   const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(),a=texture(),b=texture();
   scene.add(mesh(a),mesh(b));
   const renderer={initTexture:vi.fn()};
   const result=await prepareTextureUploads(renderer,scene,camera,{batchBytes:4*1024*1024,yieldToMain:async()=>{b.needsUpdate=true;}});
   expect(renderer.initTexture).toHaveBeenCalledExactlyOnceWith(a);
   expect(result).toMatchObject({status:'ready',count:1,yields:1});
 });
});
