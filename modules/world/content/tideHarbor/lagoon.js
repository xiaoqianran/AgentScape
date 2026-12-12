import * as T from 'three';
import {PI,sin,cos,wood,gold,red,ivory} from './model.js';

export function lagoon(m, animate) {
  const {root,group,rock,tube,random,beam,box}=m;
  const clock={value:0};
  const water=new T.Mesh(new T.PlaneGeometry(190,190,190,190),new T.ShaderMaterial({
    transparent:true,depthWrite:false,side:T.DoubleSide,uniforms:{time:clock},
    vertexShader:`
      uniform float time;
      varying vec3 p;
      void main(){
        p=(modelMatrix*vec4(position,1.)).xyz;
        p.y+=.055*sin(p.x*1.5+time*1.8)+.045*cos(p.z*1.1+time);
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec3 p;
      uniform float time;
      float hash(vec2 v){return fract(sin(dot(v,vec2(37.13,83.71)))*13871.67);}
      float waves(vec2 q){
        return sin(q.x*1.8+q.y*5.+time)+cos(q.x*3.-q.y*7.+time*1.3)+sin(q.y*12.+sin(q.x*3.+time)-time*1.6);
      }
      float deck(vec2 v,vec2 halfSize){vec2 d=abs(v)-halfSize;return length(max(d,0.))+min(max(d.x,d.y),0.);}
      void main(){
        vec2 q=p.xz;
        float ripple=waves(q);
        float dist=length(q);
        float depth=smoothstep(4.,29.,dist+2.*sin(q.x*.45)+ripple*.23);
        float shade=min(deck(q-vec2(0,3),vec2(11,1.5)),deck(q-vec2(0,7),vec2(1.6,4)));
        shade=min(shade,deck(vec2(abs(q.x)-8.,q.y+1.5),vec2(3.,3.)));
        shade=min(shade,deck(q+vec2(0,6),vec2(3.,3.)));
        shade=min(shade,deck(q+vec2(0,1),vec2(1.3,2.5)));
        shade=min(shade,deck(q+vec2(0,4),vec2(7.,1.)));
        float foam=shade+.09*ripple;
        vec3 sea=mix(vec3(.018,.72,.62),vec3(.009,.19,.47),depth);
        sea*=.8+.12*sin(q.x*.7+sin(q.y))+.052*ripple;
        sea*=.53+.47*smoothstep(-.3,1.4,foam);
        sea+=vec3(.4,.75,.72)*(1.-smoothstep(.01,.085,abs(foam-.23)))*smoothstep(-.9,1.,ripple);
        float shine=smoothstep(2.23,2.68,ripple+hash(floor(q*vec2(4.,14.)))*.36);
        sea+=vec3(1.1,1.2,1.1)*shine;
        sea=mix(sea,vec3(.59,.88,.98),smoothstep(35.,80.,dist));
        gl_FragColor=gl_FrontFacing ? vec4(sea,mix(.64,.99,depth)+shine*.3)
          : vec4(mix(vec3(.01,.29,.38),vec3(.2,.87,.82),.45+ripple*.15)+shine,.93);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  }));
  water.name='潮汐浅海';
  water.rotation.x=-PI/2;
  water.position.y=-.82;
  water.userData.navigationIgnore=true;
  water.raycast=()=>{};
  root.add(water);
  const land=group(root,'环礁与云海');
  // The shallow reef lies beyond the piles, in the path of the shoal.
  for(let i=0;i<20;i++){
    const x=i*.53-5, z=8.3+.97*cos(2*i);
    const y=-3.38+.3*sin(i),h=.37+.54*random();
    const c=[0xff7058,0xe24272,0xffac45,0x9676de][i%4];
    rock(land,0x207979,x,y-.11,z,.58,.49,.54);
    for(let k=-2;k<=2;k++){
      const end=[x+k*.154,y+h*(1.25-.16*Math.abs(k)),z+.18*sin(i*k)];
      beam(land,c,[x,y,z],end,.073);
      for(const s of [-1,1]){
        const tip=[end[0]+s*.086,end[1]+.14+random()*.15,end[2]+.06*s];
        beam(land,c,end,tip,.045);
        rock(land,0xffcf98,...tip,.035,.052,.035);
      }
    }
  }
  const bubbles=group(root,'礁石气泡');
  for(let i=0;i<35;i++){
    const r=.018+random()*.046;
    rock(bubbles,0xabffff,random()*8-4,random()*1.6-3,8+random(),r,r,r);
  }
  animate.push(t=>{bubbles.position.y=.31*sin(t*1.5);});
  box(land,0x79d3b3,0,-3.7,0,160,.1,160);
  for(let i=0;i<32;i++){
    const angle=i*2.4, r=24+random()*23;
    const x=cos(angle)*r,z=sin(angle)*r, h=2+random()**2*13;
    for(let j=0;j<5;j++){
      const px=x+random()*6-3,pz=z+random()*6-3;
      const top=h*(1-j*.16);
      rock(land,j%2?0x46667b:0x517984,px,-1,pz,3,top,3,[0,j,.13]);
      rock(land,j%2?0x52a478:0x378e73,px,top*.78-1,pz,2.6,top*.28,2.7);
    }
    for(let j=0;j<6;j++) rock(land,0xfffcf0,x*1.45+j*2,13+i%6+random()*2,z*1.45,3.8,1+random()*2,2.4);
  }
  for(let i=0;i<80;i++) {
    const x=random()*32-16;
    let z=random()*26-12;
    if(x>-6 && x<1 && z>9)z+=5;
    rock(land,0x33858a,x,-3.1,z,.5+random(),.4+random(),1);
    for(let k=0;k<4;k++) rock(land,i%3?0x158577:0xf08167,x+random()*.6,-2.65,z,.14,random()*.85+.25,.15,[0,0,k*.36-.5]);
  }
  // A small school follows each current; forked tails face away from travel.
  for(let j=0;j<4;j++) {
    const fish=group(root,'礁鱼群');
    for(let i=0;i<10;i++){
      const x=random()*2,z=random()*1.5,y=random()*.42;
      rock(fish,i%2?gold:ivory,x,y,z,.25,.095,.078);
      tube(fish,red,x-.28,y,z,.12,.16,0,3,[0,0,-PI/2]);
    }
    animate.push(t=>{
      const a=t*.36+j*PI/2;
      fish.position.set(7*cos(a),-1.81+.09*sin(3*a),6+3*sin(a));
      fish.rotation.y=Math.atan2(-4*cos(a),-7*sin(a));
    });
  }
  for(let i=0;i<7;i++){
    const bird=group(root,'海鸥');
    for(const s of [-1,1]){
      beam(bird,ivory,[0,0,0],[0,.14,s*.31],.08);
      beam(bird,0x365063,[0,.14,s*.31],[.09,.02,s*.52],.055);
    }
    animate.push(t=>{
      const a=t*.18+i*.3;
      bird.position.set(12*cos(a),7+i*.42+sin(a*4),9*sin(a));
      bird.rotation.set(.25*sin(t*3+i),-a+PI/2,.1);
    });
  }
  animate.push(t=>{clock.value=t;});
  return water;
}

export function palm(m,g,x,y,z,h,lean) {
  const {rock,tube,random}=m;
  for(let i=0;i<12;i++){
    const t=i/12;
    tube(g,i%2?wood:0xb07040,x+lean*t*t,y+h*t,z,.16-t*.07,h/10,.135-t*.06,9,[0,0,-2*t*lean/h]);
  }
  const cx=x+lean,cy=y+h-.22;
  for(let j=0;j<12;j++){
    const a=j*2.4,l=1.45+random()*.8;
    for(let k=0;k<6;k++){
      const t=(k+.5)/6;
      const elevation=1.1+(j%3)*.42;
      const v=elevation*t-2*t*t;
      rock(g,[0x287945,0x70af37,0x379553][j%3],cx+cos(a)*l*t,cy+v,z-sin(a)*l*t,
        l*.17,.055,.34*sin(t*PI)+.05,[0,a,Math.atan2(elevation-4*t,l)]);
    }
  }
  for(let i=0;i<4;i++)rock(g,0x82552f,cx+cos(i*2)*.19,cy-.23,z+sin(i*2)*.19,.15,.19,.15);
}
