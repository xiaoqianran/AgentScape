import {mountNativeCarrier,nativeCarrierStateCodec,type NativeSceneSession,type NativeCarrierConfig,type NativeCarrierSnapshot} from 'agentscape3d-engine';
declare const host:NativeSceneSession;
const config:NativeCarrierConfig={platformId:'deck',cargoIds:['parcel'],actorId:'resident',from:[0,0,0],to:[3,0,0],durationSeconds:6};
const carrier=mountNativeCarrier(host,config);
carrier.update(1/60,1);
const snapshot:NativeCarrierSnapshot=nativeCarrierStateCodec.parse(carrier.snapshot());
const reopened=mountNativeCarrier(host,config,{snapshot});
reopened.begin('to').then(result=>result.cargoPhysicsVerified);
carrier.verifyArrival('to').verified;
// @ts-expect-error the adapter does not create arbitrary destination poses
carrier.begin([0,1,2]);
// @ts-expect-error actor grants are not serialized
snapshot.owner='resident';
