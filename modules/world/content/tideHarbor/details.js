import * as T from 'three';
import {PI,sin,cos,wood,honey,ivory,dark,red,gold,glass} from './model.js';

export function details(m,solid,device,animate) {
  const {root,group,box,tube,beam,rock,ring,rope}=m;
  const g=group(root,'港务设施');
  // Winch and wicker creel hanging over the east side of the landing.
  const crane=group(root,'渔获绞盘',1.32,0,6.15);
  solid(1.32,1.22,6.15,.23,2.44,.23);
  box(crane,wood,0,1.24,0,.23,2.48,.23);
  box(crane,wood,.71,2.31,0,2.04,.18,.18);
  beam(crane,honey,[0,1.25,0],[1.1,2.29,0],.13);
  for(const y of [.11,1.42,2.04])box(crane,dark,0,y,0,.27,.12,.27);
  for(const x of [0,1.45])tube(crane,dark,x,2.42,0,.18,.15,.18,16,[PI/2,0,0]);
  ring(crane,gold,0,1.16,.23,.27,.047);
  for(let i=0;i<4;i++)beam(crane,dark,[0,1.16,.23],[cos(i*PI/2)*.33,1.16+sin(i*PI/2)*.33,.23],.05);
  tube(crane,honey,.28,1.16,.32,.05,.24,.05,10,[PI/2,0,0]);
  const net=group(root,'提网鱼篓',2.77,-1.46,6.15);
  const cord=group(root,'吊索',2.77,2.42,6.15);
  tube(cord,dark,0,-.5,0,.023,1);
  for(let i=0;i<5;i++)ring(net,honey,0,i*.135,0,.5,.023,[PI/2,0,0]);
  for(let i=0;i<20;i++){
    const a=i*PI/10, x=.495*cos(a),z=.495*sin(a);
    tube(net,wood,x,.27,z,.014,.54);
    if(i%5===0)beam(net,dark,[x,.54,z],[0,.98,0],.021);
  }
  tube(net,wood,0,0,0,.5,.05);
  for(let i=0;i<7;i++)rock(net,i%2?0x79bcc5:0xf58a5e,.26*cos(i*3),.11+.045*i,.21*sin(i*3),.18,.1,.087,[0,i,0]);
  device('winch','码头绞盘 · 升降鱼篓',crane,false,undefined,[1.04,1.16,6.38]);
  animate.push((t,dt,on)=>{
    net.position.y=T.MathUtils.damp(net.position.y,on.winch ? .69:-1.46,3,dt);
    cord.scale.y=2.42-net.position.y-.98;
  });

  // Paired enamel lanterns and rope-bound freight.
  const lamps=group(root,'港口引航灯');
  const lights=[];
  for(const x of [-3,3]){
    box(lamps,dark,x,3.08,4.28,1,.078,.082);
    for(const s of [-1,1]){
      const px=x+s*.39;
      tube(lamps,dark,px,2.95,4.28,.018,.27);
      for(const y of [2.43,2.83])tube(lamps,dark,px,y,4.28,.17,.08,.12,8);
      const light=new T.Mesh(new T.CylinderGeometry(.126,.126,.36,8),new T.MeshBasicMaterial());
      light.position.set(px,2.63,4.28);
      lights.push(light);
      lamps.add(light);
    }
  }
  const onLight=new T.PointLight(0xff9527,0,6);
  onLight.position.set(2.5,2.51,4);
  lamps.add(onLight);
  device('lamps','引航灯组',lamps,true,on=>{
    onLight.intensity=on?6:0;
    lights.forEach(light=>light.material.color.setHex(on?0xffdb67:glass));
  },[3,1.55,4.18]);
  for(const [x,z] of [[-10.45,3.87],[10.44,-1.02],[2.35,-7.95],[-2.4,-7.7]]){
    solid(x,.41,z,.82,.82,.82);
    box(g,wood,x,.41,z,.82,.82,.82);
    for(const s of [-1,1]){
      box(g,honey,x+s*.37,.41,z,.085,.88,.88);
      box(g,honey,x,.41+s*.37,z,.88,.085,.88);
      beam(g,honey,[x-.35,.08,z+s*.425],[x+.35,.74,z+s*.425],.075);
    }
  }
  for(const [x,y,z] of [[-6.73,1.63,-.41],[9.52,1.58,-.41],[0,1.22,-4.58]]){
    ring(g,red,x,y,z,.334,.092);
    for(let i=0;i<4;i++){
      const a=i*PI/2;
      tube(g,ivory,x+.33*cos(a),y+.33*sin(a),z,.096,.158,.096,10,[0,0,a]);
    }
  }
  // Tide gauge painted on the two harbour posts.
  for(const x of [-1.46,1.46])for(let i=0;i<8;i++)box(g,i%2?ivory:red,x,-i*.102,10.891,.1,.095,.029);
  for(const s of [-1,1]){
    const x=s*1.22;
    box(g,dark,x,1.49,-5.27,.14,2.98,.14);
    tube(g,gold,x,3.02,-5.27,.14,.13);
    rope(g,ivory,[x,2.8,-5.27],[0,3.36,-5.02],.27);
  }
  // Pennant above the light.
  for(let i=0;i<10;i++)box(g,red,.08+i*.109,10.74,-6.45+.09*sin(i*.62),.118,.5-i*.04,.046);
}
