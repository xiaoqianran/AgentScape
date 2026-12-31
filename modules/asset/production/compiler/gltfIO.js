import { WebIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RESOURCE_BUDGET } from '../../model/resourceBudget.js';

const meshopt='EXT_meshopt_compression';

class AssetGLTFIO extends WebIO {
  async readJSON(document) {
    const compressed=document.json.bufferViews?.filter(view=>view.extensions?.[meshopt]) || [];
    if(compressed.length) {
      // Use the existing input-byte budget for decoded geometry, before the
      // extension allocates each count * stride buffer.
      let total=0;
      for(const view of compressed) {
        const {count,byteStride}=view.extensions[meshopt];
        const size=count*byteStride;
        if(!Number.isSafeInteger(count)||count<=0||!Number.isSafeInteger(byteStride)||byteStride<=0||
          !Number.isSafeInteger(size)||size!==view.byteLength||(total+=size)>RESOURCE_BUDGET.maxInputBytes)
          throw Object.assign(new Error('Meshopt decoded buffer exceeds the asset input budget or is invalid'),{code:'ASSET_MESHOPT_DECODE_LIMIT'});
      }
      if(!MeshoptDecoder.supported)throw new Error('ASSET_MESHOPT_DECODER_UNAVAILABLE');
      await MeshoptDecoder.ready;
      this.registerDependencies({'meshopt.decoder':MeshoptDecoder});
    }
    return super.readJSON(document);
  }

  async writeJSON(document,options) {
    // Normal authoring/compilation doesn't pay for loading the encoder.
    if(document.getRoot().listExtensionsUsed().some(extension=>extension.extensionName===meshopt)) {
      const {MeshoptEncoder}=await import('meshoptimizer/encoder');
      if(!MeshoptEncoder.supported)throw new Error('ASSET_MESHOPT_ENCODER_UNAVAILABLE');
      await MeshoptEncoder.ready;
      this.registerDependencies({'meshopt.encoder':MeshoptEncoder});
    }
    return super.writeJSON(document,options);
  }
}

export function createAssetGLTFIO() {
  return new AssetGLTFIO().registerExtensions(ALL_EXTENSIONS);
}
