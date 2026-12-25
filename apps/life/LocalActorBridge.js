import {StudioLiveBridgeClient} from '../studio/bridge/StudioLiveBridgeClient.js';
import {managedHostWorld} from '../../application/scene/ManagedHostBindings.js';
import {residentIds} from './district.js';

const fail=code=>Object.assign(Error(code),{code});
export const isLocalLife=()=>['127.0.0.1','localhost'].includes(location.hostname);

/** Opt-in navigation-only route, bound to Life's existing managed scene.
 * No owner tools, project code, asset edits, carry or arbitrary world RPC.
 */
export class LocalActorBridge extends StudioLiveBridgeClient {
  constructor(scene,{serverUrl,canAdmit}){
    if(!isLocalLife())throw fail('BRIDGE_LOCAL_ENDPOINT_REQUIRED');
    const world=managedHostWorld(scene);
    if(world.environment?.id!=='life-district')throw fail('LIFE_WORLD_REQUIRED');
    super({scene,world,serverUrl});
    this.canAdmit=canAdmit;
    this.jobs=new Set();
  }
  allowActor(id){
    if(!residentIds.includes(id)||!this.scene.actors().agents.some(a=>a.id===id&&a.position))
      throw fail('ROLE_ACTOR_UNAVAILABLE');
  }
  setAutoEnabled(){throw fail('STUDIO_AUTO_FORBIDDEN');}
  connect(code){
    residentIds.forEach(id=>this.allowActor(id));
    return super.connect(code,{navigationActors:[...residentIds]});
  }
  async execute({method,args={}}){
    if(this.world.environment?.id!=='life-district'||!this.session||this.disposed)throw fail('ROLE_WORLD_UNAVAILABLE');
    switch(method){
      case 'actorRolePerception': {
        if(args.view!=='actor'||args.actorIds?.length!==1)throw fail('ROLE_ACTOR_UNAVAILABLE');
        this.allowActor(args.actorIds[0]);
        return this.scene.observeAgents({actorIds:args.actorIds,view:'actor'});
      }
      case 'actorRoleInteract': {
        const command=args.interaction;
        this.allowActor(command?.actor);
        if(!['navigate','navigate_route'].includes(command.action)||this.world.interactions.heldByAgent(command.actor))throw fail('ROLE_ACTION_FORBIDDEN');
        if(!this.canAdmit())throw fail('SCENE_BUSY');
        const job=this.scene.interactActor(command);
        this.jobs.add(job.id);
        while(this.jobs.size>128)this.jobs.delete(this.jobs.values().next().value);
        return job;
      }
      case 'job':
      case 'cancel':
        if(!this.jobs.has(args.jobId))throw fail('ROLE_JOB_UNAVAILABLE');
        return method==='job'?this.scene.getJob(args.jobId):this.scene.cancelJob(args.jobId);
      default:throw fail('STUDIO_METHOD_FORBIDDEN');
    }
  }
  // Stop admissions and invalidate grants before draining this bridge's own jobs.
  // The SDK frame loop stays live until the last cancellation settles.
  async stop(){
    const disconnected=this.disconnect();
    await Promise.all([...this.jobs].map(async id=>{
      try{
        if(this.scene.getJob(id).status==='running'){
          this.scene.cancelJob(id);
          await this.scene.waitJob(id);
        }
      }catch(error){if(error.code!=='JOB_NOT_FOUND')throw error;}
    }));
    await disconnected;
    this.dispose();
  }
}
