import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';

const virtual='virtual:agentscape-wasm-delivery';
const internal='\0'+virtual;
const url=ref=>'import.meta.ROLLUP_FILE_URL_'+ref;

// Only production browser builds use the compressed delivery. Node and SDK
// consumers retain the official compatibility package and initialization.
export function splitRapierWasm(){
  const emitCompressed=(context,name,wasm)=>{
    const gzip=gzipSync(wasm,{level:9});
    if(!gunzipSync(gzip).equals(wasm))throw new Error('WASM_COMPRESSION_INTEGRITY');
    return context.emitFile({type:'asset',name:name+'-gzip.bin',source:gzip});
  };
  const helperImport='import {loadWasmModule as __agentScapeLoadWasm} from "'+virtual+'";\n';
  return {
    name:'agentscape-split-rapier-wasm',
    apply:'build',
    enforce:'pre',
    resolveId(id){if(id===virtual)return internal;},
    async load(id){
      if(id===internal)return readFile(new URL('../foundation/wasmDelivery.js',import.meta.url),'utf8');
    },
    async transform(code,id){
      const path=id.replaceAll('\\','/');
      if(path.endsWith('/@dimforge/rapier3d-compat/dist/rapier.mjs')){
        const matches=[...code.matchAll(/module_or_path:([\w$]+)\.toByteArray\("([A-Za-z0-9+/=]+)"\)\.buffer/g)];
        if(matches.length!==1){this.warn('Rapier WASM wrapper changed; retaining official inline initialization');return null;}
        let wasm;
        try{wasm=await readFile(join(dirname(id),'rapier_wasm3d_bg.wasm'));}
        catch{this.warn('Rapier standalone WASM missing; retaining inline initialization');return null;}
        if(!Buffer.from(matches[0][2],'base64').equals(wasm)){this.warn('Rapier WASM bytes differ; retaining inline initialization');return null;}
        const raw=this.emitFile({type:'asset',name:'rapier_wasm3d_bg.wasm',source:wasm});
        const gzip=emitCompressed(this,'rapier_wasm3d_bg',wasm);
        return {code:helperImport+code.replace(matches[0][0],()=> 'module_or_path:__agentScapeLoadWasm('+url(gzip)+','+url(raw)+')'),map:null};
      }
      if(path.endsWith('/@recast-navigation/wasm/dist/recast-navigation.wasm.js')){
        const marker='async function instantiateAsync(binary,binaryFile,imports){';
        if(code.split(marker).length!==2){this.warn('Recast WASM wrapper changed; retaining official external binary');return null;}
        const wasm=await readFile(join(dirname(id),'recast-navigation.wasm.wasm'));
        const gzip=emitCompressed(this,'recast-navigation',wasm);
        const compressed='if(!binary){const module=await __agentScapeLoadWasm('+url(gzip)+',binaryFile);return {module,instance:await WebAssembly.instantiate(module,imports)};}';
        return {code:helperImport+code.replace(marker,()=>marker+compressed),map:null};
      }
      return null;
    }
  };
}
