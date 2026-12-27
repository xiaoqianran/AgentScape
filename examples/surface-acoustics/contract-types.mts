import {mountSceneSurfaceAcoustics,surfaceAcousticsStateCodec,type SceneHandle,type SurfaceAcousticsSnapshot,type SurfaceAcousticsEvent} from 'agentscape3d-engine';
declare const scene:SceneHandle;
const mount=mountSceneSurfaceAcoustics(scene,{
  surfaces:[{id:'plate',material:'metal',exposure:{type:'vertical-probe',localPosition:[0,.1,0]}}],
  sources:[{id:'weight',material:'metal'}],
  onSound(event){const proof:Readonly<SurfaceAcousticsEvent>=event;void proof.radius;},
});
const value:number|null=mount.read().surfaces[0].wetness;void value;
const snapshot:SurfaceAcousticsSnapshot=surfaceAcousticsStateCodec.parse(mount.snapshot());
void scene.extensionState.set(surfaceAcousticsStateCodec.id,snapshot,{required:true});
// @ts-expect-error Persisted state contains no executable observation callback or grants.
void snapshot.onSound;
// @ts-expect-error Exposure requires the explicit authored or physical probe rule.
mountSceneSurfaceAcoustics(scene,{surfaces:[{id:'plate',exposure:'rain'}]});
mount.dispose();