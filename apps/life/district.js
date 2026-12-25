// Each place contributes its own instances. They are assembled once, not loaded as separate worlds.
const physical=(id,asset,position)=>({id,asset:'builtin://'+asset,level:'physical',transform:{position}});
export const actorId='life_player', orderId='morning_coffee';
export function createDistrictProject() {
  return {schema:'agentscape.scene-project',schemaVersion:1,name:'晨光街区',
    environment:{type:'builtin',id:'life-district'},
    objects:[
      physical(actorId,'agent',[-7,0,.7]),
      physical('home_desk','table',[-7,0,-1.6]),
      physical('home_chair','chair',[-5.1,0,-.2]),
      physical('cafe_station','table',[-1.6,0,-1.8]),
      physical('cafe_guest_table','table',[1.55,0,-1.8]),
      physical('cafe_guest','agent',[1.55,0,-.4]),
      physical('shop_counter','table',[7,0,-1.65]),
      physical('shop_lamp','desk_lamp',[7,1.09,-1.65])
    ]};
}
export const destinations=[['home','住宅',[-7,0,.7]],['cafe','咖啡店',[0,0,.7]],['shop','商店',[7,0,.7]]];
