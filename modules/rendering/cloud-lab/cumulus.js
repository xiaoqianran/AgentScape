// Adapted from Cloud Lab forms.mjs by Lovis Odin (MIT, see LICENSE).
// https://github.com/lovisdotio/cloud-lab/tree/ca81df11147cdfc32b9a65cac83fc8c7dc6e5ba3/engine
export function generator(seed) {
  let n=seed>>>0;
  return ()=>{
    n=(n+0x6D2B79F5)>>>0;
    let v=Math.imul(n^(n>>>15),1|n);
    v^=v+Math.imul(v^(v>>>7),61|v);
    return ((v^(v>>>14))>>>0)/4294967296;
  };
}

export const grid=[112,80,112];
// Splat ellipsoidal distance fields into a coarse scaffold once per seed.
// The edge width is expressed in km so that tiny lobes can break into mist.
function scaffold({span,center}){
  const [nx,ny,nz]=grid;
  const data=new Uint8Array(nx*ny*nz);
  const [sx,sy,sz]=span.map((s,i)=>grid[i]/s);
  function puff(x,y,z,rx,ry,rz,k=.095){
    const r=Math.min(rx,ry,rz);
    const gain=127.5/.84, rel=1+Math.min(.86,.49/r);
    const cx=x*sx+nx*.5-.5,cy=(y-center)*sy+ny*.5-.5,cz=z*sz+nz*.5-.5;
    const ax=rx*sx,ay=ry*sy,az=rz*sz;
    const x0=Math.max(0,Math.floor(cx-ax*rel)),x1=Math.min(nx,Math.ceil(cx+ax*rel)+1);
    const y0=Math.max(0,Math.floor(cy-ay*rel)),y1=Math.min(ny,Math.ceil(cy+ay*rel)+1);
    const z0=Math.max(0,Math.floor(cz-az*rel)),z1=Math.min(nz,Math.ceil(cz+az*rel)+1);
    const width=k*gain;
    for(let l=z0;l<z1;l++){
      const dz=((l-cz)/az)**2;
      for(let j=y0;j<y1;j++){
        const d=dz+((j-cy)/ay)**2;
        if(d>rel*rel)continue;
        let i=(l*ny+j)*nx+x0;
        for(let m=x0;m<x1;m++,i++){
          const dist=(d+((m-cx)/ax)**2);
          if(dist>rel*rel)continue;
          const v=127.5+gain*r*(1-Math.sqrt(dist));
          const b=data[i];
          const t=Math.max(0,width-Math.abs(b-v));
          data[i]=Math.min(255,Math.max(v,b)+.25*t*t/width+.5);
        }
      }
    }
  }
  return {data,puff};
}
function cumulus({puff,rand,jitter}){
  const tilt=jitter(.17);
  const crown=jitter(.42);
  function head(x,y,z,r,h,d,n){
    puff(x,y,z,r,h,d);
    for(let i=0;i<n;i++){
      const a=rand()*Math.PI*2, v=rand()*1.44-.52, u=Math.sqrt(1-v*v);
      const size=.19+rand()*.34;
      const spread=1-size*.67+rand()*.23;
      const b=r*size;
      puff(x+r*spread*u*Math.cos(a),y+h*v*spread,z+d*u*Math.sin(a)*spread,
            b,b*(.78+rand()*.51),b*(.84+rand()*.3),.063);
    }
  }
  // Low horizontal shelf, then a series of updrafts of unequal age.
  puff(0,.48,.05,2.9,.63,1.63);
  for(let i=0;i<23;i++){
    const x=jitter(3.12), r=.38+rand()*.65;
    const z=jitter(1.35)*Math.sqrt(1-(x/3.5)**2);
    puff(x,.32+rand()*.28,z,r*1.33,.36+r*.25,r*.96);
  }
  for(const [x,y,z,r,h,d,n] of [
    [-2.47,.84,.07,.83,.68,.83,13],[-1.84,1.27,.35,.85,.84,.89,12],
    [-1.25,1.18,-.61,.77,.90,.83,13],[-.72,1.87,.11,1.16,1.46,1.15,19],
    [-.58,3,.22,1.02,1.12,.97,18],[.47,1.85,.43,1.27,1.54,1.34,18],
    [.75,2.78,.53,.86,.91,.98,15],[.17,1.21,-1.03,1.03,1.14,.89,17],
    [1.51,1.5,-.44,1.06,1.11,.96,17],[2.3,1,.3,.88,.89,.72,14],
    [3.1,.6,.25,.62,.48,.57,8]
  ]){
    const s=1+jitter(.135);
    head(x+jitter(.23)+tilt*y,y+jitter(.15)+crown*Math.max(0,y-1)*.5,z+jitter(.26),r*s,h*s,d*s,n);
  }
  for(let i=0;i<26;i++){
    const a=rand()*Math.PI*2;
    const b=.16+.43*rand();
    puff(3.57*Math.cos(a)+jitter(.46),rand()*.76,1.92*Math.sin(a)+jitter(.32),b,.47*b,b*.7);
  }
}

export function buildCumulus(seed){
  const rand=generator(seed),jitter=amount=>(2*rand()-1)*amount;
  const {data,puff}=scaffold({span:[11.6,7.5,11.6],center:2});
  rand();rand();rand();
  cumulus({puff,rand,jitter});
  return data;
}
