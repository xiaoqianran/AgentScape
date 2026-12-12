import * as T from 'three';
import {PI,sin,cos,wood,honey,ivory,dark,jade,red,gold,glass} from './model.js';

export function cottage(m, g, x, z, roof, wall, height) {
  const {box,beam,ring,tube,rock,random}=m;
  const h=height;
  box(g,wall,x,h/2,z,4,h,3.6);
  for(const s of [-1,1]){
    for(const k of [-1,1]) box(g,dark,x+s*2,h/2,z+k*1.8,.18,h+.2,.18);
    for(const y of [.2,h-.18]) box(g,wood,x,y,z,4.22,.18,3.83);
    for(let j=-1;j<=1;j++){
      const p=z+j*1.06;
      box(g,glass,x+s*2.01,1.54,p,.055,1.24,.8);
      for(const k of [-1,0,1]){
        box(g,ivory,x+s*2.07,1.54+k*.59,p,.09,.06,.88);
        box(g,ivory,x+s*2.07,1.54,p+k*.4,.09,1.26,.06);
      }
    }
    // Each shingle overlaps the next row, with a raised timber verge.
    for(let row=0;row<9;row++){
      const t=row/8;
      for(let j=0;j<12;j++) {
        const pigment=new T.Color(roof).multiplyScalar(.74+random()*.48);
        box(g,pigment,x+s*t*2.38,h+1.84-t*1.9,z+(j-5.5)*.385,.46,.12,.376,[0,0,-s*.59]);
      }
    }
    for(const k of [-1,1]) {
      beam(g,dark,[x,h+1.95,z+k*2.34],[x+s*2.55,h-.08,z+k*2.34],.21);
      beam(g,ivory,[x,h+1.92,z+k*2.46],[x+s*2.55,h-.11,z+k*2.46],.065);
    }
    box(g,wood,x+s*2.37,h-.12,z,.22,.24,4.9);
    for(const k of [-1,1]) beam(g,wood,[x+s*1.98,h-.65,z+k*1.68],[x+s*2.38,h,z+k*1.68],.12);
    const wx=x+s*1.29;
    box(g,glass,wx,1.54,z+1.83,1,1.12,.08);
    for(const k of [-1,0,1]){
      box(g,ivory,wx,1.54+k*.55,z+1.89,1.13,.075,.1);
      box(g,ivory,wx+k*.5,1.54,z+1.89,.075,1.17,.1);
    }
    box(g,honey,wx,.88,z+1.98,1.24,.26,.36);
    for(let j=0;j<11;j++) {
      const px=wx+random()-.5, y=1.08+random()*.2;
      rock(g,0x39854b,px,y,z+2,.13,.17,.11);
      rock(g,j%2?0xff5470:gold,px,y+.12,z+2.08,.08,.08,.08);
    }
  }
  for(let i=0;i<15;i++) {
    const d=(i-7)*.26;
    box(g,i%2?honey:wood,x+d,h+.88-Math.abs(d)*.41,z,.26,1.76-Math.abs(d)*.82,3.6);
  }
  for(let i=0;i<7;i++)box(g,i%2?roof:jade,x+(i-3)*.15,1.05,z+1.84,.144,2.1,.11);
  for(const s of [-1,1])box(g,dark,x+s*.57,1.08,z+1.91,.12,2.16,.18);
  rock(g,gold,x+.34,1,z+1.99,.07,.07,.07);
  tube(g,glass,x,h+.63,z+1.83,.42,.09,.42,20,[PI/2,0,0]);
  ring(g,gold,x,h+.63,z+1.91,.43,.065);
  box(g,ivory,x,h+.63,z+1.92,.77,.055,.06);
  box(g,ivory,x,h+.63,z+1.92,.055,.77,.06);
  tube(g,roof,x,h+1.95,z,.16,5,.16,10,[PI/2,0,0]);
  box(g,0xa75a43,x-1.22,h+1.36,z-.73,.58,2,.55);
  box(g,ivory,x-1.22,h+2.36,z-.73,.7,.18,.67);
}

export function lighthouse(m,g,device,animate) {
  const {box,tube,ring,rock,group}=m;
  const z=-6.45;
  for(let i=0;i<6;i++)tube(g,i%2?red:ivory,0,i*1.15+.575,z,1.68-i*.115,1.15,1.68-(i+1)*.115,24);
  for(const [y,r,h,c] of [[.19,1.82,.38,dark],[.47,1.72,.13,honey],[6.9,1.38,.31,dark],[7.1,1.52,.16,gold],[8.85,1.42,.16,dark]])tube(g,c,0,y,z,r,h,r,32);
  for(let i=0;i<24;i++){
    const a=i*PI/12;
    tube(g,dark,1.42*cos(a),7.53,z+1.42*sin(a),.033,.78);
    if(i%3===0) tube(g,dark,cos(a),8,z+sin(a),.064,1.76);
  }
  ring(g,dark,0,7.93,z,1.43,.049,[PI/2,0,0]);
  tube(g,jade,0,9.52,z,1.58,1.24,.18,16);
  tube(g,gold,0,10.39,z,.065,1.27);
  rock(g,gold,0,10.23,z,.21,.25,.21);
  for(const y of [2.92,5.17]){
    const p=z+1.7-y*.1;
    tube(g,glass,0,y,p,.27,.14,.27,20,[PI/2,0,0]);
    ring(g,dark,0,y,p+.07,.29,.06);
    box(g,ivory,0,y,p+.1,.5,.035,.065);
  }
  box(g,dark,0,1,z+1.61,1.13,2,.22);
  for(let i=-3;i<=3;i++)box(g,jade,i*.135,1,z+1.74,.123,1.93,.1);
  const control=group(m.root,'塔门灯控',.81,1.2,-4.74);
  box(control,dark,0,0,0,.32,.44,.21);
  tube(control,gold,0,0,.14,.102,.09,.102,16,[PI/2,0,0]);
  const lamp=group(control,'灯塔透镜',-.81,6.8,z+4.74);
  const bulb=new T.Mesh(new T.SphereGeometry(.61,16,12),new T.MeshBasicMaterial({color:0xffed88}));
  lamp.add(bulb);
  for(let i=-2;i<=2;i++)ring(lamp,gold,0,i*.22,0,.72,.044,[PI/2,0,0]);
  const flare=new T.Mesh(new T.ConeGeometry(1.8,11,24,1,true),new T.MeshBasicMaterial({
    color:0xffdf82,transparent:true,opacity:.102,depthWrite:false,side:T.DoubleSide
  }));
  flare.rotation.z=PI/2; flare.position.x=5.6; flare.raycast=()=>{};
  lamp.add(flare);
  device('beacon','旋转灯塔',control,true,on=>{
    flare.visible=on;
    bulb.material.color.setHex(on?0xffed88:0x496576);
  },[.81,1.2,-4.55]);
  animate.push((t,dt,on)=>{if(on.beacon) lamp.rotation.y+=dt*.68;});
}

export function mill(m,device,animate) {
  const {root,group,beam,box,ring,tube}=m;
  const wheel=group(root,'海潮水轮',-8.86,1.02,.87);
  for(const s of [-1,1]){
    ring(wheel,dark,0,0,s*.42,1.56,.102);
    ring(wheel,honey,0,0,s*.44,1.38,.055);
    for(let i=0;i<8;i++)beam(wheel,wood,[0,0,s*.4],[1.56*cos(i*PI/4),1.56*sin(i*PI/4),s*.4],.135);
  }
  for(let i=0;i<20;i++){
    const a=i*PI/10;
    box(wheel,honey,1.65*cos(a),1.65*sin(a),0,.35,.1,1.08,[0,0,a]);
  }
  tube(wheel,dark,0,0,0,.27,1.7,.27,16,[PI/2,0,0]);
  tube(wheel,gold,0,0,.91,.172,.18,.172,8,[PI/2,0,0]);
  device('wheel','潮汐工坊水轮',wheel,true,undefined,[-8.86,1.02,1.78]);
  animate.push((t,dt,on)=>{if(on.wheel)wheel.rotation.z-=dt*.42;});
}
