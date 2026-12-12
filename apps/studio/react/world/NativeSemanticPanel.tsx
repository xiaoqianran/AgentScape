import {useState} from 'react';

export function NativeSemanticPanel({controller,revision,runtimeId,disabled}:{controller:any,revision:number,runtimeId:string,disabled:boolean}){
  const [page,setPage]=useState<any>(null);
  const [query,setQuery]=useState('');
  const [item,setItem]=useState<any>(null);
  const [label,setLabel]=useState('');
  const [category,setCategory]=useState('');
  const [recognizing,setRecognizing]=useState(false);
  const [probing,setProbing]=useState(false);
  const [probe,setProbe]=useState<any>(null);
  const [analysis,setAnalysis]=useState<any>(null);
  const [mass,setMass]=useState('');
  const [error,setError]=useState('');
  const select=(row:any)=>{
    setProbe(null);setAnalysis(null);setMass('');setItem(row);setLabel(row?.label||'');setCategory(row?.category||'');
  };
  function scan(offset=0,filter=query){
    try{
      const result=controller.semantics({expectedRevision:revision,expectedRuntimeId:runtimeId,
        expectedSceneRevision:offset?page.sceneRevision:controller.scene.getRevision(),query:filter,offset,limit:12});
      setPage({...result,offset,filter});select(result.items[0]);setError('');
    }catch(e){setError(String(e));}
  }
  async function recognize(){
    setRecognizing(true);
    try{
      const updated=await controller.recognizeLocal({expectedRevision:revision,expectedRuntimeId:runtimeId,
        expectedSceneRevision:page.sceneRevision,nodePath:item.nodePath,objectUuid:item.objectUuid});
      setPage({...page,items:page.items.map((row:any)=>row===item?updated:row)});
      select(updated);setError('');
    }catch(e){setError('识别失败，请检查本机视觉服务和对象状态。'+String(e));}
    finally{setRecognizing(false);}
  }
  async function testJoint(){
    setProbing(true);setProbe(null);
    try{
      const result=await controller.probeJoint({expectedRevision:revision,expectedRuntimeId:runtimeId,
        expectedSceneRevision:page.sceneRevision,nodePath:item.nodePath,objectUuid:item.objectUuid,proposedMass:Number(mass)});
      setProbe(result);setError('');
    }catch(e){setError(String(e));}
    finally{setProbing(false);}
  }
  function analyze(){
    try{
      setAnalysis(controller.parts({expectedRevision:revision,expectedRuntimeId:runtimeId,expectedSceneRevision:page.sceneRevision,
        nodePath:item.nodePath,objectUuid:item.objectUuid,proposedMass:mass?Number(mass):undefined}));
      setError('');
    }catch(e){setAnalysis(null);setError(String(e));}
  }
  function review(reset=false){
    const target={expectedRevision:revision,expectedRuntimeId:runtimeId,expectedSceneRevision:page.sceneRevision,
      nodePath:item.nodePath,objectUuid:item.objectUuid};
    try{
      controller.reviewSemantic({...target,category,label,reset});
      const updated=controller.semantics(target).items[0];
      setPage({...page,items:page.items.map((row:any)=>row===item?updated:row)});
      select(updated);setError('');
    }catch(e){setError(String(e));}
  }
  return <details className="native-semantic-panel">
    <summary>物品语义与空间关系</summary>
    {controller.session?.semanticRestore&&<small>已恢复 {controller.session.semanticRestore.restored} 条标注 · 跳过 {controller.session.semanticRestore.skipped.length} 条</small>}
    <fieldset disabled={recognizing||probing} style={{border:0,margin:0,padding:0,minWidth:0}}>
    <p>扫描当前帧。保存世界状态可保留身份唯一的修正。候选动作不会自动启用。</p>
    <div className="native-world-search">
      <input aria-label="筛选物品语义" placeholder="名称、类别或绑定 ID" maxLength={120} value={query} onChange={e=>setQuery(e.target.value)}/>
      <button type="button" disabled={disabled} onClick={()=>scan()}>扫描场景</button>
    </div>
    {error&&<p role="alert">{error}</p>}
    {page&&<>
      <small>命中 {page.totalMatches} / {page.scannedNodes} 个节点 · 缺少边界 {page.missingBounds} {page.truncated?'· 扫描已截断':''}</small>
      <div className="native-semantic-results">{page.items.map((row:any)=>
        <button type="button" key={row.objectUuid} className={row===item?'selected':''} onClick={()=>select(row)}>
          <b>{row.label}</b><small>{row.category} · {row.nodePath}</small>
        </button>)}</div>
      <div className="native-world-search">
        <button type="button" disabled={disabled||!page.offset} onClick={()=>scan(page.offset-12,page.filter)}>上一页</button>
        <button type="button" disabled={disabled||page.nextOffset===null} onClick={()=>scan(page.nextOffset,page.filter)}>下一页</button>
      </div>
    </>}
    {item&&<>
      <p>来源 {item.source} · 置信分 {item.confidence} · {item.binding?.id||'未绑定'}</p>
      {item.instanceCount!==undefined&&<small>共 {item.instanceCount} 个实例，当前标注作用于整批。</small>}
      {item.geometryHint&&<div className="native-geometry-hint">
        <p>几何线索 · 竖直薄板的原点靠近侧边，可能是门板。尚未验证转轴和开合。</p>
        <button type="button" disabled={disabled} onClick={()=>setCategory(item.geometryHint.category)}>填入门板类别</button>
      </div>}
      {item.evidence?.length>1&&<details>
        <summary>{new Set(item.evidence.map((e:any)=>e.category)).size>1?'类别有分歧，请复核':'查看分类依据'}</summary>
        {item.evidence.map((e:any)=><div key={e.source}>{e.source} · {e.category} · {e.confidence.toFixed(2)}</div>)}
      </details>}
      <div className="native-world-search">
        <input aria-label="语义名称" value={label} maxLength={100} onChange={e=>setLabel(e.target.value)}/>
        <input aria-label="语义类别" value={category} maxLength={100} onChange={e=>setCategory(e.target.value)}/>
      </div>
      <div className="native-world-search">
        <button type="button" disabled={disabled||!label.trim()||!category.trim()} onClick={()=>review()}>修正语义</button>
        <button type="button" disabled={disabled||item.source!=='review'} onClick={()=>review(true)}>撤销修正</button>
      </div>
      {item.bounds&&<button type="button" disabled={disabled} onClick={()=>void recognize()}>
        {recognizing?'正在识别…':'本机四视角识别'}
      </button>}
      {item.vision&&<div className="native-vision-result">
        <p>视觉候选 · {item.vision.category} · 得分 {item.vision.confidence.toFixed(3)} · {item.vision.model}</p>
        {item.vision.agreement!==undefined&&<small>{item.vision.agreement} / {item.vision.views} 个视角首选一致 · </small>}
        <small>{item.source==='vision'?'已采用视觉类别':item.vision.eligible?'保留已有标注':'仅供复核'}</small>
        <p>点击候选填入类别，确认后再点击「修正语义」。</p>
        {[item.vision,...item.vision.alternatives].filter(a=>a.category!=='unknown').map((a,index)=>
          <button key={index} type="button" disabled={disabled} onClick={()=>setCategory(a.category)}>
            {a.category} · {a.confidence.toFixed(3)}
          </button>)}
      </div>}
      {item.partOf&&<small>所属对象 · {item.partOf.label} ({item.partOf.nodePath})</small>}
      {item.code&&<small>源码 {item.code.entry} · {item.code.variable} · 第 {item.code.line} 行</small>}
      {item.instanceCount===undefined&&(item.type==='Mesh'||['door','drawer'].includes(item.category))&&<div className="native-world-search">
        <input aria-label="假设质量" type="number" placeholder="假设质量 (kg)" min="0" step="any" value={mass} onChange={e=>{setAnalysis(null);setProbe(null);setMass(e.target.value);}}/>
        {item.type==='Mesh'&&<button type="button" disabled={disabled} onClick={analyze}>分析部件</button>}
        {['door','drawer'].includes(item.category)&&<button type="button" disabled={disabled||!(Number(mass)>0&&Number(mass)<=100)} onClick={()=>void testJoint()}>
          {probing?'试验中…':'验证关节'}
        </button>}
      </div>}
      {probe&&<div className="native-probe-result">
        <b>临时关节试验 · 通过 {probe.successful} / {probe.trials.length}</b>
        <p>对照 {probe.obstacleMeshes} 个静态网格 · {probe.movingColliders} 个活动碰撞体。试验未改变原场景。</p>
        {probe.trials.map((trial:any,i:number)=><div key={i}>
          {trial.joint.type==='revolute'?(trial.travel*180/Math.PI).toFixed(0)+'°':trial.travel.toFixed(3)+' m'} ·
          {trial.passed?' 到位并回位':trial.baselinePenetrations?' 初始穿透':' 未通过'}
          {trial.baselineDepth>0&&<div>最大初始穿透 {(trial.baselineDepth*1000).toFixed(1)} mm · {trial.initialContacts[0]?.obstacle?.name}</div>}
          <small> · 锚点 {trial.joint.childAnchor.map((n:number)=>n.toFixed(2)).join(', ')} {trial.actions.flatMap((action:any)=>action.failures).join(' ')}</small>
        </div>)}
      </div>}
      {analysis&&<div>
        <div>几何连通块 {analysis.partCount} · 关节候选 {analysis.parts.reduce((n:number,p:any)=>n+p.jointCandidates.length,0)}{analysis.truncated?'（仅前 32 块）':''}</div>
        <small>假设为动态刚体，搬运预检 · {analysis.carryPreview.eligible?'尺寸与质量符合条件，尚未执行':analysis.carryPreview.reason}</small>
      </div>}
      {item.bounds&&<small>世界包围盒尺寸 {item.bounds.size.map((n:number)=>n.toFixed(3)).join(' × ')}</small>}
      <p>候选动作 · {item.candidates.map((c:any)=>c.action).join('、')||'无'}</p>
      {item.relations.map((r:any)=><div key={r.objectUuid}>
        {({insideBounds:'处于包围盒内',near:'邻近',possiblySupportedBy:'可能由其支撑',possiblySupports:'可能支撑'} as Record<string,string>)[r.kind]} · {r.label} ({r.nodePath})
      </div>)}
    </>}
    </fieldset>
  </details>;
}
