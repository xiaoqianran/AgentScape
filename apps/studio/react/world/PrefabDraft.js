import {composePrefabTransform} from '../../../../application/scene/PrefabTransform.js';
import {prefabSchema,instantiatePrefabSchema} from '../../../../application/scene/ScenePrefab.js';
import {sceneTransformSchema} from '../../../../application/scene/SceneProject.js';
const id=/^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const number=(value,min,max)=>{
  if((typeof value!=='string'&&typeof value!=='number')||String(value).trim()===''||!Number.isFinite(Number(value))||Number(value)<min||Number(value)>max)
    throw Error('请输入有效的实例变换');
  return Number(value);
};
const pose=(position,quaternion,scale)=>sceneTransformSchema.parse({
  position:position.map(v=>number(v,-10000,10000)),quaternion,scale:number(scale,.05,20)
});
export const parsePrefabDraft=value=>prefabSchema.parse(value);
export function buildPrefabDraft(prefab,instanceId,origin,yaw,scale,edits={}){
  prefab=parsePrefabDraft(prefab);
  if(typeof instanceId!=='string'||!id.test(instanceId))throw Error('实例前缀无效');
  const radians=number(yaw,-360,360)*Math.PI/180;
  const root=pose(origin,[0,Math.sin(radians/2),0,Math.cos(radians/2)],scale);
  const overrides=[],preview=[],seenMembers=new Set(),seenIds=new Set();
  for(const member of prefab.members){
    if(typeof member?.id!=='string'||!id.test(member.id)||seenMembers.has(member.id))throw Error('模板成员 ID 无效或重复');
    seenMembers.add(member.id);
    const base=member.transform;
    const change=Object.hasOwn(edits,member.id)?edits[member.id]:null;
    const instance=change?.id?.trim()||instanceId+'_'+member.id;
    if(!id.test(instance)||seenIds.has(instance))throw Error('实例成员 ID 无效或重复');
    seenIds.add(instance);
    const local=change?pose(change.position??base.position,base.quaternion,change.scale??base.scale):base;
    const world=composePrefabTransform(root,local);
    sceneTransformSchema.parse(world);
    const override={memberId:member.id};
    if(change?.id?.trim())override.id=instance;
    if(change?.position!==undefined||change?.scale!==undefined)override.transform=local;
    if(Object.keys(override).length>1)overrides.push(override);
    preview.push({memberId:member.id,id:instance,asset:member.asset,transform:world});
  }
  if(Object.keys(edits).some(key=>!seenMembers.has(key)))throw Error('模板成员已改变，请重新设置覆盖');
  const {operation,...request}=instantiatePrefabSchema.parse({operation:'instantiate',prefab,instanceId,transform:root,overrides});
  return {request,preview};
}
