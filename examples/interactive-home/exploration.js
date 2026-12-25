// Episode-local evidence about where the actor actually looked. Map points are public
// landmarks, not containers: looking in four directions does not prove a room empty.
const headingLabels=['N','NE','E','SE','S','SW','W','NW'];
const horizontalDistance=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
export function createExploration(map) {
  const visited=new Map(); let spot=null;
  return ({origin,forward})=>{
    let here=null, nearest=.55;
    for(const {label,position} of map){
      const d=horizontalDistance(position,origin);
      if(Math.abs(position[1]-origin[1])<.75 && d<nearest){nearest=d;here=label;}
    }
    if(!spot || spot.here!==here || horizontalDistance(spot.origin,origin)>.25 || Math.abs(spot.origin[1]-origin[1])>.25)
      spot={here,origin:[...origin],seen:new Set()};
    const heading=headingLabels[(Math.round(Math.atan2(forward[0],-forward[2])*4/Math.PI)+8)%8];
    spot.seen.add(heading);
    if(here!==null){
      if(!visited.has(here))visited.set(here,new Set());
      visited.get(here).add(heading);
    }
    return {here,heading,headingsSeenHere:[...spot.seen],
      visitedPlaces:[...visited].map(([label,seen])=>({label,headings:[...seen]}))};
  };
}

// Host-only local actuator. Reuse the same movement lease as seats and special traversals.
// Deliberately withhold turns while carrying until swept payload turning is qualified here.
export function turnInPlace(world,actor,view,direction,capture) {
  if(view.heldObject)return {status:'rejected',code:'HOME_LOOK_CARRYING'};
  world.assertWritable();
  const release=world.locomotion.reserveMovement(actor,Symbol('home-look'));
  if(!release)return {status:'rejected',code:'HOME_MOVEMENT_BUSY'};
  try{
    const [fx,,fz]=view.forward;
    const right=direction==='right',dx=right?-fz:fz,dz=right?fx:-fx;
    if(!world.physics.setCharacterYaw(actor,Math.atan2(-dx,-dz)))return {status:'rejected',code:'HOME_LOOK_UNAVAILABLE'};
    const after=capture();
    if(Math.hypot(...after.origin.map((v,i)=>v-view.origin[i]))>.02 || dx*after.forward[0]+dz*after.forward[2]<.998)
      return {status:'unknown',code:'HOME_LOOK_NOT_VERIFIED'};
    return {status:'applied'};
  } finally { release(); }
}
