import * as T from 'three';
import {PI,cos,sin,wood,dark,honey,ivory,red,jade,glass,gold} from './model.js';

export function docks(m,solid) {
  const {group,root,box,tube,random,beam,rope}=m;
  const g=group(root,'榫接木栈道');
  function pier(x,z,w,d,along=false) {
    solid(x,-.16,z,w,.32,d);
    box(g,dark,x,-.22,z,w,.25,d);
    const n=Math.ceil((along?w:d)/.31);
    const pitch=(along?w:d)/n;
    for(let i=0;i<n;i++){
      const p=(i-(n-1)/2)*pitch;
      const c=new T.Color(0xd59152).multiplyScalar(.77+random()*.44);
      box(g,c,x+(along?p:0),-.07,z+(along?0:p),along?pitch-.012:w,.14,along?d:pitch-.012);
      for(const s of [-1,1])tube(g,wood,x+(along?p:s*(w/2-.15)),.003,z+(along?s*(d/2-.15):p),.023,.01,.023,6);
    }
    for(const s of [-1,1]){
      const length=along?w:d;
      const count=Math.ceil(length/2);
      for(let i=0;i<=count;i++){
        const p=(length-.32)*(i/count-.5);
        const a=x+(along?p:s*(w/2-.16)),b=z+(along?s*(d/2-.16):p);
        tube(g,wood,a,-1.62,b,.126,3.22);
        tube(g,dark,a,-.47,b,.14,.1);
        if(i<count)beam(g,wood,[a,-1.2,b],[a+(along?1:0),-.25,b+(along?0:1)],.1);
      }
    }
  }
  pier(2,3,18,3,true);
  pier(-9,3,4,3,true);
  pier(0,7.75,3.2,6.5);
  pier(0,-.75,2.6,4.5);
  pier(0,-6,6,6);
  for(const s of [-1,1])pier(s*4,-4,2,2,true);
  pier(8,-1.75,6,6.5);
  pier(-8,-2.25,6,5.5);
  pier(-6,1,2,1);
  for(const s of [-1,1]){
    for(let i=0;i<4;i++){
      const z=4.9+i*1.95,x=s*1.46;
      tube(g,wood,x,-.7,z,.12,2.85);
      tube(g,honey,x,.73,z,.134,.06);
      for(let k=0;k<3;k++)tube(g,ivory,x,.47+k*.05,z,.133,.036);
      if(i)rope(g,ivory,[x,.51,z-1.95],[x,.51,z],.25,.044);
      solid(x,.36,z,.23,.72,.23);
    }
  }
  for(const x of [-6.65,-3,3,7,10.7]) {
    tube(g,wood,x,1.74,4.28,.072,3.5);
    tube(g,gold,x,3.53,4.28,.12,.15);
    solid(x,1.74,4.28,.14,3.48,.14);
  }
  const poles=[-6.65,-3,3,7,10.7];
  for(let i=1;i<poles.length;i++){
    const a=poles[i-1],b=poles[i];
    rope(g,dark,[a,3.42,4.28],[b,3.42,4.28],.5);
    for(let j=1;j<10;j++){
      const t=j/10;
      tube(g,[red,ivory,jade,gold][(j+i)%4],a+(b-a)*t,3.21-2*t*(1-t),4.28,.01,.41,.2,3,[0,.48,.07]);
    }
  }
  return g;
}

export function boat(m,x,z,yaw,scale,color,animate) {
  const {group,root,draw,beam,box,tube,rope}=m;
  const g=group(root,'逐风帆船',x,-.72,z);
  g.scale.setScalar(scale);
  g.rotation.order='YXZ';
  g.rotation.y=yaw;
  // Hull strakes follow the sheer line and narrow down to a keel.
  const rail=(t,s,k)=>[t*2.65,.46+t*t*.52-k*.28,s*(1-t*t)*(.93-k*.22)];
  for(const s of [-1,1])for(let i=0;i<16;i++){
    const a=i/8-1,b=a+.125;
    for(let k=0;k<4;k++)beam(g,[ivory,color,dark,wood][k],rail(a,s,k),rail(b,s,k),.14,.34);
    beam(g,wood,rail(a,-1,1),rail(a,1,1),.35,.09);
  }
  tube(g,wood,0,2.91,0,.079,5.6);
  beam(g,wood,[-1.7,1,0],[2.1,1,0],.08);
  for(const s of [-1,1]){
    rope(g,dark,[0,5.5,0],[s*2.6,1,0],.1);
    for(let stripe=0;stripe<7;stripe++){
      draw(g,'canvas'+s+':'+stripe,()=>{
        const verts=[];
        function vertex(t,v){
          return [s*(.09+(1-t)*v*(s>0?2.06:1.61)),1.08+t*(s>0?4.33:3.55),.49*sin(v*PI)*(1-t)+.12*sin(t*PI)];
        }
        for(let i=0;i<10;i++){
          const a=i/10,b=a+.1,l=stripe/7,r=(stripe+1)/7;
          verts.push(...vertex(l,a),...vertex(r,a),...vertex(l,b),...vertex(r,a),...vertex(r,b),...vertex(l,b));
        }
        const geometry=new T.BufferGeometry();
        geometry.setAttribute('position',new T.Float32BufferAttribute(verts,3));
        geometry.computeVertexNormals();
        return geometry;
      },stripe%3===1?color:ivory,0,0,0,1,1,1);
    }
  }
  box(g,red,.36,5.58,0,.74,.27,.035);
  animate.push(t=>{g.position.y=-.7+.082*sin(1.42*t+x);g.rotation.x=.052*sin(1.2*t+z);g.rotation.z=.027*cos(t+x);});
}

export function bazaar(m,solid,device,animate) {
  const {root,box,group,tube,rock,beam,random}=m;
  const g=group(root,'珊瑚果市');
  const shade=group(root,'条纹篷布',8,2.66,.05);
  for(const s of [-1,1]){
    tube(g,wood,8+s*1.69,1.35,.1,.07,2.7);
    beam(g,wood,[8+s*1.69,2.68,.1],[8+s*1.69,2.18,1.76],.08);
  }
  for(let i=0;i<13;i++){
    const c=i%2?ivory:red;
    box(shade,c,(i-6)*.3,-.23,.83,.305,.067,1.79,[.29,0,0]);
    tube(shade,c,(i-6)*.3,-.55,1.68,.15,.07,.15,12,[PI/2,0,0]);
  }
  device('canopy','果市遮阳篷',shade,true,undefined,[8,1.52,1.42]);
  animate.push((t,dt,on)=>{shade.scale.z=T.MathUtils.damp(shade.scale.z,on.canopy?1:.09,6,dt);});
  box(g,wood,8,.45,.81,3.6,.89,1.1);
  solid(8,.46,.81,3.6,.92,1.1);
  for(let j=0;j<4;j++){
    const x=6.71+j*.86;
    for(const s of [-1,1]){
      box(g,honey,x,1,.81+s*.47,.81,.26,.05);
      box(g,honey,x+s*.39,1,.81,.05,.26,.96);
    }
    for(let i=0;i<26;i++){
      const y=i<16?1.11:1.28;
      const px=x+(i%4-1.5)*.17,pz=.81+(Math.floor(i%16/4)-1.5)*.19;
      rock(g,[gold,red,0x8bc634,0xa257aa][j],px,y+random()*.045,pz,.108,.116,.1);
      if(i%3===0)rock(g,0x307548,px+.04,y+.14,pz,.066,.045,.04);
    }
  }
  for(const [x,z] of [[-6.52,3.77],[9.92,1.12],[2.39,-5.63],[-2.22,-5.33]]){
    tube(g,honey,x,.47,z,.39,.94,.39,14);
    for(const y of [.09,.72,.91])tube(g,dark,x,y,z,.402,.064,.402,14);
    solid(x,.47,z,.78,.94,.78,true);
  }
}
