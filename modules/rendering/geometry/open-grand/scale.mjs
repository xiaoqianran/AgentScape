// The grand has individually scaled courses. These are
// geometric construction dimensions in metres, not a tuning table.
// The acoustic scale is also needed on the 2D Soundboard page.
import { lerp, smoothstep, smootherstep } from 'three/src/math/MathUtils.js';

// Nominal winding gaps from the A/B method. These are estimates.
// The string solver and visible jackets share these distances in metres.
export const windingFront=.016,windingBack=.010;

// A0 through E2. Digitized from the visible run of each of the 39
// copper windings in an overhead photograph. Approximate effective bridge
// points rather than the centres of the graphite strips. The first
// speaking length fixes the scale. Plan coordinates in mm, bass negative.
// Front x / front z / speaking edge x / speaking edge z / bridge pitch.
const shortBridge=[
  [365,-676,2351,-369,0],[365,-662,2346,-352,0],[365,-648,2338,-337,0],
  [366,-634,2329,-322,0],[366,-620,2316,-307,0],[367,-605,2302,-293,0],
  [368,-591,2285,-279,0],[370,-577,2270,-265,0],
  [372,-563,2246,-248,11.18],[374,-548,2214,-234,11.12],
  [377,-534,2183,-220,10.96],[381,-519,2147,-208,10.53],
  [386,-505,2111,-195,9.38],
  [389,-492,2073,-183,5.93],[395,-477,2028,-172,6.01],
  [402,-463,1980,-160,6.05],[408,-448,1932,-150,6.03],
  [415,-433,1884,-139,6.04],[422,-418,1832,-130,6.08],
  [433,-403,1768,-123,4.82]
];
const low=shortBridge.map(([,,x,z],i)=>[i,x*.001,z*.001]);
// Keybed to bottom of the speaking wire near the strike. With the
// 31 mm plate offset this puts the bass around 8 inches, the tenor
// around 7 5/8. Keep the high bridge and let the bass climb away from
// the agraffes.
export const bassFrontY=.849;
export const pinLevel=bass=>bass?bassFrontY-.014:.832;
const bassHeight=.8727;
const formerRise=bassHeight-.871;
const xBass=low[0][1]-Math.sqrt(2.01**2-(low[0][2]-shortBridge[0][1]*.001)**2-formerRise**2);
// Keep every speaking length, also for the two outer wires in a
// fanned unison. Take the small correction at the front bearing alone.
const shorten=shortBridge.map(([x,,bx],i)=>{
  const span=bx*.001-(i?x*.001:xBass);
  return span-Math.sqrt(span**2+formerRise**2-(bassHeight-bassFrontY)**2);
});
const high=[[20,-.489],[24,-.408],[31,-.249],[36,-.152],[40,-.069],
  [46,.027],[51,.112],[52,.129],[53,.156],[61,.278],[70,.414],
  [71,.439],[82,.594],[87,.667]];
// Anchors from Sanderson's concert grand measurements in Laurence,
// Fig. 6/2. No measurements below key 28 there. Estimate the bottom of
// the long bridge from the plan. Preserve the short scale at C-sharp 5.
const lengths=[[21,1801],[24,1541],[28,1254],[32,997],[35,831],[40,625],
  [45,470],[49,369],[52,310],[53,292],[54,309],[58,254],[62,207],
  [66,168],[70,136],[71,129],[73,118],[78,89],[82,68],[85,59],[88,51]];
const interpolate=(table,key,col=1,log=false)=>{
  const j=table.findIndex(p=>p[0]>=key);
  if(j<0||key<table[0][0])throw Error('Key outside the scale');
  if(!j)return table[0][col];
  const a=table[j-1],b=table[j],t=(key-a[0])/(b[0]-a[0]);
  return log?a[col]*(b[col]/a[col])**t:lerp(a[col],b[col],t);
};
// Twelve gauges from a service chart, starting at C8.
// Steel wire diameters in mm. Diameters of the wound strings are estimates.
const plain=[[4,.800],[4,.825],[4,.850],[5,.875],[8,.900],[6,.925],
  [6,.950],[8,.975],[6,1.025],[7,1.075],[6,1.125],[4,1.175]]
  .flatMap(([n,mm])=>Array(n).fill(mm*.0005)).reverse();
if(plain.length!==68)throw Error('Check the plain wire table');
export const station=k=>k<20?shortBridge[k][1]*.001:k<53?-.313+.436*(k-20)/32:
  k<71?.157+.243*(k-53)/17:.434+.229*(k-71)/16;
export function surveyFront(k){
  if(k<20)return k?shortBridge[k][0]*.001:xBass;
  if(k<53)return .414+.131*(1-(1-(k-20)/32)**1.7);
  if(k<71)return .522+.011*(k-53)/17;
  return .539-.004*(k-71)/16;
}
export function surveyBridge(k) {
  if(k<20)return [interpolate(low,k),bassHeight,interpolate(low,k,2)];
  const z=interpolate(high,k);
  const L=interpolate(lengths,k+1,1,true)*.001;
  // Very shallow rise on the speaking side. Keep the agraffes, capo
  // and bridge crowns on nearly the same plane even on the shortest notes.
  const y=.842+.00142*L;
  return [surveyFront(k)+Math.sqrt(L*L-(.842-y)**2-(z-station(k))**2),y,z];
}
// One rail at the edge of the pinblock, shared by several sections.
export const capo=z=>.46+.097*smootherstep(z,-.79,.27)-.009*smoothstep(z,.12,.47);
// Nominal impact distance as a fraction of the speaking length, from
// the seven scale anchors of Chabassier et al. with small regulation
// offsets. Shared by the register, shank lever arms and the wire trace.
const line=[[21,.129],[27,.1285],[36,.125],[53,.120],[73,.1196],[91,.121],[108,.093]];
export function strikeFraction(midi){
  let j=1;
  while(j<line.length-1&&line[j][0]<midi)j++;
  const [a,f]=line[j-1],[b,g]=line[j];
  return f+(g-f)*((midi-a)/(b-a))+.0018*Math.sin(.54*midi+.2);
}

// Seat the scale on the action. Translate BOTH bearings by the same
// distance along x. The speaking length, fan, strike fraction, wire
// planes and transverse positions of all 243 wires stay unchanged.
// A0–E2 and F2–G#3 use two ruled strike lines. From A3 to C#5 move the
// complete rear duplex field as one block. The two straight capo bars
// and everything beyond them in the treble keep their survey stations.
export const tenorOffset=-.016;
const offsets=Array.from({length:88},(_,k)=>{
  if(k>=36)return k<53?tenorOffset:0;
  const [bx,,bz]=surveyBridge(k),at=strikeFraction(k+21);
  const x=lerp(surveyFront(k),bx,at),z=lerp(station(k),bz,at);
  const target=k<20?.618-.060*(z+.637):.600-.0995*(z+.334643);
  return target-x;
});
export const front=k=>surveyFront(k)+offsets[k]+(shorten[k]||0);
export function bridge(k){
  const b=surveyBridge(k);
  b[0]+=offsets[k];
  return b;
}
export function course(i){
  const bass=i<20,count=i<8?1:i<13?2:3;
  const x=front(i),y=bass?bassFrontY:.842,z=station(i),end=bridge(i);
  const pitch=i<13?.0048:bass?.0033:.00285;
  const radius=bass?(i<8?.000734:i<13?.000648:.000585):plain[i-20];
  const wound=bass?(i<8?.00208-.000074*i:i<13?.00129-.000064*(i-8):.00091-.000032*(i-13)):0;
  const spread=bass?shortBridge[i][4]*.001:pitch;
  const at=strikeFraction(i+21),spacing=pitch+(spread-pitch)*at;
  return {i,bass,count,x,y,z,pitch,spread,end,radius,wound,spacing,at};
}
export const bridges=[low.map(a=>a[0]),[20,23,26,29,32,35,38,40,43,46,49,51,52,53,55,58,61,64,67,70,71,75,79,82,85,87]];

// Shared by the physical felt meshes and the string-mode damping integral.
export function damperPatches(i,c=course(i)){
  if(i>=71)return null
  const high=smoothstep(i,36,70)
  // Centre the pair 60 mm behind the strike in case X, except at F2.
  // There two 7/8 inch pieces end ahead of the crossing E2 copper.
  const behind=(i===20?.0445:.060)/(c.end[0]-c.x)
  const length=i===20?.054:c.bass?.0883:lerp(.0747,.0586,high)
  const size=i===20?.022225:i<8?.0254:lerp(.02858,.01905,high)
  const offset=length*.5-.00172-size*.5
  return {high,length,size,offset,behind}
}
