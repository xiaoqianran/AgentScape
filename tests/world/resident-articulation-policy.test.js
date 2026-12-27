import {it,expect} from 'vitest';
import {residentArticulationHints,residentArticulationIntent} from '../../modules/world/runtime/interaction/ResidentArticulationAccess.js';

it('projects declared semantic action names without trusting provisional, fixed, malformed or callback actions',()=>{
  const record={assetId:'verified-device',active:true,manifest:{id:'verified-device',source:{kind:'builtin'},
    actions:['deploy_canopy','stow_canopy','reset_project'],verification:{articulation:{ok:true}},
    parts:{canopy:{joint:{type:'prismatic',limits:[0,.8]},actions:['deploy_canopy','stow_canopy'],targets:{deploy_canopy:.7,stow_canopy:0}}}}};
  expect(residentArticulationHints(record).map(h=>[h.name,h.partName])).toEqual([['deploy_canopy','canopy'],['stow_canopy','canopy']]);
  expect(residentArticulationIntent.safeParse({action:'invoke',target:'device',partName:'canopy',name:'deploy_canopy',args:{}}).success).toBe(true);
  expect(residentArticulationIntent.safeParse({action:'invoke',target:'device',partName:'canopy',name:'deploy_canopy',args:{target:999}}).success).toBe(false);
  const unverified=structuredClone(record);delete unverified.manifest.verification;
  expect(residentArticulationHints(unverified)).toEqual([]);
  const invalid=structuredClone(record);invalid.manifest.parts.canopy.joint.limits=[null,.8];
  expect(residentArticulationHints(invalid)).toEqual([]);
  const fixed=structuredClone(record);fixed.manifest.parts.canopy.joint.type='fixed';
  expect(residentArticulationHints(fixed)).toEqual([]);
  expect(residentArticulationHints({...record,active:false})).toEqual([]);
});
