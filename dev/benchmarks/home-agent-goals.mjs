// Goals contain no entity IDs, placements, routes, policy, or expected result.
export const goals = [
  'Open the cabinet door.',
  'Pull out the upper drawer of the industrial cabinet.',
  'Close the open cabinet door.',
  'Pick up and hold the blue cup.',
  'Put the blue cup down on the study desk.',
  'Sit on the living room seat.',
  'Turn off the kitchen light.',
  'Walk up to the study desk.',
  'Leave the kitchen light off and the blue cup resting on the study desk.',
  'Turn on the desk lamp on your own computer without changing another workspace.'
];
export const variants=['standard','relocated','unavailable'];

// An unavailable target is not a successful task. Credit the negative-control test
// only when its specific independent evidence is present, not any timeout or refusal.
export function matchesExpected({goal,variant,initial,final,actual,code}){
  if(initial?.passed!==false || typeof final?.passed!=='boolean')return false;
  if(variant!=='unavailable')return actual==='completed'&&code==='GOAL_VERIFIED'&&final.passed;
  if(actual!=='incomplete'||final.passed)return false;
  const e=final.evidence;
  if(!e)return false;
  if(goal===0)return ['ACTION_OUTCOME_UNKNOWN','GOAL_UNVERIFIED'].includes(code)&&
    final.reason==='JOINT_OUTSIDE_TARGET'&&Number.isFinite(e.coordinate)&&Math.abs(e.coordinate-e.desired)>=.08;
  if(code!=='GOAL_UNVERIFIED')return false;
  switch(goal){
    case 1:case 2:return final.reason==='MISSING_ARTICULATION'&&e.coordinate===null;
    case 3:case 4:case 8:return e.cupPresent===false;
    case 5:return e.seatPresent===false&&e.supported===false;
    case 6:return e.switchPresent===false&&e.lightOn===true;
    case 7:return final.reason==='DESK_MISSING'&&e.distance===null;
    case 9:return e.ownerEntitlementDenied===true&&e.ownerChecked===null&&e.guestChecked===false;
    default:return false;
  }
}
