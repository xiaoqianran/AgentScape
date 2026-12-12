import {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {StudioIcon} from '../shared/StudioIcon';

type Props = {
  paths:string[]; entry:string; active:string; saved:string; dirty:boolean; busy:boolean;
  onOpen:(path:string)=>void; onEdit:(value:string)=>void; onSave:()=>void; onRun:()=>void;
};
const basename=(path:string)=>path.split('/').pop() || path;
const rowHeight=21;

// Only decorate visible lines. The native textarea owns selection, IME and undo.
function highlight(line:string) {
  if(line.length>1800)return line;
  const tokens=/(\/\/.*|"[^"\n]*"|'[^'\n]*'|`[^`\n]*`|\b(?:const|let|var|class|function|export|import|from|default|if|else|return|async|await|new|for|of|true|false|null|void|uniform|vec[234]|float)\b|\b\d+\.?\d*\b|\b[A-Za-z_$][\w$]*(?=\())/g;
  return line.split(tokens).map((t,i)=>i%2===0?t:<span key={i} className={'ide-'+(
    t.startsWith('//')?'comment':/['"`]/.test(t[0])?'string':/^\d/.test(t)?'number':
    /^(const|let|var|class|function|export|import|from|default|if|else|return|async|await|new|for|of|true|false|null|void|uniform|vec[234]|float)$/.test(t)?'keyword':'call'
  )}>{t}</span>);
}

export function SourceWorkspace({paths,entry,active,saved,dirty,busy,onOpen,onEdit,onSave,onRun}:Props) {
  const [text,setText]=useState(saved);
  const [tabs,setTabs]=useState([active]);
  const [query,setQuery]=useState('');
  const [expanded,setFilesOpen]=useState<boolean|null>(null);
  const filesOpen=expanded??paths.length>1;
  const [find,setFind]=useState(false);
  const [term,setTerm]=useState('');
  const [missing,setMissing]=useState(false);
  const [cursor,setCursor]=useState(0);
  const [first,setFirst]=useState(0);
  const input=useRef<HTMLTextAreaElement>(null);
  const layer=useRef<HTMLDivElement>(null);
  const gutter=useRef<HTMLDivElement>(null);
  const tabbar=useRef<HTMLDivElement>(null);
  const positions=useRef(new Map<string,{start:number;end:number;top:number;left:number}>());
  const lines=useMemo(()=>text.split('\n'),[text]);
  const lineStarts=useMemo(()=>{
    let offset=0;
    return lines.map(line=>{
      const start=offset;
      offset+=line.length+1;
      return start;
    });
  },[lines]);
  function lineAt(offset:number){
    let low=0, high=lineStarts.length;
    while(low+1<high){
      const mid=Math.floor((low+high)/2);
      if(lineStarts[mid]<=offset)low=mid;
      else high=mid;
    }
    return low;
  }
  const currentLine=lineAt(cursor);
  const location=[currentLine+1,cursor-lineStarts[currentLine]+1];
  const visible=useMemo(()=>lines.slice(first,first+96).map((line,i)=>
    <div key={first+i}>{highlight(line)}</div>),[lines,first]);

  function syncScroll(){
    const el=input.current;
    if(!el||!layer.current||!gutter.current)return;
    setFirst(Math.max(0,Math.floor(el.scrollTop/rowHeight)-6));
    layer.current.style.transform='translate('+-el.scrollLeft+'px,'+-el.scrollTop+'px)';
    gutter.current.style.transform='translateY('+-el.scrollTop+'px)';
  }
  function remember(){
    const el=input.current;
    if(el)positions.current.set(active,{start:el.selectionStart,end:el.selectionEnd,top:el.scrollTop,left:el.scrollLeft});
  }
  useLayoutEffect(()=>{
    if(!dirty)setText(saved);
  },[active,saved,dirty]);
  useLayoutEffect(()=>{
    setTabs(prev=>[...new Set([...prev.filter(p=>paths.includes(p)),active])]);
  },[active,paths]);
  useLayoutEffect(()=>{
    setMissing(false);
    const el=input.current!;
    const pos=positions.current.get(active);
    el.setSelectionRange(pos?.start??0,pos?.end??0);
    el.scrollTop=pos?.top??0; el.scrollLeft=pos?.left??0;
    setCursor(el.selectionStart);
    syncScroll();
  },[active]);
  useLayoutEffect(()=>{
    const bar=tabbar.current;
    const item=bar?.querySelector<HTMLElement>('[aria-pressed=true]');
    if(bar&&item)bar.scrollLeft=Math.max(0,item.offsetLeft-bar.clientWidth/2);
  },[tabs,active]);
  function open(path:string){
    if(active!==path){remember();onOpen(path);}
  }
  function search(){
    const el=input.current!;
    if(!term)return;
    let index=text.indexOf(term,el.selectionEnd);
    if(index<0)index=text.indexOf(term);
    setMissing(index<0);
    if(index<0)return;
    el.focus(); el.setSelectionRange(index,index+term.length);
    el.scrollTop=lineAt(index)*rowHeight-el.clientHeight/2;
    syncScroll();
  }
  const matches=paths.filter(path=>path.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="source-workspace">
    <div className="ide-tools">
      <button type="button" aria-expanded={filesOpen} onClick={()=>setFilesOpen(!filesOpen)}><StudioIcon name="folder" size={15}/>工程文件 · {paths.length}</button>
      <span title={active}>{active}</span>
      <button type="button" aria-label="查找源码" title="查找源码 Ctrl+F" onClick={()=>setFind(!find)}><StudioIcon name="search" size={15}/></button>
    </div>
    <div className="ide-split">
      {filesOpen&&<div className="code-project-files" aria-label="项目文件列表">
        <input type="search" aria-label="筛选工程文件" placeholder="筛选文件" value={query} onChange={e=>setQuery(e.target.value)}/>
        {!matches.length&&<small role="status">没有匹配的工程文件</small>}
        {matches.map(path=><button key={path} type="button" title={path} className={active===path?'selected':''}
          aria-current={active===path?'page':undefined} disabled={busy} onClick={()=>open(path)}>
          <span>{path}</span>{path===entry?<small>入口</small>:null}
        </button>)}
      </div>}
      <div className="ide-main">
        <div className="ide-tabs" ref={tabbar}>
          {tabs.map(path=><div key={path}>
            <button type="button" disabled={busy} title={path} aria-label={'切换至 '+path} aria-pressed={active===path} onClick={()=>open(path)}>{basename(path)}{dirty&&active===path?' ●':''}</button>
            {path!==active&&<button type="button" aria-label={'关闭标签 '+path} onClick={()=>setTabs(prev=>prev.filter(t=>t!==path))}>×</button>}
          </div>)}
        </div>
        {find&&<div className="ide-find">
          <input autoFocus aria-label="查找文本" placeholder="查找文本" value={term} onChange={e=>{setTerm(e.target.value);setMissing(false);}} onKeyDown={e=>{if(e.key==='Enter')search();if(e.key==='Escape'){e.stopPropagation();setFind(false);input.current?.focus();}}}/>
          {missing&&<small>未找到</small>}<button type="button" onClick={search}>下一处</button>
          <button type="button" aria-label="关闭查找" onClick={()=>setFind(false)}>×</button>
        </div>}
        <div className="ide-buffer">
          <div className="ide-gutter" aria-hidden="true"><div ref={gutter} style={{paddingTop:first*rowHeight+10}}>
            {visible.map((_,i)=><div key={first+i} className={first+i+1===location[0]?'current':''}>{first+i+1}</div>)}
          </div></div>
          <div className="ide-content">
            <div aria-hidden="true" className="ide-highlight" ref={layer} style={{paddingTop:first*rowHeight+10}}>{visible}</div>
            <textarea key={active} ref={input} wrap="off" spellCheck={false} aria-label={active===entry?'世界源码':'文件内容 '+active}
              value={dirty?text:saved} disabled={busy} onScroll={syncScroll} onSelect={e=>setCursor(e.currentTarget.selectionStart)}
              onChange={e=>{setText(e.target.value);onEdit(e.target.value);setCursor(e.target.selectionStart);}}
              onKeyDown={e=>{
                if(e.key==='Escape'&&find){e.stopPropagation();setFind(false);return;}
                if(!(e.ctrlKey||e.metaKey))return;
                const key=e.key.toLowerCase();
                if(!['s','enter','f'].includes(key))return;
                e.preventDefault();e.stopPropagation();
                if(key==='s')onSave();else if(key==='enter')onRun();else setFind(true);
              }}/>
          </div>
        </div>
        <div className="ide-status"><span>行 {location[0]} · 列 {location[1]}</span><span>{lines.length} 行</span><span>{active.split('.').pop()?.toUpperCase()}</span></div>
      </div>
    </div>
    <small className="code-source-shortcuts">Ctrl / ⌘ + S 保存 · Ctrl / ⌘ + Enter 运行</small>
  </div>;
}
