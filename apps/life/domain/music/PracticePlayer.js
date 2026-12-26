// Listen only after a gesture. Use the committed onsets and touches; playback
// cannot submit a practice result or mutate a resident.
export function practicePlayer(root,draw){
  const button=root.querySelector('button'),listen=root.querySelector('input');
  const status=root.querySelector('output');
  let frame;
  let context,current,session,voices=[];
  function stop(){
    cancelAnimationFrame(frame);draw([],0);
    for(const osc of voices)osc.stop();
    voices=[];
    status.textContent='';
  }
  async function enable(){
    context??=new AudioContext();
    await context.resume();
  }
  function play(){
    if(!current||context?.state!=='running')return;
    const valid=current.notes?.length>0&&current.notes.length<=12&&current.notes.every(n=>
      Number.isInteger(n.midi)&&n.midi>=59&&n.midi<=67&&Number.isFinite(n.velocity)&&n.velocity>=0&&n.velocity<=1&&
      Number.isInteger(n.atMs)&&n.atMs>=0&&n.atMs<=15000);
    if(!valid){status.textContent='练习记录无效';return;}
    stop();
    const start=context.currentTime+.05;
    const notes=current.notes;
    function animate(){
      const time=context.currentTime-start;
      draw(notes,time);
      if(time<notes.at(-1).atMs/1000+.3)frame=requestAnimationFrame(animate);
    }
    animate();
    for(const note of notes){
      const t=start+note.atMs/1000;
      const osc=context.createOscillator(),gain=context.createGain();
      osc.type='triangle';
      osc.frequency.value=440*2**((note.midi-69)/12);
      gain.gain.setValueAtTime(0,t);
      gain.gain.linearRampToValueAtTime(.16*note.velocity,t+.009);
      gain.gain.exponentialRampToValueAtTime(.0001,t+.52);
      osc.connect(gain).connect(context.destination);
      osc.start(t);osc.stop(t+.55);voices.push(osc);
    }
    status.textContent='播放中 · 合成音色';
    voices.at(-1).onended=e=>{
      if(voices.at(-1)===e.target){voices=[];status.textContent='播放结束';}
    };
  }
  const failed=()=>{listen.checked=false;status.textContent='声音未启用，请重试';};
  listen.onchange=()=>listen.checked?enable().catch(failed):stop();
  button.onclick=()=>enable().then(play).catch(failed);
  return {
    update(a,epoch){
      const skill=a?.piano,last=skill?.history.at(-1),next=a?.lesson;
      const fresh=session===epoch&&(skill?.sessions??0)>(current?.sessions??0);
      if(session!==epoch){stop();listen.checked=false;}
      session=epoch;current=skill;
      root.hidden=!next;
      button.disabled=!skill;
      if(!next)return;
      root.querySelector('p').textContent=last?
        '累计 '+skill.sessions+' 次 · '+skill.totalKeys+' 键 ｜ 最近 L'+last.level+' · '+last.bpm+' BPM ｜ 键程达标 '+last.hits+'/'+last.count+' · 平均误差 '+last.errorMm+' mm':'尚未练习';
      root.querySelector('small').textContent='下次 L'+next.level+' · '+next.bpm+' BPM'+(next.focus==null?'':' · 重点复练 MIDI '+next.focus);
      root.querySelector('details').hidden=!skill;
      if(skill)root.querySelector('ol').replaceChildren(...skill.history.slice().reverse().map(r=>{
        const item=document.createElement('li');
        item.textContent='第 '+(r.day+1)+' 天 · L'+r.level+' · '+r.bpm+' BPM · '+r.hits+'/'+r.count+' 键达标 · '+r.errorMm+' mm';
        return item;
      }));
      if(fresh&&listen.checked)play();
    },
    close(){
      stop();listen.checked=false;session=current=null;root.hidden=true;
      if(context)void context.close();
      context=null;
    }
  };
}
