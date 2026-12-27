import {useEffect,useMemo,useRef,useState} from 'react';
import {ENVIRONMENTS,DEFAULT_ENVIRONMENT} from '../../../../modules/world/content/environments.js';
import {PUBLISHED_CODE_WORLDS,loadPublishedCodeWorlds} from '../../../studio/code-project/PublishedCodeWorlds.js';
import {AuthoringWorldStore} from '../../../studio/persistence/AuthoringWorldStore.js';
import {useWorldPreview} from '../../../studio/react/shared/useWorldPreview.js';
import {IconHome,IconCube,IconSparkle,IconFile,IconAcademy,IconSearch,IconPlus,IconOrbit,IconGenerate,IconMcp,IconClose,IconGrid} from '../components/icons.jsx';
import {CONCEPTS,CONCEPT_CATEGORIES} from './concepts.js';
import {LINKS,readProductRoute,productUrl,builtinUrl,draftUrl} from './navigation.js';
import './product.css';

const NAV=[['home','首页',IconHome],['worlds','探索世界',IconCube],['imagination','灵感宇宙',IconSparkle],['files','本机作品',IconFile],['academy','学习与开发',IconAcademy]];
const builtin=ENVIRONMENTS.map(w=>({id:w.id,name:w.title,description:w.description,thumbnailUrl:'/previews/worlds/'+w.id+'.webp',studioUrl:builtinUrl(w.id),kind:'builtin'}));
const featuredBuiltin=[...builtin].sort((a,b)=>Number(b.id===DEFAULT_ENVIRONMENT.id)-Number(a.id===DEFAULT_ENVIRONMENT.id));
const stores=[['authoring',new AuthoringWorldStore()],['code-project',new AuthoringWorldStore({databaseName:'agentscape-code-projects'})]];
const matches=(query,...values)=>values.join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase().trim());

function Picture({src,alt='',className='',worldId=null}) {
  const image=useWorldPreview(worldId,src);
  const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[image]);
  return <div className={'as-picture '+className}>{image&&!failed?<img src={image} alt={alt} loading="lazy" onError={()=>setFailed(true)}/>:<IconCube aria-hidden="true"/>}</div>;
}
function ConceptArt({concept,priority=false}) {
  if(concept.art==='cosmos') return <div aria-hidden="true" className="as-art as-art--cosmos"><img className="as-art-image" src={priority?'/media/concepts/cosmic-solitude.svg':'/media/concepts/salt-observatory.webp'} alt="" loading={priority?'eager':'lazy'} decoding="async" fetchPriority={priority?'high':'auto'}/><span>{concept.number} / FIELD NOTES</span></div>;
  return <div aria-hidden="true" className={'as-art as-art--'+concept.art}><div className="as-art-stars"/><div className="as-art-orbit"/><div className="as-art-sphere"/><div className="as-art-land"/><div className="as-art-person"/><span>{concept.number} / FIELD NOTES</span></div>;
}
function ConceptCard({concept,onOpen}) {
  return <button type="button" className="as-concept-card" onClick={()=>onOpen(concept)}>
    <ConceptArt concept={concept}/><div className="as-card-body"><div className="as-kicker">{concept.category} / CONCEPT {concept.number}</div><h3>{concept.title}</h3><p>{concept.summary}</p><span className="as-more">阅读构思 <span aria-hidden="true">↗</span></span></div>
  </button>;
}
function WorldCard({world}) {
  return <article className="as-world-card"><a href={world.studioUrl} aria-label={'打开'+world.name}>
    <div className="as-cover">
      <Picture worldId={world.kind==='builtin'?null:world.id} src={world.local?null:world.thumbnailUrl}/>
      <span className="as-world-type">{world.kind==='builtin'?'内置场景':world.local?'本机运行时':'原生代码世界'}</span>
    </div>
    <div className="as-card-body"><h3>{world.name}</h3><p>{world.description}</p><span className="as-more">进入 Studio ↗</span></div></a>
    {world.previewUrl&&<a className="as-secondary-link" href={world.previewUrl}>独立体验 ↗</a>}
  </article>;
}
function AtlasHeader({eyebrow,title,description}) {
  return <div className="as-page-intro as-atlas">
    <p className="as-kicker">{eyebrow}</p>
    <h1>{title}<span>。</span></h1><p>{description}</p>
    <svg className="as-orbits" viewBox="0 0 440 190" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth=".8" transform="translate(246 95) rotate(-18)">
        {[14,33,49,61,66].map(rx=><ellipse key={rx} rx={rx} ry="66" opacity=".55"/>)}
        {[-45,-24,0,24,45].map(y=><ellipse key={y} cy={y} rx={Math.sqrt(4356-y*y)} ry="8" opacity=".4"/>)}
        <ellipse rx="158" ry="28"/><ellipse rx="215" ry="41" opacity=".45"/>
        <circle cx="-158" r="5" fill="var(--ds-secondary)" stroke="none"/>
        <circle cx="112" cy="20" r="3" fill="currentColor"/>
      </g>
      <path stroke="var(--ds-secondary)" d="M110 42h14m-7-7v14M365 134h10m-5-5v10"/>
    </svg>
  </div>;
}
function SectionTitle({eyebrow,title,description,action}) {
  return <header className="as-section-title"><div><p className="as-kicker">{eyebrow}</p><h2>{title}</h2>{description&&<p>{description}</p>}</div>{action}</header>;
}
function Drafts({drafts,status,refresh,onCreate}) {
  return <section className="as-section"><SectionTitle eyebrow="LOCAL LIBRARY" title="本机作品" description="这里保存着当前浏览器中的场景草稿和代码世界。" action={<button className="as-button as-ghost" onClick={refresh}>刷新</button>}/>
    {status==='loading'?<p role="status" className="as-empty">正在读取本机作品…</p>:status==='error'?<p role="alert" className="as-empty">部分本机作品读取失败，已保留成功读取的记录。可刷新重试。</p>:null}
    {drafts.length?<div className="as-drafts">{drafts.map(d=><a key={d.kind+':'+d.id} href={draftUrl(d)}>{d.kind==='code-project'?<Picture src={null} worldId={d.id} className="as-draft-picture"/>:<IconFile/>}<div><strong>{d.name||d.id}</strong><small>{d.kind==='code-project'?'代码世界':'创作草稿'} · {d.updatedAt?new Date(d.updatedAt).toLocaleString('zh-CN'):'本机保存'}</small></div><span>打开 ↗</span></a>)}</div>:status!=='loading'&&<div className="as-empty as-library-empty"><IconFile/><h3>还没有保存的作品</h3><p>从空白场景开始，或打开一个现成的世界。在 Studio 中保存后，就能在这里继续编辑。</p><div className="as-actions"><button className="as-button" onClick={onCreate}>创建世界</button><a className="as-button as-ghost" href={productUrl('worlds')}>浏览现有世界</a></div></div>}
  </section>;
}
const GUIDE_ICONS=[IconCube,IconOrbit,IconGrid,IconGenerate,IconMcp,IconSparkle];
const GUIDES=[
  ['从第一个世界开始','5 步实操 · 切换视角，放置、移动物体并保存草稿。',LINKS.create+'&lesson=first&draftName=我的第一个世界'],
  ['体验世界交互','通过 Starter 学习真实对象交互。',LINKS.starter],
  ['编写 Three.js 世界','查看原生代码、多文件工程、Shader 示例。',LINKS.examples],
  ['生成与资源管理','从图片开始生成模型，再把它放入场景。',LINKS.generate],
  ['智能体与 MCP','查看真实智能体任务与连接状态。',LINKS.agent],
  ['物理与渲染实验','进入 Observatory，探索已有技术实验。',LINKS.observatory]
];

function GalleryFilters({label,options,selected,onSelect,query,onQuery,count,unit}){
  const inputRef=useRef(null);
  const reset=()=>{
    onSelect('全部');
    onQuery('');
    inputRef.current.focus();
  };
  return <div className="as-gallery-controls">
    <div className="as-filterbar">
      <div className="as-filters" role="group" aria-label={label+'分类'}>
        {options.map(option=><button key={option} aria-pressed={option===selected}
          onClick={()=>onSelect(option)}>{option}</button>)}
      </div>
      <input ref={inputRef} type="search" aria-label={'搜索'+label} placeholder={'搜索'+label+'…'}
        value={query} onChange={event=>onQuery(event.target.value)}/>
    </div>
    <div className="as-count">
      <span role="status">{count} {unit}</span>
      {(selected!=='全部'||query) && <button onClick={reset}>重置筛选</button>}
    </div>
  </div>;
}

export default function ProductApp(){
  const [view,setView]=useState(()=>readProductRoute(location));
  const [catalog,setCatalog]=useState(PUBLISHED_CODE_WORLDS),[catalogError,setCatalogError]=useState(false);
  const [drafts,setDrafts]=useState([]),[draftStatus,setDraftStatus]=useState('loading');
  const [refreshKey,setRefreshKey]=useState(0),[query,setQuery]=useState(''),[category,setCategory]=useState('全部'),[worldType,setWorldType]=useState('全部');
  const [concept,setConcept]=useState(null),[searchOpen,setSearchOpen]=useState(false),[search,setSearch]=useState('');
  const [createOpen,setCreateOpen]=useState(false),[draftName,setDraftName]=useState('');
  const detailRef=useRef(null),searchRef=useRef(null),mainRef=useRef(null),createRef=useRef(null);
  const handleSearchKey = event => {
    if(event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const dialog = event.currentTarget;
    const input = dialog.querySelector('input');
    const fromInput = event.target === input;
    if(event.key === 'Enter' && fromInput && input.value.trim()){
      event.preventDefault();
      dialog.querySelector('.as-search-results a, .as-search-results button')?.click();
      return;
    }
    if(!['ArrowDown','ArrowUp'].includes(event.key)) return;
    const results = [...dialog.querySelectorAll('.as-search-results a, .as-search-results button')];
    const index = results.indexOf(event.target);
    if(!results.length || (!fromInput && index < 0)) return;
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? index + 1 : fromInput ? results.length - 1 : index - 1;
    (results[next] || input).focus();
  };
  const openCreate=(name='')=>{setDraftName(name);setCreateOpen(true);};
  const navigate=(next,event)=>{
    if(event&&(event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey))return;
    event?.preventDefault();history.pushState(null,'',productUrl(next));setView(next);setQuery('');setConcept(null);mainRef.current?.scrollTo(0,0);
  };
  useEffect(()=>{const sync=()=>{setView(readProductRoute(location));setQuery('');setConcept(null);mainRef.current?.scrollTo(0,0);};window.addEventListener('popstate',sync);window.addEventListener('hashchange',sync);return()=>{window.removeEventListener('popstate',sync);window.removeEventListener('hashchange',sync);};},[]);
  useEffect(()=>{const refresh=()=>setRefreshKey(key=>key+1);window.addEventListener('focus',refresh);return()=>window.removeEventListener('focus',refresh);},[]);
  const needsCatalog=view==='home'||view==='worlds'||searchOpen;
  const needsDrafts=view==='home'||view==='files'||searchOpen;
  useEffect(()=>{
    if(!needsCatalog)return;
    const controller=new AbortController();
    loadPublishedCodeWorlds({signal:controller.signal}).then(rows=>{
      if(!controller.signal.aborted){setCatalog(rows);setCatalogError(false);}
    }).catch(()=>{if(!controller.signal.aborted)setCatalogError(true);});
    return ()=>controller.abort();
  },[needsCatalog,refreshKey]);
  useEffect(()=>{
    if(!needsDrafts)return;
    let active=true;
    setDraftStatus('loading');
    Promise.allSettled(stores.map(async([kind,store])=>(await store.list()).map(d=>({...d,kind})))).then(results=>{
      if(!active)return;setDrafts(results.flatMap(result=>result.status==='fulfilled'?result.value:[]).sort((a,b)=>String(b.updatedAt||'').localeCompare(String(a.updatedAt||''))));setDraftStatus(results.some(r=>r.status==='rejected')?'error':'ready');
    });
    return ()=>{active=false;};
  },[needsDrafts,refreshKey]);
  useEffect(()=>{
    const shortcut = event => {
      if(!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
      if(detailRef.current?.open || createRef.current?.open) return;
      event.preventDefault();
      if(searchRef.current?.open){
        searchRef.current.querySelector('input').focus();
        return;
      }
      setSearch('');
      setSearchOpen(true);
    };
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  },[]);
  useEffect(()=>{const dialog=detailRef.current;if(concept&&dialog&&!dialog.open)dialog.showModal();else if(!concept&&dialog?.open)dialog.close();},[concept]);
  useEffect(()=>{const dialog=searchRef.current;if(searchOpen&&dialog&&!dialog.open)dialog.showModal();else if(!searchOpen&&dialog?.open)dialog.close();},[searchOpen]);
  useEffect(()=>{const dialog=createRef.current;if(createOpen&&dialog&&!dialog.open)dialog.showModal();else if(!createOpen&&dialog?.open)dialog.close();},[createOpen]);
  const worlds=useMemo(()=>[...builtin,...catalog],[catalog]);
  const filtered=worlds.filter(w=>matches(query,w.name,w.description)&&(worldType==='全部'||(worldType==='内置场景'?w.kind==='builtin':w.kind!=='builtin')));
  const conceptResults=CONCEPTS.filter(c=>matches(query,c.title,c.english,c.summary)&&(category==='全部'||c.category===category));
  const searchWorlds=searchOpen?worlds.filter(w=>matches(search,w.name,w.description)):[];
  const searchDrafts=searchOpen?drafts.filter(d=>matches(search,d.name)):[];
  const searchConcepts=searchOpen?CONCEPTS.filter(c=>matches(search,c.title,c.english,c.summary)):[];
  const navLink=(id,label,Icon)=><a key={id} href={productUrl(id)} aria-label={label} title={label} aria-current={view===id?'page':undefined} onClick={e=>navigate(id,e)}><Icon aria-hidden="true"/><span>{label}</span></a>;
  return <div className="as-workspace">
    <a className="as-skip" href="#as-main" onClick={e=>{e.preventDefault();mainRef.current?.focus();}}>跳至主要内容</a>
    <aside className="as-sidebar"><a className="as-brand" href="/" onClick={e=>navigate('home',e)}><span className="as-brand-mark"><IconOrbit/></span><span>AgentScape<small>WORLD CREATION</small></span></a>
      <button className="as-search-button" onClick={()=>{setSearch('');setSearchOpen(true);}}><IconSearch/><span>搜索</span><kbd>Ctrl K</kbd></button>
      <nav aria-label="工作台导航"><p className="as-nav-label">工作空间</p>{NAV.map(([id,label,Icon])=>navLink(id,label,Icon))}</nav>
      <nav aria-label="创作工具"><p className="as-nav-label">创作工具</p><a href={LINKS.studio} aria-label="Studio" title="Studio"><IconCube/><span>Studio</span><small>↗</small></a><a href={LINKS.generate} aria-label="生成" title="生成"><IconGenerate/><span>生成</span><small>↗</small></a><a href={LINKS.assets} aria-label="资源库" title="资源库"><IconGrid/><span>资源库</span><small>↗</small></a><a href={LINKS.agent} aria-label="智能体" title="智能体"><IconMcp/><span>智能体</span><small>↗</small></a><a href={LINKS.observatory} aria-label="实验室" title="实验室"><IconOrbit/><span>实验室</span><small>↗</small></a></nav>
      <div className="as-sidebar-bottom"><div className="as-local"><span/> 本机工作空间</div><p>世界由你创造。草稿由你掌控。</p></div>
    </aside>
    <main id="as-main" tabIndex={-1} ref={mainRef} className="as-main">
      <header className="as-topbar"><span className="as-breadcrumb">工作空间 <span>/</span> {NAV.find(row=>row[0]===view)?.[1]}</span><button className="as-mobile-search as-ghost as-button" onClick={()=>setSearchOpen(true)} aria-label="搜索"><IconSearch/></button><button className="as-button" onClick={()=>openCreate()}><IconPlus/> 创建世界</button></header>
      <div className="as-content" key={view}>
      {view==='home'&&<>
        <section className="as-hero"><div className="as-hero-visual"><ConceptArt concept={CONCEPTS[0]} priority/></div><div className="as-hero-copy"><p className="as-kicker">AGENTSCAPE STUDIO</p><h1>创造一个世界。<br/><em>赋予它生命。</em></h1><p>搭建 3D 场景，让智能体在其中探索与互动。</p><div className="as-actions"><a className="as-button" href={LINKS.studio}>进入 Studio ↗</a><a className="as-button as-ghost" href={LINKS.district} title="连接本机持久宿主">继续我的街区</a><a className="as-button as-ghost" href={LINKS.musicHall} title="Open Grand 音乐厅">进入音乐厅</a><a className="as-button as-ghost" href={productUrl('imagination')} onClick={e=>navigate('imagination',e)}>探索灵感</a><a className="as-button as-ghost" href={LINKS.starter}>体验 Starter</a></div></div><div className="as-hero-caption">宇宙孤独　/　概念插画，非运行截图</div></section>
        <section className="as-shortcuts"><button onClick={()=>openCreate()}><IconPlus/><strong>从空白开始</strong><small>新建世界草稿</small></button><a href={LINKS.examples}><IconCube/><strong>探索代码作品</strong><small>原生 Three.js 示例</small></a><a href={LINKS.generate} aria-label="生成" title="生成"><IconGenerate/><strong>生成与构建</strong><small>进入生成工作台</small></a></section>
        <section className="as-section"><SectionTitle eyebrow="01 / RUNNABLE WORLDS" title="探索世界" description="选择场景，进入 Studio 体验或编辑。" action={<a className="as-button as-ghost" href={productUrl('worlds')} onClick={e=>navigate('worlds',e)}>全部世界 ↗</a>}/><div className="as-world-grid">{[...featuredBuiltin.slice(0,3),...catalog.slice(0,3)].map(w=><WorldCard key={w.id} world={w}/>)}</div></section>
        <section className="as-section"><SectionTitle eyebrow="02 / IMAGINATION" title="想象尚不存在的世界" description="从一个故事出发，构思下一个场景。" action={<a className="as-button as-ghost" href="/imagination/" onClick={e=>navigate('imagination',e)}>灵感宇宙 ↗</a>}/><div className="as-concept-grid">{CONCEPTS.slice(0,3).map(c=><ConceptCard key={c.id} concept={c} onOpen={setConcept}/>)}</div></section>
        <Drafts drafts={drafts.slice(0,5)} status={draftStatus} refresh={()=>setRefreshKey(k=>k+1)} onCreate={()=>openCreate()}/>
      </>}
      {view==='worlds'&&<><AtlasHeader eyebrow="WORLD ATLAS / 01" title="世界图鉴" description="选择一个场景，在 Studio 中探索或改造它。"/>
        <GalleryFilters label="世界" options={['全部','内置场景','代码世界']} selected={worldType} onSelect={setWorldType}
          query={query} onQuery={setQuery} count={filtered.length} unit="个世界"/>
        {catalogError&&<p role="alert" className="as-empty">运行时目录读取失败，暂显示最近一次有效目录。<button onClick={()=>setRefreshKey(k=>k+1)}> 重试</button></p>}{filtered.length ? <div className="as-world-grid">{filtered.map(w=><WorldCard key={w.id} world={w}/>)}</div> : <p className="as-empty">没有符合条件的世界。</p>}<a className="as-button as-ghost" href={LINKS.shared}>打开共享世界目录 ↗</a></>}
      {view==='imagination'&&<><AtlasHeader eyebrow="UNBUILT WORLDS / 02" title="想象力的边疆" description="从五个世界的故事、画面和交互构思中寻找灵感。"/>
        <GalleryFilters label="灵感" options={CONCEPT_CATEGORIES} selected={category} onSelect={setCategory}
          query={query} onQuery={setQuery} count={conceptResults.length} unit="个构思"/>
        {conceptResults.length ? <div className="as-concept-grid as-concept-gallery">{conceptResults.map(c=><ConceptCard key={c.id} concept={c} onOpen={setConcept}/>)}</div> : <p className="as-empty">没有符合条件的构思。</p>}<p className="as-note">所有插画为原创程序化概念构图，尚非真实可运行场景。</p></>}
      {view==='files'&&<Drafts drafts={drafts} status={draftStatus} refresh={()=>setRefreshKey(k=>k+1)} onCreate={()=>openCreate()}/>}
      {view==='academy'&&<><div className="as-page-intro"><p className="as-kicker">LEARN / BUILD / EXPERIMENT</p><h1>学习与开发<span>。</span></h1><p>第一次使用？先创建场景，再尝试物体交互和代码开发。</p></div><div className="as-guide-grid">{GUIDES.map(([name,description,href],i)=>{const Icon=GUIDE_ICONS[i];return <a key={href} href={href}><p className="as-kicker"><Icon/> 0{i+1} / {i<2?'入门':i<4?'创作':'进阶'}</p><h2>{name}</h2><p>{description}</p><span>开始 ↗</span></a>})}</div></>}
      <footer className="as-footer"><span>AgentScape / Create · Simulate · Imagine</span><a href={LINKS.observatory}>技术实验室 ↗</a><a href="/?prototype=1">旧版界面原型 ↗</a></footer></div>
    </main>
    <dialog ref={detailRef} className="as-dialog" aria-labelledby="as-concept-title" onClose={()=>setConcept(null)}>{concept&&<><button className="as-dialog-close" aria-label="关闭构思" onClick={()=>setConcept(null)}><IconClose/></button><ConceptArt concept={concept}/><div className="as-detail"><p className="as-kicker">CONCEPT {concept.number} / {concept.english}</p><h2 id="as-concept-title">{concept.title}</h2><p className="as-detail-intro">{concept.summary}</p><h3>世界观</h3><p>{concept.story}</p><h3>交互构思</h3><p>{concept.interaction}</p><h3>实现方向</h3><p>{concept.implementation}</p><div className="as-actions"><a className="as-button" href={LINKS.create+'&draftName='+encodeURIComponent(concept.title)}>以此为灵感创建草稿 ↗</a><button className="as-button as-ghost" onClick={()=>setConcept(null)}>返回图鉴</button></div></div></>}</dialog>
    <dialog ref={searchRef} onKeyDown={handleSearchKey} className="as-dialog as-search-dialog" aria-label="全局搜索" onClose={()=>setSearchOpen(false)}><header><IconSearch/><input autoFocus type="search" placeholder="搜索世界、灵感与本机作品" aria-label="全局搜索" value={search} onChange={e=>setSearch(e.target.value)}/><button aria-label="关闭搜索" onClick={()=>setSearchOpen(false)}><IconClose/></button></header>
      <div className="as-search-meta">
        <span role="status">{searchWorlds.length+searchConcepts.length+searchDrafts.length} 项结果</span>
        <span className="as-search-hint">↑ ↓ 选择　Enter 打开　Esc 关闭</span>
      </div>
      <div className="as-search-results" key={search}>{searchWorlds.length>0&&<h3>世界</h3>}{searchWorlds.map(w=><a key={w.id} href={w.studioUrl}>{w.name}<span>↗</span></a>)}{searchConcepts.length>0&&<h3>灵感</h3>}{searchConcepts.map(c=><button key={c.id} onClick={()=>{setSearchOpen(false);setConcept(c);}}>{c.title}<span>阅读</span></button>)}{searchDrafts.length>0&&<h3>本机作品</h3>}{searchDrafts.map(d=><a key={d.kind+d.id} href={draftUrl(d)}>{d.name}<span>↗</span></a>)}{!searchWorlds.length&&!searchConcepts.length&&!searchDrafts.length&&<p className="as-empty">没有搜索结果。</p>}</div></dialog>
    <dialog ref={createRef} className="as-dialog as-create-dialog" aria-labelledby="as-create-title" onClose={()=>setCreateOpen(false)}>
      <form onSubmit={e=>{e.preventDefault();const name=draftName.trim();if(name)location.assign(LINKS.create+'&draftName='+encodeURIComponent(name));}}>
        <h2 id="as-create-title">创建世界</h2><p>命名你的作品，进入 Studio 开始创作。</p>
        <label htmlFor="as-draft-name">世界名称</label><input id="as-draft-name" autoFocus required maxLength={100} value={draftName} onChange={e=>setDraftName(e.target.value)} placeholder="例如：星辰之间"/>
        <div className="as-actions"><button className="as-button as-ghost" type="button" onClick={()=>setCreateOpen(false)}>取消</button><button className="as-button" type="submit" disabled={!draftName.trim()}>创建</button></div>
      </form>
    </dialog>
  </div>;
}
