import { releaseWorldEnvironment } from '../../../modules/world/runtime/WorldResources.js';

export async function replaceStudioEnvironment(world,nextEnvironment,{reason='resource-library',disposePrevious=true}={}) {
  if(!world?.snapshot||!world?.clearObjects||!world?.replaceEnvironment) throw new TypeError('replaceStudioEnvironment requires WorldRuntime');
  if(!nextEnvironment) throw new TypeError('replaceStudioEnvironment requires nextEnvironment');

  const previous=world.environment;
  if(previous===nextEnvironment) return {status:'world-opened',environmentId:previous.id || null,
    previousEnvironmentId:previous.id || null,clearedObjects:0,reused:true};
  const sceneBefore=world.snapshot();
  const objectCount=world.queries?.listObjects?.().length ?? world.listObjects?.().length ?? 0;

  try {
    await world.clearObjects({silent:true});
    await world.replaceEnvironment(nextEnvironment,{disposePrevious:false,reason});
  } catch (error) {
    let rollbackError=null;
    if(!world.disposed && !world.faultCode) {
      try {
        if(world.environment!==previous) throw new Error('Previous environment was not restored');
        await (world.restoreSnapshot || world.restore).call(world,sceneBefore);
      } catch(cause) { rollbackError=cause; }
    }
    for(const environment of [nextEnvironment,previous]) {
      if(world.disposed || world.environment!==environment) {
        try { releaseWorldEnvironment(environment); }
        catch(cause) { console.warn('Detached environment disposal failed',cause); }
      }
    }
    if(rollbackError && !world.disposed) {
      const failure=new AggregateError([error,rollbackError],'Studio environment replacement rollback failed',{cause:error});
      failure.code='STUDIO_ENVIRONMENT_REPLACE_ROLLBACK_FAILED';
      failure.rollbackError=rollbackError;
      world.quarantine?.(failure.code);
      throw failure;
    }
    throw error;
  }

  let disposeError=null;
  if(disposePrevious) {
    try { releaseWorldEnvironment(previous); }
    catch (error) { disposeError=error; }
  }
  world.history?.clear?.();
  world.events?.emit?.('scene.cleared',{count:objectCount,reason},{isolateListeners:true});
  return {
    status:'world-opened',
    environmentId:nextEnvironment.id || null,
    previousEnvironmentId:previous?.id || null,
    clearedObjects:objectCount,
    ...(disposeError?{warning:{code:'PREVIOUS_ENVIRONMENT_DISPOSE_FAILED',message:disposeError.message}}:{})
  };
}
