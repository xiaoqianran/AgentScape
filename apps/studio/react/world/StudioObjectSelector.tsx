import {useState} from 'react';
type ObjectOption={id:string;label:string;source:string};
export function StudioObjectSelector({items,selected,onSelect,disabled=false,paginate=true,
  selectLabel,searchLabel,pageLabel,placeholder,optionLabel,className}:{
    items:ObjectOption[];selected:string;onSelect:(id:string)=>void;disabled?:boolean;paginate?:boolean;
    selectLabel:string;searchLabel:string;pageLabel:string;placeholder:string;
    optionLabel:(item:ObjectOption)=>string;className?:string;
}){
  const [query,setQuery]=useState(''),[page,setPage]=useState(0);
  const filter=query.trim().toLowerCase(),large=paginate&&items.length>256;
  const matches=large&&filter?items.filter(item=>item.label.toLowerCase().includes(filter)||item.id.toLowerCase().includes(filter)):items;
  const pageSize=large?128:Math.max(items.length,1),pages=Math.max(1,Math.ceil(matches.length/pageSize));
  const index=Math.min(page,pages-1),visible=matches.slice(index*pageSize,(index+1)*pageSize);
  const current=items.find(item=>item.id===selected);
  // Keep a selected or Alt-picked target available even if it is not on this page.
  const displayed=current&&!visible.some(item=>item.id===selected)?[current,...visible]:visible;
  return <>
    {large&&<div>
      <label>{searchLabel}<input aria-label={searchLabel} value={query}
        disabled={disabled} onChange={event=>{setQuery(event.target.value);setPage(0);}}/></label>
      <div role="group" aria-label={pageLabel}>
        <button type="button" disabled={disabled||index===0} onClick={()=>setPage(index-1)}>上一页</button>
        <small>第 {index+1}/{pages} 页 · {matches.length} 项匹配</small>
        <button type="button" disabled={disabled||index+1>=pages} onClick={()=>setPage(index+1)}>下一页</button>
      </div>
    </div>}
    <label className={className}>场景对象
      <select aria-label={selectLabel} value={current?selected:''} disabled={disabled} onChange={event=>onSelect(event.target.value)}>
        <option value="">{placeholder}</option>
        {displayed.map(item=><option key={item.id} value={item.id}>{optionLabel(item)}</option>)}
      </select>
    </label>
  </>;
}
