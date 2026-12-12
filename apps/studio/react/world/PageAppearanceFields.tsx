import {useState} from 'react';

const fields=[
  ['materialColor','材质颜色'],['metalness','金属度'],['roughness','粗糙度'],['opacity','不透明度'],
  ['lightColor','灯光颜色'],['intensity','灯光强度'],['fov','垂直视场角'],['zoom','相机缩放']
];

export function PageAppearanceFields({values,busy,apply}:{
  values:Record<string,unknown>,busy:boolean,apply:(changes:Record<string,string|number>)=>void
}){
  const [draft,setDraft]=useState<Record<string,string>>({});
  const available=fields.filter(([key])=>Object.hasOwn(values,key));
  if(!available.length)return null;
  const changes:Record<string,string|number>={};
  let valid=true;
  for(const [key] of available){
    if(draft[key]===undefined)continue;
    const value=key.endsWith('Color')?draft[key]:Number(draft[key]);
    if(draft[key]===''||typeof value==='number'&&!Number.isFinite(value))valid=false;
    if(value!==values[key])changes[key]=value;
  }
  return <fieldset disabled={busy}>
    <legend>{'intensity' in values?'灯光':'zoom' in values?'相机':'材质'}</legend>
    {available.map(([key,label])=><label key={key}>{label}
      <input type={key.endsWith('Color')?'color':'number'} aria-label={label}
        step="any" min={key==='fov'?0.01:key==='zoom'?0.001:0}
        max={key==='intensity'?1e8:key==='zoom'?1e5:key==='fov'?179.99:1}
        value={draft[key]??String(values[key])}
        onChange={event=>setDraft({...draft,[key]:event.target.value})}/>
    </label>)}
    <button type="button" disabled={!valid||!Object.keys(changes).length}
      onClick={()=>apply(changes)}>应用外观参数</button>
  </fieldset>;
}
