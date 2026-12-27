import {districtLocations} from '../../modules/world/content/lifeDistrictLayout.js';
import {cafeStationPoint} from './districtActivities.js';
// Each place contributes its own instances. They are assembled once, not loaded as separate worlds.
const physical=(id,asset,position)=>({id,asset:'builtin://'+asset,level:'physical',transform:{position}});
export const actorId='life_player', orderId='morning_coffee';
export const districtVersion=3;
export const residentIds=Object.freeze(['life_resident_a','life_resident_b']);
// The host binds a local use point on the authored instrument; this value also migrates legacy saves.
export const pianoPracticeBinding=Object.freeze({targetId:'music_hall_piano',point:{id:'keyboard',position:[0,0,1.7],forward:[0,0,-1]}});
export const newFixtures=()=>[
  {...physical(pianoPracticeBinding.targetId,'grand_piano',[-14,0,-1.6]),interactionPoints:[structuredClone(pianoPracticeBinding.point)]},
  physical('creation_studio_desk','table',[14,0,-1.6]),
  physical(residentIds[0],'agent',[-11,0,3.3]),
  physical(residentIds[1],'agent',[11,0,3.3])
];

// Add only missing M3 fixtures when loading the original three-location save.
// Never replace existing instances or initialize previously saved business state.
export async function upgradeDistrict(scene) {
  const ids=new Set();
  for(let offset=0;;){
    const page=scene.observe({offset,limit:50});
    for(const entry of page.objects)ids.add(entry.id);
    if(page.nextOffset==null)break;
    offset=page.nextOffset;
  }
  for(const fixture of newFixtures()){
    if(ids.has(fixture.id))continue;
    const result=await scene.addModel({id:fixture.id,asset:fixture.asset,position:fixture.transform.position,level:fixture.level,...(fixture.interactionPoints?{interactionPoints:fixture.interactionPoints}:{})});
    if(result.status!=='succeeded')throw Error('DISTRICT_UPGRADE_FAILED: '+fixture.id);
  }
}
export function createDistrictProject() {
  return {schema:'agentscape.scene-project',schemaVersion:2,name:'晨光街区',
    environment:{type:'builtin',id:'life-district'},
    objects:[
      physical(actorId,'agent',[-7,0,.7]),
      physical('home_desk','table',[-7,0,-1.6]),
      physical('home_chair','chair',[-5.1,0,-.2]),
      {...physical('cafe_station','table',[-1.6,0,-1.8]),interactionPoints:[structuredClone(cafeStationPoint)]},
      physical('cafe_guest_table','table',[1.55,0,-1.8]),
      physical('cafe_guest','agent',[2.12,0,.48]),
      physical('shop_counter','table',[7,0,-1.65]),
      physical('shop_lamp','desk_lamp',[7,1.09,-1.3]),
      ...newFixtures()
    ]};
}
export const destinations=districtLocations.map(room=>[room.id,room.label,[...room.arrival]]);
