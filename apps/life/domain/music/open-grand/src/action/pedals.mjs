// Critically damped return of the tray. Frequency in radians per second.
// The same closed-form transition is used by the per-sample C integrator.
export const trayRate=96
// Controller travel includes lost motion and the unloading of the
// underlevers. A 50% command lifts the damper by about 0.52 mm of its
// nominal 5 mm travel. This is a regulation choice, not a measured cam.
export function damperLift(depth){
  const x=Math.min(1,Math.max(0,(depth-.14)/.86))
  return x*x*(.30+.70*x)
}
export const midiSustain=(v,continuous=false)=>continuous?v/127:v>=64
export function trayAt({position,velocity,target},elapsed){
  const t=Math.max(0,elapsed),w=trayRate
  const error=position-target,b=velocity+w*error
  const r=Math.exp(-w*t)
  return {position:target+(error+b*t)*r,velocity:(velocity-w*b*t)*r}
}
export function pedalMotion(){
  let stroke={position:0,velocity:0,target:0},stamp=0
  return (time,target)=>{
    const state=trayAt(stroke,time-stamp)
    if(stroke.target!==+target){
      stroke={...state,target:+target}
      stamp=time
    }
    const moving=time-stamp<.155
    return {height:moving?Math.min(1,Math.max(0,state.position)):+target,moving}
  }
}
