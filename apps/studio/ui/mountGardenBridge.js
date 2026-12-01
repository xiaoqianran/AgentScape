import { createElement, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './gardenBridge.css';

function GardenBridgePanel({world, tools, bridge}) {
  const [built,setBuilt]=useState(bridge.built);
  const [busy,setBusy]=useState(false);
  const [before,setBefore]=useState(false);
  const [error,setError]=useState('');
  const frame=useRef(0);
  const compare=value=>{bridge.compare(value);setBefore(value);};
  useEffect(()=>{
    const release=()=>compare(false);
    const off=bridge.subscribe(setBuilt);
    window.addEventListener('blur',release);
    return ()=>{
      off();window.removeEventListener('blur',release);
      cancelAnimationFrame(frame.current);bridge.compare(false);
    };
  },[bridge]);
  async function build(){
    setBusy(true);setError('');
    try {await tools.call('buildGardenBridge',{});}
    catch(e){setError(e.message);}
    finally{setBusy(false);}
  }
  function focus(){
    cancelAnimationFrame(frame.current);
    const rendering=world.rendering,start=rendering.cameraState();
    const end={position:[26,4.5,26],target:[39,.6,16]};
    const begin=performance.now(),duration=matchMedia('(prefers-reduced-motion: reduce)').matches?0:950;
    function move(now){
      const t=duration?Math.min(1,(now-begin)/duration):1;
      const ease=t*t*(3-2*t);
      const lerp=key=>start[key].map((v,i)=>v+(end[key][i]-v)*ease);
      rendering.applyCameraState({position:lerp('position'),target:lerp('target')});
      if(t<1)frame.current=requestAnimationFrame(move);
    }
    move(begin);
  }
  const h=createElement;
  return h('section',{className:'garden-bridge-task','aria-label':'九曲桥建造'},
    h('strong',{'aria-live':'polite'},before?'建造前 · 荷池南岸':built?'九曲桥已架设':'荷池南岸 · 九曲桥'),
    error && h('span',{role:'alert'},error),
    built ? h('div',null,h('button',{onClick:focus},'查看修改'),h('button',{
      'aria-pressed':before,onPointerDown:e=>{e.currentTarget.setPointerCapture(e.pointerId);compare(true);},
      onLostPointerCapture:()=>compare(false),onPointerUp:()=>compare(false),onPointerCancel:()=>compare(false),
      onKeyDown:e=>{if([' ','Enter'].includes(e.key)){e.preventDefault();compare(true);}},
      onKeyUp:e=>{if([' ','Enter'].includes(e.key))compare(false);},onBlur:()=>compare(false)
    },'按住对比')) : h('button',{disabled:busy,onClick:build},busy?'架设中…':'让 Agent 架桥')
  );
}
export function mountGardenBridge(world,parent,tools){
  const host=document.createElement('div');
  host.className='garden-bridge-host';
  parent.append(host);
  const root=createRoot(host);
  root.render(createElement(GardenBridgePanel,{world,tools,bridge:world.environment.gardenBridge}));
  return {dispose(){root.unmount();host.remove();}};
}
