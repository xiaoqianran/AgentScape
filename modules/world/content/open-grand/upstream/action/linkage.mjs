// Side elevation in mm. Angles are absolute rotations from the rest poses,
// except for the shank, horizontal at impact. x increases away from the player.
const {cos,sin,asin,hypot,atan2}=Math
export const unit=x=>Math.max(0,Math.min(1,x))
export const smooth=x=>unit(x)**2*(3-2*unit(x))
export const mix=(a,b,t)=>a+(b-a)*t
export const turn=([x,y],q,[a,b]=[0,0])=>[a+x*cos(q)-y*sin(q),b+x*sin(q)+y*cos(q)]
export const sub=([x,y],[a,b])=>[x-a,y-b]
export const around=(p,o,q)=>turn(sub(p,o),q,o)
const distance=(p,o)=>hypot(...sub(p,o))
export const K=[246,26], W=[422,75], J=[320,74], H=[332,142], R=[376,104], U=[558,51]
export const blow=47.625, dip=10.16, letOff=1.27, aftertouch=1.32, check=12.7
export const keyLimit=asin(dip/K[0]), trigger=1-aftertouch/dip, escapeHeight=1-letOff/blow
export const shank=130, crown=48, stringY=H[1]+crown, knuckle=17, radius=4.85
// A circular crown rolls under the wire. Its highest point is displaced
// from the shank centreline except when the moulding is vertical.
export const crownRadius=13.93
// A quarter inch more head bore on the twenty wound notes. Keep the
// centre of curvature at 34.07 mm on both profiles. The wider bass
// cap then has exactly the same displacement and speed at every angle.
export const bassBore=6.35
export const extraBore=midi=>midi<=40?bassBore:0
export const boreHeight=midi=>crown+extraBore(midi)
const bore=hypot(shank,crown-crownRadius), offset=atan2(crown-crownRadius,shank)
export const hammerAngle=h=>asin((crown-crownRadius-blow*(1-h))/bore)-offset
export const roller=h=>turn([knuckle,-7.2],hammerAngle(h),H)
const reach=distance(roller(0),J)
// Angular solution for x*sin(q) + y*cos(q) = z on the near-zero branch.
const angle=(x,y,z)=>asin(Math.max(-1,Math.min(1,z/hypot(x,y))))*Math.sign(x)-Math.atan(y/x)
// At rest and throughout drive, distance from the jack pivot to the roller
// centre is the jack length plus the radius of the leather bearing.
function supportAngle(h) {
  const [x,y]=sub(roller(h),W), [a,b]=sub(J,W)
  const c=(x*x+y*y+a*a+b*b-reach*reach)*.5
  return angle(a*y-b*x,a*x+b*y,c)
}
// Regulate the capstan once by solving the tangent constraint at let-off.
// Heel is horizontal in the wippen frame. The round brass crown slides along it.
const final=supportAngle(escapeHeight), capHeight=58, capRadius=5.5
function clearance(x,key,w) {
  const center=[x,capHeight-capRadius]
  return around(around(center,K,key*keyLimit),W,-w)[1]-center[1]
}
export const capstan= [350-10*clearance(350,trigger,final)/
  (clearance(360,trigger,final)-clearance(350,trigger,final)),capHeight]
export function wippenAngle(k) {
  const [x,y]=sub(around([capstan[0],capHeight-capRadius],K,k*keyLimit),W)
  return -angle(x,y,capHeight-capRadius-W[1])
}
function keyAtHeight(h) {
  const q=supportAngle(h)
  const d=clearance(capstan[0],0,q), e=clearance(capstan[0],trigger,q)
  let k=trigger*d/(d-e)
  // Near-linearity of the 2.4 degree key arc gives an excellent first guess.
  for(let i=0;i<2;i++) k-=clearance(capstan[0],k,q)*trigger/(e-d)
  return k
}
const n=384
const keys=Array.from({length:n+1},(_,i)=>keyAtHeight(escapeHeight*i/n))
export function keyFor(h) {
  const f=unit(h/escapeHeight)*n, i=Math.min(n-1,Math.floor(f))
  return mix(keys[i],keys[i+1],f-i)
}
export function drivenHeight(k) {
  if(k<=0) return 0
  if(k>=trigger)return escapeHeight
  let i=0,j=n
  while(j-i>1){const m=(i+j)>>1;if(keys[m]<k)i=m;else j=m}
  return (i+(k-keys[i])/(keys[j]-keys[i]))/n*escapeHeight
}
export const jackLength=reach-radius
export const restJack=atan2(J[0]-roller(0)[0],roller(0)[1]-J[1])
export const tender=[-10.6,4]
const tenderKey=trigger-.046
export const button=around(turn(tender,0,J),W,wippenAngle(tenderKey))
export function linkage(state) {
  const key=state.key*keyLimit, w=wippenAngle(state.key)
  const jackPin=around(J,W,w), repPin=around(R,W,w), bearing=roller(state.hammer)
  // The tender stays in contact with the button through aftertouch. Once
  // checked, friction keeps the jack out until the repetition spring unloads it.
  const stop=angle(...tender,button[1]-jackPin[1])
  const jack=restJack+Math.max(w,stop,state.jackHold??-1)
  // A radiused balancier tip bears on the underside of the knuckle. It is
  // restrained by the drop screw during flight, then yields under rebound.
  const [x,y]=sub(bearing,repPin)
  const shelf=roller(0)[1]-radius-R[1]
  const follow=-angle(x,y,shelf+radius)
  const rest=w-.003
  const limit=-angle(327-repPin[0],133.25-repPin[1],shelf+2.7)
  const rep=Math.max(follow,rest,limit)
  return {key,w,jack,jackPin,rep,repPin,bearing,hammer:hammerAngle(state.hammer)}
}
