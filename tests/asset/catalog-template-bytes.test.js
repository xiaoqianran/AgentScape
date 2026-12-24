import { expect,it,vi } from 'vitest';
import { createAssetModule } from '../../modules/asset/AssetModule.js';
import { assetDigest } from '../../modules/asset/model/AssetInputContracts.js';
import { assetManifests } from '../../modules/asset/registry/manifests/index.js';

it('resolves catalog bytes from the same receiver base as rendering, never from the mutable registry',async()=>{
  const bytes=new Uint8Array([1,2,3]);
  const readTrustedBytes=vi.fn(async()=>bytes);
  const assets=createAssetModule({assetBaseUrl:'https://example.test/host/',gltfLoader:{loadScene(){},readTrustedBytes},volatile:true});
  expect(await assets.readAssetBytes('cabinet')).toEqual(bytes);
  expect(readTrustedBytes).toHaveBeenLastCalledWith('https://example.test/host/assets/cabinet.glb');
  const local=assets.getManifest('cabinet');
  assets.registry.registerManifest({...local,label:'untrusted archive label',source:{kind:'compiled',key:'other'}},{replace:true});
  const template=await assets.readCatalogTemplate('cabinet');
  expect(template).toEqual({manifest:assetManifests.cabinet,sha256:await assetDigest(bytes)});
  expect(template.manifest.label).not.toBe('untrusted archive label');
  expect(readTrustedBytes).toHaveBeenLastCalledWith('https://example.test/host/assets/cabinet.glb');
  await expect(assets.readCatalogTemplate('cup')).resolves.toBeUndefined();
  await expect(assets.readCatalogTemplate('toString')).resolves.toBeUndefined();
});
