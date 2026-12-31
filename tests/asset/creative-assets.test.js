import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import sharp from 'sharp';
import {creativeMaterialEntries} from '../../modules/asset/creative/materialEntries.js';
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
      const expected=entry.id.endsWith('rock-moss-set-01')?evidence.output.textureMD5:entry.id.endsWith('cheesebox-01')?evidence.existingCheeseBox.embeddedTextureMD5.map(t=>t.md5):evidence.additionalModels[entry.id].output.textureMD5;
      expect(maps).toEqual([...expected].sort());
      expect(doc.getRoot().listMeshes().length).toBeGreaterThan(0);
      const material=doc.getRoot().listMaterials()[0];
      expect(material.getBaseColorTexture()).toBeTruthy();
      expect(material.getNormalTexture()).toBeTruthy();
    });
  }
  for (const entry of creativeMaterialEntries) it('ships verified tileable 1K map set for '+entry.id,async()=>{
    expect(entry.source.license).toBe('CC0-1.0');
    expect(entry.worldSizeMeters).toHaveLength(2);
    expect(entry.worldSizeMeters.every(v=>Number.isFinite(v)&&v>0)).toBe(true);
    expect(Object.keys(entry.resource.maps).sort()).toEqual(['baseColor','normalGL','roughness']);
    for(const map of Object.values(entry.resource.maps)){
      const bytes=await readFile(new URL('../../public'+map.url,import.meta.url));
      expect(bytes.length).toBe(map.bytes);
      expect(sha256(bytes)).toBe(map.sha256);
      expect(createHash('md5').update(bytes).digest('hex')).toBe(map.sourceMd5);
      expect((await sharp(bytes).metadata())).toMatchObject({format:'jpeg',width:1024,height:1024});
    }
  });
  for(const entry of creativeAssetEntries.filter(e=>!e.id.endsWith('cheesebox-01'))) it('compiles the actual 1K asset as visual: '+entry.id,async()=>{
    installHeadlessAssetIO();
    const {bytes}=await loadCreativeAsset(entry.id,{readBytes:r=>readFile(new URL('../../public'+r.url,import.meta.url))});
    const module=createAssetModule({manifests:{},manifestStore:null,libraryStore:null,volatile:true,gltfLoader:createHeadlessGLTFLoader()});
    const imported=await module.importGLB({bytes,level:'visual'});
    expect(imported.manifest.capabilityLevel).toBe('visual');
    expect(imported.manifest.physics).toBeUndefined();
    expect(imported.manifest.actions).toEqual([]);
    await expect(module.importGLB({bytes,level:'physical'})).rejects.toMatchObject({code:'CAPABILITY_UNAVAILABLE'});
  },20000);
});
