import overview from './workshop-view-0.webp';
import workshop from './workshop-view-1.webp';
import courtyard from './workshop-view-2.webp';

const previews=[
  [overview,'俯瞰整个场景'],
  [workshop,'近看工作台和告示板'],
  [courtyard,'查看门前小径和花坛']
];

export function workshopViews({controls,viewport,world,enterOrbit,views}) {
  const {camera,controls:orbit}=viewport;
  const events=new AbortController();
  const options={signal:events.signal};
  const make=(parent,tag,text='')=>{
    const el=document.createElement(tag);
    el.textContent=text;
    if(tag==='button') el.type='button';
    parent.append(el);
    return el;
  };
  controls.classList.add('workshop-views');
  const toggle=make(controls,'button','预设视角');
  toggle.setAttribute('aria-label','预设视角');
  const menu=make(controls,'section');
  menu.setAttribute('aria-label','林间工坊视角');
  function expand(open){
    menu.hidden=!open;
    toggle.setAttribute('aria-expanded',String(open));
  }
  expand(false);
  toggle.onclick=()=>expand(menu.hidden);
  document.addEventListener('pointerdown',e=>{if(!controls.contains(e.target))expand(false);},options);
  controls.addEventListener('keydown',e=>{
    if(e.key==='Escape'){expand(false);toggle.focus();e.stopPropagation();}
  },options);
  controls.addEventListener('focusout',e=>{if(e.relatedTarget&&!controls.contains(e.relatedTarget))expand(false);},options);
  make(menu,'strong','林间工坊');
  make(menu,'small','选择镜头后进入轨道视角');
  const list=make(menu,'div');
  let frame=0;
  function cancel(){
    cancelAnimationFrame(frame);
    toggle.textContent='预设视角';
    restore.removeAttribute('aria-pressed');
    for(const button of list.children)button.setAttribute('aria-pressed','false');
  }
  const off=world.events.on('human-view.mode',cancel);
  orbit.addEventListener('start',cancel);
  function go(view,button){
    enterOrbit?.();
    cancel();
    expand(false);
    toggle.focus({preventScroll:true});
    toggle.textContent=view.label;
    button.setAttribute('aria-pressed','true');
    const from=camera.position.clone(), target=orbit.target.clone();
    const to=from.clone().fromArray(view.position), aim=target.clone().fromArray(view.target);
    const start=performance.now();
    const instant=matchMedia('(prefers-reduced-motion: reduce)').matches;
    function move(now){
      const t=instant?1:Math.min(1,Math.max(0,(now-start)/360));
      const progress=t*t*(3-2*t);
      camera.position.lerpVectors(from,to,progress);
      orbit.target.lerpVectors(target,aim,progress);
      orbit.update();
      if(t<1)frame=requestAnimationFrame(move);
    }
    move(start);
    world.events.emit('editor.preset',{label:view.label});
  }
  views.forEach((view,index)=>{
    const [src,description]=previews[index];
    const button=make(list,'button');
    button.setAttribute('aria-label',view.label);
    button.setAttribute('aria-pressed','false');
    const img=make(button,'img');
    img.alt=''; img.src=src;
    make(button,'b',view.label);
    make(button,'small',description);
    button.onclick=()=>go(view,button);
  });
  const custom=make(menu,'footer');
  const restore=make(custom,'button','我的视角');
  const save=make(custom,'button','保存当前视角');
  const key='agentscape.woodland.camera.v1';
  let saved=null;
  try {
    const value=JSON.parse(localStorage.getItem(key));
    if([value?.position,value?.target].every(v=>Array.isArray(v)&&v.length===3&&v.every(Number.isFinite)))saved=value;
  } catch { /* Storage may be disabled. */ }
  restore.disabled=!saved;
  restore.title='返回上次保存在本机的镜头';
  save.title='将当前镜头保存为我的视角，再次保存会更新它';
  restore.onclick=()=>go({...saved,label:'我的视角'},restore);
  save.onclick=()=>{
    const target=orbit.enabled?orbit.target:camera.getWorldDirection(camera.position.clone()).multiplyScalar(5).add(camera.position);
    saved={position:camera.position.toArray(),target:target.toArray()};
    restore.disabled=false;
    try { localStorage.setItem(key,JSON.stringify(saved));save.textContent='已保存 · 更新视角'; }
    catch {save.textContent='仅本次有效 · 更新';}
  };
  return {dispose(){cancel();off?.();events.abort();orbit.removeEventListener('start',cancel);}};
}
