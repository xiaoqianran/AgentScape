/**
 * Stage ordinary static texture uploads before the first presented frame.
 * This is intentionally opt-in: renderer caches are authoritative, and
 * streaming geometry, render targets and procedural textures own their
 * own upload lifetimes. Budgets are cooperative between whole textures.
 */
const MiB=1024*1024;
const yieldTask=()=>globalThis.scheduler?.yield?.()??new Promise(resolve=>setTimeout(resolve,0));

export function collectStaticTextures(scene,camera,{maxBytes=32*MiB,maxTextures=32}={}){
  const seen=new Set(),result=[];
  let total=0;
  scene.traverseVisible(object=>{
    if(!object.material||!camera.layers.test(object.layers))return;
    for(const material of Array.isArray(object.material)?object.material:[object.material]){
      if(!material?.visible)continue;
      for(const texture of Object.values(material)){
        if(!texture?.isTexture||seen.has(texture))continue;
        seen.add(texture);
        // No dynamic, framebuffer, compressed or data texture allocation.
        if(texture.isRenderTargetTexture||texture.isDepthTexture||texture.isFramebufferTexture||
           texture.isVideoTexture||texture.isCanvasTexture||texture.isHTMLTexture||texture.isCompressedTexture||
           texture.isDataTexture||texture.isDataArrayTexture||texture.isData3DTexture||texture.isCubeTexture)continue;
        const image=texture.source?.data;
        if(!image||image.complete===false||texture.version<=0||image.naturalWidth===0)continue;
        const width=image.naturalWidth??image.width,height=image.naturalHeight??image.height;
        if(!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)continue;
        const bytes=Math.ceil(width*height*4*(texture.generateMipmaps?4/3:1));
        if(result.length>=maxTextures||total+bytes>maxBytes)continue;
        result.push({texture,version:texture.version,bytes});
        total+=bytes;
      }
    }
  });
  return result;
}

export async function prepareTextureUploads(renderer,scene,camera,{
  maxBytes=32*MiB,maxTextures=32,batchBytes=8*MiB,budgetMs=4,
  isCurrent=()=>true,now=()=>performance.now(),yieldToMain=yieldTask
}={}){
  if(typeof renderer?.initTexture!=='function')return {status:'skipped',count:0,bytes:0,yields:0};
  const entries=collectStaticTextures(scene,camera,{maxBytes,maxTextures});
  let count=0,bytes=0,yields=0,used=0,batchStart=now();
  for(const entry of entries){
    if(!isCurrent())return {status:'stale',count,bytes,yields};
    if(entry.texture.version!==entry.version)continue;
    if(used&&(used+entry.bytes>batchBytes||now()-batchStart>=budgetMs)){
      await yieldToMain();
      yields++;
      if(!isCurrent())return {status:'stale',count,bytes,yields};
      used=0;batchStart=now();
      if(entry.texture.version!==entry.version)continue;
    }
    renderer.initTexture(entry.texture);
    count++;bytes+=entry.bytes;used+=entry.bytes;
  }
  return {status:'ready',count,bytes,yields};
}
