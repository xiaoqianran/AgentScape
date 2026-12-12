import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';

// The official compat package ships both the embedded bytes and the exact
// standalone WASM. Only optimize browser builds, never Node/SDK consumers.
export function splitRapierWasm(){
  return {
    name:'agentscape-split-rapier-wasm',
    apply:'build',
    enforce:'pre',
    async transform(code,id){
      if(!id.replaceAll('\\','/').endsWith('/@dimforge/rapier3d-compat/dist/rapier.mjs'))return null;
      const matches=[...code.matchAll(/module_or_path:([\w$]+)\.toByteArray\("([A-Za-z0-9+/=]+)"\)\.buffer/g)];
      // A dependency upgrade may alter its wrapper. Keep the official
      // initializer intact unless we can prove byte-for-byte equivalence.
      if(matches.length!==1){this.warn('Rapier WASM wrapper changed; retaining official inline initialization');return null;}
      let wasm;
      try{wasm=await readFile(join(dirname(id),'rapier_wasm3d_bg.wasm'));}
      catch{this.warn('Rapier standalone WASM missing; retaining inline initialization');return null;}
      if(!Buffer.from(matches[0][2],'base64').equals(wasm)){this.warn('Rapier WASM bytes differ; retaining inline initialization');return null;}
      const ref=this.emitFile({type:'asset',name:'rapier_wasm3d_bg.wasm',source:wasm});
      return {code:code.replace(matches[0][0], 'module_or_path:import.meta.ROLLUP_FILE_URL_'+ref),map:null};
    }
  };
}
