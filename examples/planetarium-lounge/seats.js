// Two independent physical seat designs. Coordinates in metres, +Y up.
export const seatDesigns=[
  {id:'lounge-bench',label:'观星长椅',position:[-2,0,0],yaw:0,height:.29,width:.95,depth:.30,standingOffset:.56,
   parts:[{size:[.95,.07,.30],position:[0,.255,0],color:0x827091},
    ...[-.36,.36].map(x=>({size:[.095,.22,.25],position:[x,.11,0],color:0x4b3e51}))]},
  {id:'lounge-chair',label:'影院高座椅',position:[2,0,0],yaw:Math.PI/2,height:.348,width:.75,depth:.36,standingOffset:.672,
   parts:[{size:[.75,.084,.36],position:[0,.306,0],color:0x45686a},
    {size:[.75,.36,.06],position:[0,.528,.18],color:0x45686a},
    ...[-.29,.29].map(x=>({size:[.08,.264,.30],position:[x,.132,0],color:0x354f51}))]}
];
export const visitors=[
  {id:'visitor-a',label:'普通访客',scale:1,seat:'lounge-bench',start:[-2,0,-2.3]},
  {id:'visitor-b',label:'高个访客',scale:1.2,seat:'lounge-chair',start:[-.5,0,1.7]}
];
export const seatSlot=design=>({localPosition:[0,design.height,0],width:design.width,depth:design.depth,
  floorOffset:design.height,standingOffset:design.standingOffset});
export const seatColliders=design=>design.parts.map(part=>({shape:'box',halfExtents:part.size.map(n=>n/2),translation:part.position}));
