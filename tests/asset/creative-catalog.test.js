import { readFile } from 'node:fs/promises';
import { buildCreativeAsset, loadCreativeAsset } from '../../application/creative/CreativeAssets.js';
import { readCreativeResource } from '../../modules/asset/creative/loadCreativeAsset.js';
import { loadCreativeMaterial } from '../../application/creative/CreativeMaterials.js';
import { installHeadlessAssetIO } from '../../apps/mcp-server/HeadlessAssetIO.js';
import { describe, expect, it } from 'vitest';
import { searchCreativeResources, creativeKinds } from '../../application/creative/CreativeCatalog.js';
import { createOperationRegistry } from '../../apps/mcp-server/registerTools.js';

describe('read-only creative discovery', () => {
  it('finds four resource kinds without execution and returns serializable cards', () => {
    for (const kind of creativeKinds) {
      const rows = searchCreativeResources({kind,limit:50}, []);
      expect(rows.length,kind).toBeGreaterThan(0);
      expect(rows.every(x => x.kind===kind && x.version && x.source.url && x.source.license)).toBe(true);
      const first = rows[0];
      expect(searchCreativeResources({id:first.id},[])).toEqual([first]);
      expect(JSON.parse(JSON.stringify(first))).toEqual(first);
      first.label='changed';
      expect(searchCreativeResources({id:first.id},[])[0].label).not.toBe('changed');
    }
    expect(searchCreativeResources({query:'qzxjvptfk8195763'},[])).toEqual([]);
    expect(() => searchCreativeResources({limit:500})).toThrow();
  });

  it('keeps asset identity and reports provenance without inventing license', () => {
    const rows=searchCreativeResources({query:'cup',kind:'asset'});
    const cup=rows.find(x=>x.assetId==='cup');
    expect(cup).toMatchObject({id:'world-asset:cup',kind:'asset',actions:['pickup','drop','place','move']});
    expect(cup.source).not.toHaveProperty('license');
  });

  it('loads exact local content and builds a catalogued generator without arbitrary code dispatch', async () => {
    const record=searchCreativeResources({kind:'asset',limit:50},[])[0];
    const readBytes=r=>readFile(new URL('../../public'+r.url,import.meta.url));
    const asset=await loadCreativeAsset(record.id,{readBytes});
    expect(asset.kind).toBe('glb');
    expect(asset.bytes.byteLength).toBe(record.resource.bytes);
    await expect(loadCreativeAsset(record.id,{readBytes:()=>new Uint8Array(record.resource.bytes)})).rejects.toThrow('CREATIVE_ASSET_HASH_MISMATCH');
    await expect(buildCreativeAsset('__proto__')).rejects.toThrow('CREATIVE_GENERATOR_UNAVAILABLE');
    installHeadlessAssetIO();
    // Every advertised generator must have an executable, known binding,
    // not a dead metadata card or a scene-specific demo.
    const generators=searchCreativeResources({kind:'generator',limit:50},[]);
    expect(generators.length).toBeGreaterThanOrEqual(8);
    for(const card of generators) {
      const generated=await buildCreativeAsset(card.id);
      expect(generated.kind,card.id).toBe('glb');
      expect(generated.bytes.byteLength,card.id).toBeGreaterThan(1000);
    }
  });
  it('discovers an independent tiled material and verifies each local source map', async () => {
    const [entry]=searchCreativeResources({id:'poly-haven/rock-wall-08'},[]);
    expect(entry).toMatchObject({kind:'asset',resourceType:'material',worldSizeMeters:[1.8,1.8]});
    const readBytes=r=>readFile(new URL('../../public'+r.url,import.meta.url));
    for(const map of Object.values(entry.resource.maps)) expect((await readCreativeResource(map,{readBytes})).byteLength).toBe(map.bytes);
    await expect(loadCreativeAsset(entry.id,{readBytes})).rejects.toThrow('CREATIVE_ASSET_UNAVAILABLE');
    await expect(loadCreativeMaterial(entry.id,{readBytes})).rejects.toThrow('CREATIVE_MATERIAL_REQUIRES_BROWSER');
  });
  it('uses the same catalog from the restricted read-only MCP route', async () => {
    const registry=createOperationRegistry(null,'owner',null,null,{agentOnly:true});
    const tool=registry.get('creative_catalog');
    const input=tool.inputSchema.parse({kind:'generator',limit:3});
    expect(await tool.execute(input)).toEqual({resources:searchCreativeResources(input)});
    expect(tool.inputSchema.safeParse({kind:'arbitrary'}).success).toBe(false);
    expect(tool.inputSchema.safeParse({execute:'shell'}).success).toBe(false);
  });
});
