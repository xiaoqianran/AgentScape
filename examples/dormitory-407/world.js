export function createProject({THREE:T,container,state}) {
 const scene=new T.Scene(); scene.background=new T.Color(0xf1ede5);
 const camera=new T.PerspectiveCamera(39,1,.1,100);
 const renderer=container?new T.WebGLRenderer({antialias:true,alpha:false}):{render(){},dispose(){},extensions:{has:()=>false}};
 const settings={night:false,curtains:false,door:false,drawers:[false,false,false,false],lamps:[true,true,true,true],...state};
 if(container){renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.PCFSoftShadowMap;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=.95;container.appendChild(renderer.domElement);}
 const mat=(c,r=.7,m=0)=>new T.MeshStandardMaterial({color:c,roughness:r,metalness:m});
 const wood=mat(0xc79c6e),edge=mat(0x9a7049),oak=mat(0xe1be93),white=mat(0xe9e7dc),wall=mat(0xe5dfd1),metal=mat(0x57626a,.34,.45),dark=mat(0x27333c),black=mat(0x24292b),glass=new T.MeshStandardMaterial({color:0x9dcada,roughness:.13,transparent:true,opacity:.35,depthWrite:false});
 const colors=[0x7b9c9e,0xd0a381,0x8b91ad,0xb5ad78], quilts=colors.map(c=>mat(c)), paper=mat(0xf7ebd0), plant=mat(0x587c48), pot=mat(0xc68865);
 let count=0;
 const group=(name,parent=scene,x=0,y=0,z=0)=>{const o=new T.Group();o.name=name;o.position.set(x,y,z);parent.add(o);return o};
 const mesh=(g,geo,m,x,y,z,name='')=>{const o=new T.Mesh(geo,m);o.position.set(x,y,z);o.name=name||'detail-'+(++count);o.castShadow=true;o.receiveShadow=true;g.add(o);return o};
 const box=(g,w,h,d,x,y,z,m,name)=>mesh(g,new T.BoxGeometry(w,h,d),m,x,y,z,name);
 const cyl=(g,r1,r2,h,x,y,z,m,n=16)=>mesh(g,new T.CylinderGeometry(r1,r2,h,n),m,x,y,z);
 const ball=(g,r,x,y,z,m,sx=1,sy=1,sz=1)=>{const a=mesh(g,new T.SphereGeometry(r,12,8),m,x,y,z);a.scale.set(sx,sy,sz);return a};
 const tube=(g,a,b,r,m)=>{const v=new T.Vector3(...a),w=new T.Vector3(...b),delta=w.clone().sub(v);const o=cyl(g,r,r,delta.length(),...v.clone().add(w).multiplyScalar(.5).toArray(),m,10);o.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize());return o};
 const label=(g,txt,w,h,x,y,z,bg='#e7d6b2',fg='#36474a',rot=0)=>{if(typeof document==='undefined')return;const c=document.createElement('canvas');c.width=512;c.height=256;const ctx=c.getContext('2d');ctx.fillStyle=bg;ctx.fillRect(0,0,512,256);ctx.strokeStyle=fg;ctx.lineWidth=6;ctx.strokeRect(12,12,488,232);ctx.fillStyle=fg;ctx.font='bold 46px sans-serif';ctx.textAlign='center';ctx.textBaseline='middle';const lines=txt.split('|');lines.forEach((t,i)=>ctx.fillText(t,256,128+(i-(lines.length-1)/2)*58,460));const tex=new T.CanvasTexture(c);tex.colorSpace=T.SRGBColorSpace;const p=mesh(g,new T.PlaneGeometry(w,h),new T.MeshBasicMaterial({map:tex,side:T.DoubleSide}),x,y,z);p.rotation.y=rot;return p};
 const staticMeshes=[];
 const floor=box(scene,8.1,.16,6.3,0,-.08,0,edge,'Floor base');staticMeshes.push(floor);
 const boards=[0xb99672,0xc9aa86,0xd7b892,0xc4a17b,0xd1b28c].map(c=>mat(c));
 for(let i=0;i<32;i++)for(let j=0;j<4;j++){const z=-2.36+j*1.57;box(scene,.248,.025,1.563,-3.875+i*.25,.013,z,boards[(i*13+j*7)%5]);}
 const back=group('North wall');box(back,8.1,.68,.18,0,.34,-3.15,wall);box(back,8.1,.52,.18,0,2.94,-3.15,wall);
 for(const x of [-3.56,0,3.56])box(back,x===0?.42:1.0,2.18,.18,x,1.77,-3.15,wall);
 box(back,8.1,.11,.09,0,.075,-3.02,white);
 const left=box(scene,.17,3.2,6.3,-4.05,1.6,0,wall,'West wall');staticMeshes.push(left);
 box(scene,.09,.12,6.3,-3.92,.07,0,white);
 const ceilingBeam=box(scene,8.1,.17,.20,0,3.18,-3.02,white);
 const curtains=[];
 for(const x of [-1.86,1.86]){
  const win=group('Window',scene,x,1.75,-3.04);
  box(win,2.68,.12,.24,0,-1.0,0,white);box(win,2.56,.11,.15,0,.91,0,white);for(const a of [-1.29,0,1.29])box(win,.09,1.9,.16,a,0,0,white);
  box(win,2.51,.055,.15,0,0,0,white);box(win,2.47,1.78,.02,0,0,-.04,glass);
  box(win,2.6,.06,.05,0,1.04,.12,metal);
  const curtain=group('Curtain',win,0,.03,.15);
  for(const side of [-1,1]){const panel=group('Curtain panel',curtain,side*1.06,0,0);for(let j=0;j<12;j++){const fold=box(panel,.055,2.02,.09,(j-5.5)*.052,0,Math.sin(j*1.7)*.028,mat(0xe1cdb0));fold.receiveShadow=false;}curtains.push({panel,side});}
 }
 const lampGlow=mat(0xffe7b1,.25);lampGlow.emissive=new T.Color(0xffda89);lampGlow.emissiveIntensity=.7;
 const sun=new T.DirectionalLight(0xffecd0,3.2);sun.position.set(1,5,-5);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);sun.shadow.camera.left=-6;sun.shadow.camera.right=6;sun.shadow.camera.top=6;sun.shadow.camera.bottom=-6;sun.shadow.bias=-.0002;sun.shadow.normalBias=.035;scene.add(sun);
 const hemi=new T.HemisphereLight(0xeaf5ff,0xc9a98a,1.7);scene.add(hemi);
 const fill=new T.DirectionalLight(0xcfe3ff,1.2);fill.position.set(5,5,6);scene.add(fill);
 const ceiling=group('Ceiling fixtures');const topLight=new T.PointLight(0xffe4b5,17,10,2);topLight.position.set(0,3.05,0);scene.add(topLight);
 for(const z of [-1.56,1.5]){box(ceiling,1.24,.07,.23,0,3.08,z,metal);box(ceiling,1.12,.035,.19,0,3.029,z,lampGlow);}
 function book(g,x,y,z,c,w=.26,h=.34,d=.045){box(g,w,h,d,x,y,z,mat(c));box(g,w-.025,h-.035,d+.003,x,y,z,paper);box(g,.035,h,d+.008,x-w/2+.017,y,z,mat(c));}
 function mug(g,x,y,z,c){const m=mat(c);cyl(g,.075,.065,.15,x,y+.075,z,m);cyl(g,.061,.061,.007,x,y+.147,z,mat(0x634c37));const h=mesh(g,new T.TorusGeometry(.049,.012,8,16),m,x+.081,y+.08,z);h.rotation.y=0;}
 function plantAt(g,x,y,z){cyl(g,.12,.085,.17,x,y+.085,z,pot);for(let i=0;i<8;i++){const a=i*2.4;const o=ball(g,.13,x+Math.cos(a)*.09,y+.24+i*.012,z+Math.sin(a)*.09,plant,.44,1.2,.6);o.rotation.z=Math.sin(a)*.55;}}
 const drawers=[], lamps=[], beds=[];
 for(let i=0;i<4;i++){
  const side=i<2?-1:1,z=i%2===0?-1.55:1.02;
  const unit=group('Bed '+(i+1)+' / Study station',scene,side*3.01,0,z);unit.rotation.y=side===-1?Math.PI/2:-Math.PI/2;
  beds.push(unit); const quilt=quilts[i], post=wood;
  // 2.25 x 1.10 loft bed with guard rails, ladder and suspended workstation.
  for(const a of [-1.07,1.07])for(const b of [-.53,.53])box(unit,.085,2.68,.085,a,1.34,b,post,'Bed post');
  box(unit,2.24,.13,1.14,0,1.98,0,edge,'Bed frame');
  box(unit,2.1,.22,1.01,0,2.16,0,white,'Mattress');
  box(unit,1.50,.13,.97,.24,2.32,0,quilt,'Duvet');
  for(let j=0;j<9;j++)box(unit,.012,.012,.95,-.44+j*.17,2.391,0,mat(new T.Color(colors[i]).multiplyScalar(.80).getHex()));
  ball(unit,.23,-.74,2.35,0,paper,1.05,.42,1.8);
  box(unit,.32,.055,.93,.84,2.40,0,mat(0xede1ce));
  for(const h of [2.46,2.65]){box(unit,2.19,.052,.055,0,h,-.53,post);box(unit,1.64,.052,.055,-.20,h,.53,post);}
  for(const a of [-1.07,1.07])for(const h of [2.46,2.65])box(unit,.055,.055,1.08,a,h,0,post);
  for(const a of [-1.02,-.65])box(unit,.055,2.03,.055,a,1.02,.66,metal,'Ladder rail');
  for(let j=0;j<7;j++)box(unit,.40,.043,.065,-.835,.32+j*.265,.66,metal,'Ladder step');
  // desk, storage, drawers and bookshelf
  box(unit,1.91,.07,.63,.05,.78,-.17,oak,'Desktop');
  box(unit,.07,.77,.61,-.89,.39,-.17,wood);box(unit,.07,.77,.61,1.0,.39,-.17,wood);
  box(unit,1.89,.04,.30,.05,1.31,-.35,oak,'Shelf');box(unit,1.89,.04,.30,.05,1.62,-.35,oak);
  box(unit,1.89,.65,.045,.05,1.22,-.51,wood);
  for(let j=0;j<7;j++){const bc=[0x927f62,0x637e8a,0xc17f66,0x6e8472,0x4e565e][(j+i)%5];book(unit,-.7+j*.10,1.47,-.32,bc,.085,.26+(j%3)*.036,.20);}
  for(let j=0;j<4;j++)book(unit,.43+j*.085,1.79,-.34,colors[(j+i)%4],.075,.28,.18);
  const drawer=group('Desk drawer',unit,.70,.58,-.17);box(drawer,.51,.31,.57,0,0,0,wood);box(drawer,.53,.15,.045,0,.09,.30,oak);box(drawer,.16,.028,.045,0,.09,.34,metal);box(unit,.54,.43,.58,.70,.30,-.17,wood);box(unit,.17,.027,.04,.70,.33,.15,metal);drawers.push(drawer);
  // laptop, keyboard, notebook, mouse, mug, lamp, pins
  box(unit,.50,.028,.32,-.16,.84,-.16,metal,'Laptop base');const scr=box(unit,.50,.32,.025,-.16,1.005,-.31,black,'Laptop screen');scr.rotation.x=-.13;
  const screen=mat(0x5b8d9c);screen.emissive=new T.Color(0x5b8d9c);screen.emissiveIntensity=.25;const sp=box(unit,.45,.273,.006,-.16,1.006,-.294,screen);sp.rotation.x=-.13;
  for(let row=0;row<4;row++)for(let k=0;k<10;k++)box(unit,.034,.007,.032,-.34+k*.038,.858,-.25+row*.043,black);
  box(unit,.21,.025,.30,.35,.835,.02,paper);for(let j=0;j<5;j++)box(unit,.17,.002,.005,.35,.849,-.065+j*.035,metal);
  mug(unit,-.62,.82,-.11,colors[i]);ball(unit,.044,.17,.85,.01,dark,1,.5,1.45);
  const lamp=group('Desk lamp',unit,.80,.82,-.35);cyl(lamp,.10,.10,.035,0,.018,0,metal);tube(lamp,[0,.03,0],[0,.34,0],.016,metal);tube(lamp,[0,.34,0],[-.14,.46,.08],.016,metal);const shade=cyl(lamp,.055,.105,.09,-.14,.43,.08,mat(0xf5ede1));shade.rotation.z=-.3;const lux=new T.PointLight(0xffdeb0,1.5,1.8,2);lux.position.set(-.14,.36,.08);lamp.add(lux);lamps.push({lamp,lux});
  plantAt(unit,-.83,1.64,-.35);
  const chair=group('Chair '+(i+1),unit,.07,0,.48);box(chair,.43,.065,.43,0,.45,0,quilt);box(chair,.43,.42,.065,0,.71,.19,quilt);for(const a of [-.17,.17])for(const b of [-.17,.17])box(chair,.035,.45,.035,a,.225,b,metal);
  label(unit,'ROOM 0'+(i+1)+'|STUDY STATION',.50,.25,-.52,1.08,-.478,'#ead6bb','#59615e');
  const bag=group('Backpack',unit,-.77,.30,.28);ball(bag,.19,0,0,0,quilt,.92,1.45,.60);box(bag,.21,.16,.065,0,-.04,.10,metal);tube(bag,[-.08,.22,0],[.08,.22,0],.018,metal);
  // Personal desk details: power strip, stationery, calendar and wastebasket.
  box(unit,.25,.035,.07,.41,.836,-.43,white);for(let k=0;k<3;k++)box(unit,.037,.004,.04,.34+k*.065,.857,-.43,dark);
  const pencil=cyl(unit,.048,.044,.103,.53,.87,-.27,mat(colors[(i+1)%4]));for(let j=0;j<4;j++){const pen=cyl(unit,.008,.008,.17,.51+j*.013,.95,-.27,mat(colors[j]));pen.rotation.z=(j-1.5)*.10;}
  label(unit,'WEEK '+(i+1)+'|MON TUE WED',.29,.22,-.62,1.09,-.485,'#f5ead3','#596360');
  cyl(unit,.12,.09,.29,-.71,.145,.36,mat(0x83918e));cyl(unit,.10,.10,.008,-.71,.291,.36,black);
  // folded towels and shoes
  for(let j=0;j<2;j++)box(unit,.38,.055,.27,.66,1.35+j*.055,-.33,j?paper:quilt);
  for(const a of [-.08,.08])ball(unit,.10,.62+a,.09,.43,black,.7,.48,1.25);
 }
 // rear storage, common rug and small coffee table
 const rug=group('Woven central rug');box(rug,2.9,.025,3.35,0,.035,.35,mat(0xb4a995));for(let j=0;j<13;j++)box(rug,2.9,.005,.018,0,.05,-1.27+j*.265,mat(j%2?0xe3d8c5:0x8e9a93));for(let j=0;j<35;j++)for(const z of [-1.36,2.07])box(rug,.03,.016,.11,-1.40+j*.082,.043,z,white);
 const table=group('Shared coffee table',scene,0,0,-.30);
 box(table,1.10,.08,.62,0,.53,0,oak);for(const x of [-.46,.46])for(const z of [-.23,.23])box(table,.055,.49,.055,x,.245,z,wood);
 box(table,.36,.035,.25,-.20,.59,0,mat(0x6e8472));box(table,.31,.012,.23,-.20,.615,0,paper);mug(table,.31,.575,.09,0xb67455);
 for(const x of [-.60,.60]){const s=group('Ottoman',scene,x,0,.48);cyl(s,.25,.26,.31,0,.16,0,mat(0xcbbcaa));cyl(s,.255,.255,.07,0,.35,0,mat(0x8b9b93));}
 const closet=group('Shared wardrobe',scene,0,0,-2.57);
 box(closet,1.58,2.05,.78,0,1.025,0,wood);for(const x of [-.40,.40]){box(closet,.76,1.96,.055,x,1.04,.415,oak);box(closet,.035,.28,.04,x+(x<0?.29:-.29),1.15,.47,metal);}box(closet,1.52,.07,.73,0,2.10,0,edge);for(let j=0;j<3;j++)box(closet,.42,.21,.35,-.50+j*.49,2.22,0,mat(colors[j]));
 // entry corner, shoe cabinet, hooks and mirror
 const entry=group('Entrance',scene,0,0,3.0);box(entry,.16,2.55,.19,-1.0,1.275,0,edge);box(entry,.16,2.55,.19,.98,1.275,0,edge);box(entry,2.14,.14,.19,0,2.55,0,edge);
 const door=group('Door hinge',entry,-.92,0,0);box(door,1.75,2.38,.065,.875,1.19,0,wood);box(door,1.57,1.93,.025,.875,1.19,-.035,oak);cyl(door,.045,.045,.10,1.58,1.06,-.08,metal).rotation.x=Math.PI/2;door.visible=true;
 // keep the entry in cutaway foreground at left edge when camera is outside
 entry.position.set(-3.93,0,2.4);entry.rotation.y=Math.PI/2;entry.scale.set(.63,1,.9);
 const shoe=group('Shoe rack',scene,0,0,2.58);for(let j=0;j<3;j++)box(shoe,1.15,.04,.40,0,.08+j*.27,0,wood);for(const x of [-.58,.58])box(shoe,.06,.68,.43,x,.34,0,oak);for(let j=0;j<3;j++)for(let k=0;k<4;k++)ball(shoe,.09,-.4+k*.26,.16+j*.27,0,mat(colors[(k+j)%4]),.72,.43,1.4);
 plantAt(scene,1.22,0,2.6);
 // Laundry basket and a shared wall clock.
 const laundry=group('Laundry hamper',scene,1.2,0,-2.48);cyl(laundry,.24,.19,.47,0,.235,0,mat(0xd6c1a3));for(let j=0;j<20;j++){const a=j*Math.PI/10;box(laundry,.021,.37,.021,Math.cos(a)*.223,.27,Math.sin(a)*.223,edge);}
 ball(laundry,.19,0,.48,0,mat(0x8b91ad),1,.38,.9);ball(laundry,.12,.08,.49,.04,white,1,.45,.9);
 const clock=group('Wall clock',scene,0,2.74,-3.015);const disk=cyl(clock,.19,.19,.04,0,0,0,edge);disk.rotation.x=Math.PI/2;const face=cyl(clock,.165,.165,.05,0,0,.016,white);face.rotation.x=Math.PI/2;
 for(let j=0;j<12;j++){const a=j*Math.PI/6;const tick=box(clock,.012,.022,.009,Math.sin(a)*.138,Math.cos(a)*.138,.047,metal);tick.rotation.z=-a;}
 tube(clock,[0,0,.049],[.06,.07,.049],.008,black);tube(clock,[0,0,.049],[-.09,.025,.049],.006,black);
 // wall art and notice board on west wall facing into room
 label(scene,'CAMPUS LIFE|MAKE TODAY COUNT',.80,.42,-3.94,2.86,-.05,'#e9c99e','#37474b',Math.PI/2);
 label(scene,'DORM 407|QUIET HOURS 23:00',.75,.36,-3.94,2.72,2.55,'#b4c3bd','#37474b',Math.PI/2);
 // approachable camera
 let yaw=.66,pitch=.68,dist=16.4;const look=new T.Vector3(0,.95,0);
 const cam=()=>{camera.position.set(look.x+dist*Math.sin(yaw)*Math.cos(pitch),look.y+dist*Math.sin(pitch),look.z+dist*Math.cos(yaw)*Math.cos(pitch));camera.lookAt(look);};cam();
 const resize=()=>{if(container){const w=container.clientWidth||1000,h=container.clientHeight||700;renderer.setSize(w,h);camera.aspect=w/h;camera.updateProjectionMatrix();}};
 const ro=container&&new ResizeObserver(resize);ro?.observe(container);resize();
 let drag=null;const el=renderer.domElement;
 const down=e=>{drag=[e.clientX,e.clientY];el.setPointerCapture?.(e.pointerId);};
 const move=e=>{if(!drag)return;yaw-=(e.clientX-drag[0])*.006;pitch=Math.max(.18,Math.min(1.35,pitch+(e.clientY-drag[1])*.006));drag=[e.clientX,e.clientY];cam();};
 const up=()=>{drag=null};const wheel=e=>{e.preventDefault();dist=Math.max(5,Math.min(24,dist+e.deltaY*.012));cam();};
 if(el){el.style.touchAction='none';el.addEventListener('pointerdown',down);el.addEventListener('pointermove',move);el.addEventListener('pointerup',up);el.addEventListener('pointercancel',up);el.addEventListener('wheel',wheel,{passive:false});}
 const apply=()=>{sun.intensity=settings.night?.08:2.4;hemi.intensity=settings.night?.6:1.35;fill.intensity=settings.night?.35:.85;topLight.intensity=settings.night?25:6;scene.background.set(settings.night?0x263040:0xf1ede5);for(const {panel,side} of curtains){panel.position.x=side*(settings.curtains?.61:1.06);panel.scale.x=settings.curtains?2.12:1;}door.rotation.y=settings.door?-1.45:0;drawers.forEach((d,i)=>d.position.z=settings.drawers[i]?.10:-.17);lamps.forEach(({lux},i)=>lux.intensity=settings.lamps[i]?1.8:0);};apply();
 const toggle=(api,id,name,description,get,set)=>{api.registerAction({target:id,name,description,parameters:{type:'object',properties:{enabled:{type:'boolean'}},required:['enabled'],additionalProperties:false},execute({enabled}){set(enabled);apply();return{enabled};},verify({after,args}){return{verified:after.enabled===args.enabled};}})};
 return {scene,camera,renderer,staticMeshes,setup({scene:api}){
 api.registerEntity({id:'room',label:'407 四人宿舍',object:scene,read:()=>({night:settings.night,occupants:4,meshCount:count})});
 api.registerEntity({id:'lighting',label:'日夜照明',object:ceiling,read:()=>({enabled:settings.night})});toggle(api,'lighting','set_night','切换夜间照明',()=>settings.night,v=>settings.night=v);
 api.registerEntity({id:'window',label:'双窗窗帘',object:curtains[0].panel,read:()=>({enabled:settings.curtains})});toggle(api,'window','set_closed','拉上或打开窗帘',()=>settings.curtains,v=>settings.curtains=v);
 api.registerEntity({id:'door',label:'宿舍门',object:door,read:()=>({enabled:settings.door})});toggle(api,'door','set_open','开关宿舍门',()=>settings.door,v=>settings.door=v);
 for(let i=0;i<4;i++){api.registerEntity({id:'bed_'+(i+1),label:'床位 '+(i+1),object:beds[i],read:()=>({occupant:i+1})});api.registerEntity({id:'drawer_'+(i+1),label:'抽屉 '+(i+1),object:drawers[i],read:()=>({enabled:settings.drawers[i]})});toggle(api,'drawer_'+(i+1),'set_open','开关书桌抽屉',()=>settings.drawers[i],v=>settings.drawers[i]=v);api.registerEntity({id:'lamp_'+(i+1),label:'台灯 '+(i+1),object:lamps[i].lamp,read:()=>({enabled:settings.lamps[i]})});toggle(api,'lamp_'+(i+1),'set_on','开关台灯',()=>settings.lamps[i],v=>settings.lamps[i]=v);}
 },serialize(){return JSON.parse(JSON.stringify(settings));},restore(saved){if(saved)Object.assign(settings,saved);apply();},dispose(){ro?.disconnect();if(el){el.removeEventListener('pointerdown',down);el.removeEventListener('pointermove',move);el.removeEventListener('pointerup',up);el.removeEventListener('pointercancel',up);el.removeEventListener('wheel',wheel);}const materials=new Set(),geometries=new Set();scene.traverse(o=>{if(o.geometry)geometries.add(o.geometry);if(o.material)materials.add(o.material);});geometries.forEach(g=>g.dispose());materials.forEach(m=>{m.map?.dispose();m.dispose();});renderer.dispose();}};
}
