import {useEffect,useState,useLayoutEffect} from 'react';
import {useStudioStore} from '../state/studioStore';
import {frameLessonView, observeLessonOrbit} from '../../authoring/FirstWorldScene.js';
import './FirstWorldLesson.css';

const steps=[
  ['欢迎来到星光浮岛','你的第一份草稿已创建。接下来，给岛中央的观星台放一颗水晶。'],
  ['换个角度看看','在空白处拖动旋转，滚轮缩放。也可以点击左上角的「正面」切换镜头。'],
  ['放置第一个物体','点击下方按钮，在观星台上放置一颗星光水晶。'],
  ['移动刚放好的物体','试着把水晶沿 X 轴移动半格。也可以在「属性」中修改位置并点击「应用」。'],
  ['保存你的世界','把这份草稿保存到当前浏览器。以后可以从「我的世界」继续编辑。'],
  ['第一个世界已保存','你已经学会了切换视角、放置物体和移动物体。继续布置这个世界吧。']
];


const angles=[['全景',9,7,12],['正面',0,3,13],['俯视',0,15,.1]] as const;
export function FirstWorldLesson(props:any){
  const {scene,status}=props;
  const [enabled,setEnabled]=useState(()=>!status.id&&new URLSearchParams(location.search).get('lesson')==='first');
  const setMode=useStudioStore(s=>s.setInteractionMode);
  const world=scene.world;
  function frame(index:number){
    const [,x,y,z]=angles[index];
    setMode('edit');
    frameLessonView(world,[x,y,z]);
  }
  useLayoutEffect(()=>{frame(0);},[world]);
  function exit(){
    setEnabled(false);
    const url=new URL(location.href);
    url.searchParams.delete('lesson');
    history.replaceState(history.state,'',url);
  }
  return <>
    <div className="cabin-views island-angles" aria-label="浮岛视角">
      {angles.map(([title],index)=><button type="button" key={title} onClick={()=>{
        frame(index);world.events.emit('editor.preset',{label:title});
      }}>{title}</button>)}
    </div>
    {enabled&&<Lesson {...props} exit={exit}/>}
  </>;
}

function Lesson({active,controller,scene,commands,status,exit}:any){
  const {world,authoring,editor}=scene;
  const mode=useStudioStore(s=>s.editor.interactionMode);
  const setMode=useStudioStore(s=>s.setInteractionMode);
  const [step,setStep]=useState(0);
  const [compact,setCompact]=useState(false);
  const object='academy-crystal';
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!active)return;

    if(step===4&&status.id&&!status.dirty)setStep(5);
    if(step===1){
      return observeLessonOrbit(world,()=>setStep(2));
    }
    if(step===3||step===4){
      return world.events.on('authoring.changed',()=>{
        const gem=authoring.get(object);
        if(!gem)setStep(2);
        else if(gem.position.x!==0||gem.position.y!==1.36||gem.position.z!==0)setStep(4);
      });
    }
  },[step,active,world,mode,authoring,status.id,status.dirty]);
  useEffect(()=>setError(''),[step]);
  const edit=mode!=='edit'&&step<4;
  async function act(){
    setBusy(true);setError('');
    try{
      if(edit){setMode('edit');return;}
      if(step===0)setStep(1);
      else if(step===2){
        const {addCrystal}=await import('../../authoring/FirstWorldScene.js');
        if(!authoring.get(object))addCrystal(authoring,world);
        editor.selectSelection({source:'authoring',id:object});
        setStep(3);
      }else if(step===3){
        const position=authoring.get(object).position.toArray();
        position[0]+=.5;
        await commands.transformAuthoringNode(object,{position});
      }else if(step===4){
        if(!await controller.save())setError('保存失败，请检查「保存与文件」中的提示并重试。');
      }else if(step===5)exit();
    }catch{setError('操作未完成，请重新选择物体或重试。');}
    finally{setBusy(false);}
  }
  if(!active)return null;
  const number=Math.min(step+1,5);
  const label=edit?'进入编辑模式':['开始观察','','放置水晶','沿 X 轴移动 0.5','保存草稿','继续创作'][step];
  return <section className="first-lesson" aria-label="第一个世界入门教程">
    <header>
      <button type="button" aria-expanded={!compact} onClick={()=>setCompact(!compact)}>
        <span>{step===5?'✓':'01'}</span> {compact?steps[step][0]:'第一个世界'} <small>{number} / 5</small>
        <b aria-hidden="true">{compact?'＋':'−'}</b>
      </button>
      {!compact&&step<5&&<button type="button" onClick={exit}>跳过教程</button>}
    </header>
    {!compact&&<>
      <div className="lesson-meter">{steps.slice(0,5).map(([name],i)=><i key={name} title={name} data-lit={i<=step}/>)}</div>
      <div aria-live="polite"><h3>{steps[step][0]}</h3><p>{steps[step][1]}</p></div>
      {error&&<p role="alert">{error}</p>}
      {label&&<button type="button" disabled={busy} onClick={act}>{busy?'处理中…':label}</button>}
    </>}
  </section>;
}
