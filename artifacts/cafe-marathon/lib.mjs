import fs from 'node:fs'
let worldSessionId=fs.existsSync('id')?fs.readFileSync('id','utf8'):undefined
export const call=async(name,args={})=>(await fetch('http://127.0.0.1:49736',{method:'POST',body:JSON.stringify({name,arguments:name==='session_create'?{}:{worldSessionId,...args}})})).json()
export async function init(){worldSessionId=(await call('session_create')).worldSessionId;fs.writeFileSync('id',worldSessionId)}
const write=(name,args)=>call(name,{requestId:crypto.randomUUID(),...args})
export const spawn=(instanceId,rows)=>write('scene_prefab',{request:{operation:'instantiate',instanceId,prefab:{schema:'agentscape.prefab',schemaVersion:1,name:'Cafe',members:rows.map(([id,type,x,z,y=.01])=>({id,asset:'builtin://'+type,transform:{position:[x,y,z],scale:1}}))}}})
export const npc=request=>write('scene_npc',{request}),obs=()=>call('world_observe')
export const act=(actorId,skill,args)=>write('action_execute',{skill,args:{actorId,...args}})
export const go=(actorId,x,z)=>npc({operation:'set',actorId,config:{goal:{kind:'mission',goals:[{kind:'visit',id:'arrive',destinations:[[x,.01,z]],dependsOn:[],tolerance:.25}]},intervalTicks:10,speed:1.6,autoRepair:'local'}})
export async function order(p,dest){
let actor=p+'_staff',cup=p+'_cup'
let a=await act(actor,'approachAndPickup',{targetId:cup})
let b=await act(actor,'approachAndPlace',{supportId:p+'_'+dest})
return [a.state,b.state,b.result?.supportVerified,a.code,b.code,b.result?.status,b.result?.reason]}
export async function mission(actorId,cup,from,to){
const a=await npc({operation:'set',actorId,config:{goal:{kind:'mission',goals:[{kind:'pickup',id:'take',targetId:cup,fromSupport:{targetId:from,surfaceId:'top'}},{kind:'place',id:'serve',targetId:to,surfaceId:'top',objectId:cup,dependsOn:['take']}]},intervalTicks:10,autoRepair:'local'}})
if(!a.value)return a
let b=await npc({operation:'step',steps:150});return b.value?.actors.find(x=>x.actorId===actorId)?.mission||b}
