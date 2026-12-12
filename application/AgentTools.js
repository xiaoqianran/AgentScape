import { buildTaskObservation } from './buildTaskObservation.js';
import { SCENE_LEGACY_SKILLS } from './scene/SceneSkillNames.js';

export class AgentTools {
  constructor(runtime, { profile = 'builder', actor = 'agent', source = null, scene = null } = {}) {
    if (scene !== null && typeof scene?.executeSkill !== 'function') throw new TypeError('Invalid Scene facade');
    this.runtime = runtime;
    this.profile = profile;
    this.actor = actor;
    this.source = source;
    this.scene = scene;
  }

  forActor(actor){
    if(typeof actor!=='string'||!actor.trim())throw new TypeError('AgentTools actor must be a non-empty id');
    return new AgentTools(this.runtime,{profile:this.profile,actor:actor.trim(),source:this.source,scene:this.scene});
  }

  definitions() { return this.runtime.skills.definitions(); }
  executionPolicy(name, result) { return this.runtime.skills.executionPolicy(name, result); }
  taskObservation(state = {}) { return buildTaskObservation(this.runtime,{ actor:this.actor,...state }); }
  recordSequence(payload) {
    const event={...payload,...(this.source?{source:this.source}:{})};
    this.runtime.events.emit('agent.sequence', event);
    this.runtime.trace?.emit('agent.sequence', event, { actor:this.actor });
  }
  async call(name, args = {}, internalContext = {}) {
    if (this.scene && SCENE_LEGACY_SKILLS.includes(name)) {
      return this.scene.executeSkill(name,args,{
        profile:this.profile,actor:this.actor,source:this.source,context:internalContext
      });
    }
    this.runtime.events.emit('tool.called', { name, args, ...(this.source?{source:this.source}:{}) });
    const response = await this.runtime.skills.invoke(name, args, { ...internalContext, profile:this.profile, actor:this.actor });
    if (!response.success) throw Object.assign(new Error(response.error.message), {
      code:response.error.code,
      ...(response.error.details ? { diagnostics:response.error.details } : {})
    });
    return response.result;
  }
}
