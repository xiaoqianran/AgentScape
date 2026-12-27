// All public times in seconds. The score and cutaway sample the same trajectory.
// References, measurement boundaries and choices are in docs/action.md.
import {blow, check, trigger, letOff, escapeHeight, unit, smooth, mix, keyFor, drivenHeight} from './linkage.mjs'
const g=9.80665
const cache=new Map()
const approaches=[]
let contactModel=null
let contactLimit=.005
// Audio may supply measured durations from the same contact solve it renders.
// Null restores register-based estimates for the isolated action study.
export function setContactModel(fn,limit=Infinity) {
  contactModel=fn
  // A supplied bound also promises a nonnegative rebound speed.
  contactLimit=fn?limit:.005
  cache.clear()
}
export const lastDamped=91
export const damperPickup=.39
const pickupHeight=drivenHeight(damperPickup)
const lift=k=>unit((k-damperPickup)/(1-damperPickup))
export const returnTime=.074
export const resetTime=.39*returnTime
const checked=1-check/blow, dropped=escapeHeight-1.4/blow
const resetKey=1-smooth(resetTime/returnTime)
// Invert the last bit of the driven linkage to match the key's speed
// across the transition into aftertouch. The front rail punch slows it.
const driveSlope=(trigger-keyFor(escapeHeight-.001))/.001
const coastPower=1.45
// This travel divided by launch speed gives the time from escape to key bottom.
export const coastDistance=coastPower*(1-trigger)*blow*.001/driveSlope
export const escapeGap=letOff*.001
const liftedAt=.24*returnTime
const liftedHeight=drivenHeight(1-smooth(.24))
const dropTime=Math.sqrt(2*(1-liftedHeight)*blow*.001/g)
const reboundHeight=(p,fall)=>1-(p.rebound*fall+.5*g*fall*fall)*1000/blow

// The pianist supplies a target velocity. Fit the duration of the powered
// segment to Goebl et al. 2005, Fig 6. Prescribe a stroke with that terminal
// slope, solve the linkage backwards to get the accelerating key, and let
// the hammer coast under gravity after escapement.
// Before impact the trajectory depends only on touch and starting height.
// Share that part across pitches. Selecting a long score now needs a string
// solve only where a preceding hammer's return can limit the next strike.
export function approach(velocity,fromKey=0) {
  const v=127*unit(velocity/127)
  const initialKey=Math.min(resetKey,unit(fromKey))
  if(!initialKey&&approaches[v])return approaches[v]
  const silent=v===0
  const x=unit((v-1)/126)
  const launch=silent?.079:.39+5.95*x**1.55
  const speed=Math.sqrt(Math.max(0,launch**2-2*g*letOff*.001))
  const pressed=.09857*launch**-.7147, struck=.06519*launch**-.7268
  const touch=smooth((launch-.9)/3.3)
  const flight=silent?launch/g:letOff*.002/(launch+speed)
  const initialHeight=drivenHeight(initialKey)
  const travel=(escapeHeight-initialHeight)*blow*.001
  const full=silent?.47:mix(pressed,struck,touch)-flight
  // Shorten the powered stroke only. The let-off clearance and the free
  // flight are the same for a given hammer speed on a repeated note.
  const escapement=full*(1-initialHeight/escapeHeight)
  const delay=escapement+flight
  const exponent=launch*escapement/travel
  const pickup=initialHeight>=pickupHeight?0:silent?escapement*.5:
    escapement*((pickupHeight-initialHeight)/(escapeHeight-initialHeight))**(1/exponent)
  const bottom=escapement+coastDistance/launch
  const motion=Object.freeze({velocity:v,delay,speed,launch,flight,escapement,pickup,bottom,
    silent,exponent,initialKey,initialHeight})
  if(!initialKey&&Number.isInteger(v))approaches[v]=motion
  return motion
}

export function strike(midi,velocity,fromKey=0) {
  const {velocity:v,delay,speed,launch,flight,escapement,pickup,bottom,
    silent,exponent,initialKey,initialHeight}=approach(velocity,fromKey)
  const index=midi*128+v
  if(!initialKey&&cache.has(index))return cache.get(index)
  const pitch=unit((midi-21)/87),x=unit((v-1)/126)
  const acoustic=silent?null:contactModel?.(midi,v)
  const contact=silent?0:acoustic?.contact??mix(.0042,.00086,pitch)*mix(1.10,.84,x)
  const rebound=acoustic?.rebound??(.37+.11*pitch)*speed
  const apex=escapeHeight+(launch**2/(2*g))*1000/blow
  const catchTime=silent?Math.sqrt(2*(apex-dropped)*blow*.001/g):2*check*.001/(Math.sqrt(rebound**2+2*g*check*.001)+rebound)
  const caught=delay+contact+catchTime
  const plan=Object.freeze({midi,velocity:v,delay,speed,launch,flight,escapement,bottom,caught,pickup,
    silent,contact,rebound,exponent,initialKey,initialHeight,damper:midi<=lastDamped})
  if(!initialKey&&Number.isInteger(v)) cache.set(index,plan)
  return plan
}

function atRest(midi,pedal) {
  return {key:0,hammer:0,damper:midi<=lastDamped?+pedal:0,pedal,
    phase:'Rest',jackHold:-1,compression:0,ready:true}
}

// held is time from initial touch to finger release. Treat shorter requests
// as staccato, still completing the impulse. Negative elapsed selects rest.
export function stateAt(midi,velocity,elapsed,held=Infinity,pedal=false,fromKey=0) {
  if(elapsed<0)return atRest(midi,pedal)
  return sample(strike(midi,velocity,fromKey),elapsed,held,pedal)
}
function sample(p,elapsed,held,pedal) {
  const {midi}=p
  const t=elapsed,release=Math.max(p.bottom,p.delay+p.contact,held)
  // A very soft, very short stroke may still be falling when the key
  // returns. Never teleport the hammer to its rest in that case.
  if(t>=release+returnTime&&t>=p.delay+p.contact+.1)return atRest(midi,pedal)
  const u=unit((t-release)/returnTime)
  const after=unit((t-p.escapement)/(p.bottom-p.escapement))
  const a=unit(t/p.escapement)
  const progress=p.silent?a*a*(3-p.exponent+(p.exponent-2)*a):a**p.exponent
  const driven=mix(p.initialHeight,escapeHeight,progress)
  const key=t<p.escapement?unit(keyFor(driven)):
    mix(trigger,1,1-(1-after)**coastPower)*(1-smooth(u))
  const damper=p.damper?Math.max(+pedal,lift(key)):0
  let hammer=driven, phase='Drive',compression=0
  if(t>=p.escapement){
    const f=t-p.escapement, delta=t-p.delay, fall=delta-p.contact
    if(delta<0){
      phase='Free flight'
      hammer=escapeHeight+(p.launch*f-.5*g*f*f)*1000/blow
    }else if(p.silent){
      const peak=escapeHeight+(p.launch**2/(2*g))*1000/blow
      phase='Drop'
      hammer=Math.max(dropped,peak-.5*g*delta*delta*1000/blow)
    }else if(fall<0){
      phase='Contact'
      hammer=1
      compression=Math.sin(Math.PI*delta/p.contact)
    }else{
      const free=reboundHeight(p,fall)
      phase=t+1e-12<p.caught?'Rebound':'Checked'
      hammer=u>0?free:Math.max(checked,free)
    }
  }
  // The check moves clear as the key returns. The balancier briefly lifts
  // the hammer, allowing the jack to slip back under the knuckle. It follows
  // the returning key again once the jack has reset.
  const jackHold=u>0?.05-.16*smooth((u-.18)/.21):-1
  let ready=false
  if(u>0){
    const support=drivenHeight(key), reset=smooth((u-.03)/.21)
    const raised=mix(p.silent?dropped:checked,support,reset)
    // Once the knuckle lands on the repetition lever the spring absorbs
    // its momentum. An extremely weak rebound may still be airborne here.
    const seated=u>=.24&&reboundHeight(p,release+liftedAt-p.delay-p.contact)<=liftedHeight
    hammer=p.silent||seated?raised:Math.max(hammer,raised)
    if(u===1&&hammer<=0)return atRest(midi,pedal)
    ready=t+1e-12>=release+resetTime&&hammer<=support+.0001
    phase=ready?'Return':'Repetition'
  }
  return {key,hammer:unit(hammer),damper,pedal,phase,compression,jackHold,ready}
}


// Score onsets are specified at impact. Determine how far the same key
// will have returned at the unknown *start* of the next stroke. Later
// starts leave more travel and thus can only move the next impact later.
export function planRepeat(midi,velocity,time,old) {
  const p=repeatApproach(midi,velocity,time,old)
  return p&&strike(midi,velocity,p.initialKey)
}
export function repeatApproach(midi,velocity,time,old) {
  const full=approach(velocity)
  const motion=approach(old.velocity,old.from)
  const hold=old.end-old.start
  const lift=Math.max(hold,motion.bottom)
  // Even with zero rebound velocity, gravity seats the hammer before
  // the jack can reset if it has fallen for dropTime at liftedAt. Then
  // only the returning key matters. Keep the exact contact solve for
  // short releases and any unbounded external contact model.
  const seated=lift-motion.delay>contactLimit+Math.max(0,dropTime-liftedAt)+1e-9
  const last=seated?null:strike(midi,old.velocity,old.from)
  const release=old.start+(seated?lift:Math.max(lift,last.delay+last.contact))
  const previous=seated?t=>{
    const age=t-old.start
    return {key:1-smooth((age-lift)/returnTime),ready:age+1e-12>=lift+resetTime}
  }:t=>sample(last,t-old.start,hold,false)
  if(time-full.delay>=release+returnTime&&previous(time-full.delay).ready)return full
  let lo=Math.max(time-full.delay,release+resetTime),hi=time
  if(lo>=hi)return null
  if(!previous(lo).ready){
    if(!previous(hi).ready)return null
    for(let i=0;i<22;i++){
      const mid=(lo+hi)/2
      if(previous(mid).ready)hi=mid
      else lo=mid
    }
    lo=hi
    hi=time
  }
  const arrival=t=>t+full.flight+full.escapement*(1-drivenHeight(previous(t).key)/escapeHeight)
  if(arrival(lo)>time+1e-10)return null
  for(let i=0;i<23;i++){
    const mid=(lo+hi)/2
    if(arrival(mid)<time)lo=mid
    else hi=mid
  }
  return approach(velocity,previous(lo).key)
}
