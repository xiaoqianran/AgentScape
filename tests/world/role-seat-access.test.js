import {describe,it,expect} from 'vitest';
import {ProjectCapabilities} from '../../modules/world/runtime/ProjectCapabilities.js';
describe('seat actor access',()=>{
  it('requires explicit zero-argument validated providers and exposes self stand only to its occupant',()=>{
    const pc=new ProjectCapabilities({store:{has:()=>false},affordances:{get:()=>null}});
    pc.registerEntity({id:'chair'});
    const contract={target:'chair',execute(){},verify(){return true;},available:({actor})=>actor==='guest'};
    for(const invalid of [{name:'reset',actorAccess:'visible'},{name:'stand',actorAccess:'visible'},{name:'sit',actorAccess:'self'},{name:'sit',actorAccess:'visible',verify:undefined},{name:'sit',actorAccess:'visible',parameters:{type:'object',properties:{x:{type:'string'}},additionalProperties:false}}])
      expect(()=>pc.registerAction({...contract,...invalid})).toThrow('PROJECT_ACTOR_ACCESS_INVALID');
    const remove=pc.registerAction({...contract,name:'sit',actorAccess:'visible'});
    pc.registerAction({...contract,name:'stand',actorAccess:'self'});
    expect(pc.allowsActorAction('chair','sit')).toBe(true);
    // Merely declaring availability cannot claim the seat; the real posture lease is required.
    expect(pc.actorSelfActions('guest')).toEqual([]);
    expect(pc.actorSelfActions('other')).toEqual([]);
    remove();pc.registerAction({...contract,name:'sit'});
    expect(pc.allowsActorAction('chair','sit')).toBe(false);
  });
});
