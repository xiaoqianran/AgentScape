import type { InspectorAffordanceAction as Action, InspectorAffordances as Inspection } from './InspectorTypes';
import { LABELS, REASONS } from './ActionPresentation';
import { actionArgumentsFromFields, formFieldsForAction, parseActionJson } from '../world/ProjectActionArguments.js';

const preferred=['pickup','open','close','turn_on','turn_off','pull_out','return'];
const invokable=new Set(['interaction','world-action','project-action']);
export const groups={ready:'可立即执行',approach:'需接近',parameters:'需参数',blocked:'受阻'};

// Scene.inspect already resolves providers (including both sides of a composite).
// Keep legacy selector values for single providers; qualify collisions by source.
export function interactionChoices(model:Inspection|null):Action[] {
  if(!model)return [];
  const items=model.capabilities?.map(({name,executor,source,...rest})=>({...rest,action:name,execution:executor,source:source===model.source?undefined:source})) ?? model.actions;
  return items.filter(item=>invokable.has(item.execution)).sort((a,b)=>rank(a)-rank(b));
}
function rank(item:Action){const i=preferred.indexOf(item.action);return i<0?preferred.length:i;}
export const choiceKey=(a:Action)=>encodeURIComponent(a.action)+':'+encodeURIComponent(a.partName||'')+(a.source?':'+a.source:'');
export const actionLabel=(a:Action)=>Object.hasOwn(LABELS,a.action)?LABELS[a.action]:a.action;
export const choiceLabel=(a:Action)=>actionLabel(a)+(a.partName?' · '+a.partName:'')+(a.source?' · '+({ 'native-physics':'原生',project:'项目',asset:'资产',environment:'环境' }[a.source]||a.source):'');
export const blockedReason=(a:Action)=>a.reason?(Object.hasOwn(REASONS,a.reason)?REASONS[a.reason]:a.reason):(a.available===null?'未检查可达性':'当前不可执行');

function declaredSchema(a:Action){
  // Project capabilities use JSON Schema; physical/world descriptors use named fields.
  if(a.execution==='project-action')return a.parameters as Record<string,any>;
  const properties=Object.fromEntries(Object.entries(a.parameters||{}).filter(([name,p])=>!(name==='partName'&&a.partName&&p.enum?.length===1&&p.enum[0]===a.partName)));
  return {type:'object',properties,required:Object.keys(properties).filter(name=>properties[name].required===true)};
}
export function editorKind(a:Action){
  if(a.execution==='interaction'){
    if((a.action==='push'||a.action==='drag') && a.parameters.direction && a.parameters.distance)return 'direction';
    if(a.action==='rotate' && a.parameters.axis && a.parameters.angle)return 'angle';
    if((a.action==='rotateJoint'||a.action==='slide') && a.parameters.target && a.partName)return 'joint';
    if(a.action==='place'&&a.parameters.surfaceId?.enum?.length)return 'surface';
  }
  if(a.execution==='world-action'&&a.action==='write'&&a.parameters.text)return 'text';
  const schema=declaredSchema(a);
  const empty= !Object.keys(schema.properties||{}).length && !schema.required?.length && !schema.additionalProperties &&
    Object.keys(schema).every(k=>['type','properties','required','additionalProperties','title','description','$schema'].includes(k));
  return empty?'none':'declared';
}
export function groupOf(a:Action,actor:string|null){
  if(!actor||(!a.available&&!a.canApproach))return 'blocked';
  if(editorKind(a)!=='none')return 'parameters';
  return a.available?'ready':'approach';
}
export function declaredFields(a:Action){return formFieldsForAction(declaredSchema(a));}
export type FormValues={direction:string;distance:string;angle:string;jointTarget:string;surfaceId:string;text:string;values:Record<string,string>;json:string};
const vectors:Record<string,number[]>={'x+':[1,0,0],'x-':[-1,0,0],'z+':[0,0,1],'z-':[0,0,-1]};
function numeric(raw:string,label:string){if(!raw.trim()||!Number.isFinite(Number(raw)))throw new Error(label+'必须是有限数字');return Number(raw);}

export function interactionRequest(model:Inspection,a:Action,actor:string,target:string,form?:FormValues){
  if(!actor||(!a.available&&!a.canApproach))throw new Error(blockedReason(a));
  const kind=editorKind(a);
  if(kind!=='none'&&!form)throw new Error('请先填写动作参数');
  let args:Record<string,unknown>={};
  if(form){
    if(kind==='direction'){
      const distance=numeric(form.distance,'距离');
      if(!vectors[form.direction]||distance<=0||distance>5)throw new Error('请选择方向并填写 0–5 米内的距离');
      args={direction:vectors[form.direction],distance};
    }else if(kind==='angle'){
      const angle=numeric(form.angle,'角度');
      if(!angle||Math.abs(angle)>Math.PI)throw new Error('旋转角度不能为零，且不得超过 π');
      args={axis:[0,1,0],angle};
    }else if(kind==='joint'){
      const value=numeric(form.jointTarget,'关节目标'),limits=a.parameters.target?.limits;
      if(limits?.length===2&&(value<limits[0]||value>limits[1]))throw new Error('关节目标超出限位');
      args={part:a.partName,target:value};
    }else if(kind==='surface')args={surfaceId:form.surfaceId||a.parameters.surfaceId.enum?.[0]};
    else if(kind==='text'){
      if(form.text.length>(a.parameters.text?.maxLength??100))throw new Error('文字超过允许长度');
      args={text:form.text};
    }else if(kind==='declared'){
      const fields=declaredFields(a);
      args=fields?actionArgumentsFromFields(fields,form.values):parseActionJson(form.json);
      for(const name of declaredSchema(a).required||[])if(!Object.hasOwn(args,name))throw new Error('请填写动作参数：'+name);
    }
  }
  const source=a.source??model.source;
  if(source==='composite')throw new Error('缺少交互来源，请重新选择对象');
  return {action:'invoke',name:a.action,actor,target,source,...(a.partName?{partName:a.partName}:{}),args};
}
