import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {describe,it,expect} from 'vitest';
import {creativeAssetEntries} from '../../modules/asset/creative/assetEntries.js';
import {createAssetModule} from '../../modules/asset/AssetModule.js';
import {assertEmbeddedGLB} from '../../modules/asset/model/AssetInputContracts.js';
import {createAssetGLTFIO} from '../../modules/asset/production/compiler/gltfIO.js';
import {createHeadlessGLTFLoader} from '../../apps/mcp-server/HeadlessGLTFLoader.js';
import {installHeadlessAssetIO} from '../../apps/mcp-server/HeadlessAssetIO.js';
import {loadCreativeAsset} from '../../application/creative/CreativeAssets.js';

const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const evidence=JSON.parse(await readFile(new URL('../../modules/asset/creative/asset-source-evidence.json',import.meta.url),'utf8'));
const readAsset=entry=>readFile(new URL('../../public'+entry.resource.url,import.meta.url));

describe('curated CC0 creative assets',()=>{
  for(const entry of creativeAssetEntries){
    it('ships verified embedded PBR data for '+entry.id,async()=>{
      expect(entry.source.license).toBe('CC0-1.0');
      const bytes=await readAsset(entry);
      expect(bytes.length).toBe(entry.resource.bytes);
      expect(sha256(bytes)).toBe(entry.resource.sha256);
      assertEmbeddedGLB(bytes);
      const doc=await createAssetGLTFIO().readBinary(bytes);
      const maps=doc.getRoot().listTextures().map(t=>createHash('md5').update(t.getImage()).digest('hex')).sort();
      const expected=entry.id.endsWith('rock-moss-set-01')?evidence.output.textureMD5:evidence.existingCheeseBox.embeddedTextureMD5.map(t=>t.md5);
      expect(maps).toEqual([...expected].sort());
      expect(doc.getRoot().listMeshes().length).toBeGreaterThan(0);
      const material=doc.getRoot().listMaterials()[0];
      expect(material.getBaseColorTexture()).toBeTruthy();
      expect(material.getNormalTexture()).toBeTruthy();
    });
  }
  it('compiles the actual 1K asset as visual without inventing collision or actions',async()=>{
    installHeadlessAssetIO();
    const entry=creativeAssetEntries[0];
    const {bytes}=await loadCreativeAsset(entry.id,{readBytes:r=>readFile(new URL('../../public'+r.url,import.meta.url))});
    const module=createAssetModule({manifests:{},manifestStore:null,libraryStore:null,volatile:true,gltfLoader:createHeadlessGLTFLoader()});
    const imported=await module.importGLB({bytes,level:'visual'});
    expect(imported.manifest.capabilityLevel).toBe('visual');
    expect(imported.manifest.physics).toBeUndefined();
    expect(imported.manifest.actions).toEqual([]);
    await expect(module.importGLB({bytes,level:'physical'})).rejects.toMatchObject({code:'CAPABILITY_UNAVAILABLE'});
  },20000);
});
