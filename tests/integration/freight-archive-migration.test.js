import {readFile} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {setImmediate} from 'node:timers/promises';
import {describe,it,expect} from 'vitest';
import {openCodeProject} from '../../application/native-scene/CodeProject.js';
import {assetDigest,canonicalAssetJson} from '../../modules/asset/model/AssetInputContracts.js';
import {freightBlueprint,FREIGHT_RESOURCE,loadFreightArchive} from '../../examples/freight-lift/archive.js';

const open=project=>openCodeProject({project,authorized:true,autoStart:false});
const file=payload=>new Blob([JSON.stringify(payload)]);
async function edit(archive,mutate){
  const {integrity,...payload}=structuredClone(archive);
  mutate(payload);
  return file({...payload,integrity:await assetDigest(new TextEncoder().encode(canonicalAssetJson(payload)))});
}
const cratePose=archive=>archive.runtime.snapshot.nativePhysics.bodies.find(body=>body.id==='freight_crate').pose.position;

describe('freight archive execution lane',()=>{
  it('migrates a real snapshot from the exact legacy program and keeps new receipts fresh',async()=>{
    // Immutable code fixture from 9579db67; the application only has a
    // matching digest, and never evaluates source from uploaded archives.
    const legacyLift=gunzipSync(await readFile(new URL('../fixtures/freight-lift-legacy-9579db67.js.gz',import.meta.url))).toString('utf8');
    const glb=await readFile(new URL('../../public/assets/freight/cheesebox-01-1k.glb',import.meta.url));
    const resources={[FREIGHT_RESOURCE]:{mime:'model/gltf-binary',base64:glb.toString('base64')}};
    const legacy=await open({...freightBlueprint,files:{'lift.js':legacyLift},resources});
    let fresh,runningId;
    try{
      for(let i=0;i<60;i++)legacy.scene.step();
      const archived=(await legacy.save()).value;
      expect(archived.state).toEqual({state:'lower',blocked:false,external:false});
      expect(Object.keys(archived.files)).not.toContain('fixed-step-action.js');
      const migrated=await loadFreightArchive(await edit(archived,p=>{
        // The released template can have CRLF line separators on Windows.
        p.source=p.source.replace(/\r?\n/g,'\r\n');
        p.files['lift.js']=p.files['lift.js'].replace(/\r?\n/g,'\r\n');
      }));
      expect(migrated.files).toEqual(freightBlueprint.files);
      fresh=await open(migrated);
      expect(fresh.nativeRestore).toMatchObject({restored:5,skipped:[]});
      expect(fresh.world.physics.getPosition('freight_crate')).toEqual(cratePose(archived));
      const verify=()=>fresh.scene.verify([{id:'delivery',kind:'interaction-verified',targetId:'freight_platform',
        capability:'deliver',source:'project'}]).verification.status;
      expect(verify()).toBe('unverified');
      const job=fresh.scene.interact({action:'invoke',actor:'porter',target:'freight_platform',name:'deliver'});
      runningId=job.id;
      for(let i=0;i<1800&&fresh.scene.getJob(job.id).status==='running';i++){
        fresh.scene.step();if(i%12===0)await setImmediate();else await Promise.resolve();
      }
      const done=fresh.scene.getJob(job.id);
      expect(done.status,JSON.stringify(done)).toBe('succeeded');
      await fresh.scene.waitJob(job.id);
      await setImmediate();
      expect(done.result.verification.status).toBe('verified');
      expect(verify()).toBe('verified');

      const next=(await fresh.save()).value;
      expect((await loadFreightArchive(file(next))).state.state).toBe('upper');
      await expect(loadFreightArchive(await edit(archived,p=>{p.files['lift.js']+='\n// Untrusted alteration';})))
        .rejects.toMatchObject({code:'FREIGHT_ARCHIVE_NOT_OURS'});
      await expect(loadFreightArchive(await edit(next,p=>{p.files['fixed-step-action.js']+='\n// Untrusted alteration';})))
        .rejects.toMatchObject({code:'FREIGHT_ARCHIVE_NOT_OURS'});
      await expect(loadFreightArchive(await edit(next,p=>{p.resources[FREIGHT_RESOURCE].base64=Buffer.from('bad').toString('base64');})))
        .rejects.toMatchObject({code:'FREIGHT_ASSET_BYTES_MISMATCH'});
    }finally{
      if(runningId&&fresh.scene.getJob(runningId)?.status==='running'){
        fresh.scene.cancelJob(runningId);
        await fresh.scene.waitJob(runningId);
      }
      await setImmediate();
      fresh?.close();legacy.close();
    }
  },20000);
});
