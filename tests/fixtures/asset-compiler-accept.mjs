import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {compileVisualAsset} from 'agentscape3d-asset-compiler';

const data=new Uint8Array(await readFile(process.argv[2]));
const result=await compileVisualAsset({bytes:data,assetId:'cabinet_visual'});
assert.equal(result.manifest.id,'cabinet_visual');
assert.equal(result.manifest.capabilityLevel,'visual');
assert.equal(Buffer.from(result.optimizedBytes.subarray(0,4)).toString(),'glTF');
await assert.rejects(compileVisualAsset({bytes:data.slice(0,7),assetId:'bad'}));
console.log('Installed compiler validated and optimized the real cabinet GLB.');
