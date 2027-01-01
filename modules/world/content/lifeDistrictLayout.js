// Shared data for geometry, navigation and room labels. Existing M2 room IDs and positions remain unchanged.
export const districtBounds=Object.freeze({min:Object.freeze([-18,-7]),max:Object.freeze([18,7])});
export const districtLocations=Object.freeze([
  {id:'music_hall',label:'音乐厅',x:-14,tint:0xceb5c6},
  {id:'home',label:'住宅',x:-7,tint:0xd8c3b0},
  {id:'cafe',label:'咖啡店',x:0,tint:0xb6c8ae},
  {id:'shop',label:'商店',x:7,tint:0xe0d3a2},
  {id:'creation_studio',label:'创作工作室',x:14,tint:0xb5c9c8}
].map(room=>Object.freeze({...room,entrance:Object.freeze([room.x,0,2]),arrival:Object.freeze([room.x,0,.7])})));
