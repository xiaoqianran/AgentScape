// Listen only after a gesture. Use the committed onsets and touches; playback
// cannot submit a practice result or mutate a resident.
export function practicePlayer(root,draw){
  const button=root.querySelector('button'),listen=root.querySelector('input');
  const status=root.querySelector('output');
  let frame,context,player,initializing,current,session,serial=0;
  function stop(){
    cancelAnimationFrame(frame);player?.pause();draw([],0);status.textContent='';
  }
  async function enable(){
    context??=new AudioContext();const local=context;
    await local.resume();
    if(player)return;
    initializing??=import('../../../../modules/world/content/open-grand/GrandTransport.js')
      .then(m=>m.createGrandTransport(local,local.destination))
      .then(p=>{if(context!==local){p.dispose();throw Error('练习回放已关闭');}player=p;})
      .finally(()=>{if(context===local)initializing=null;});
    await initializing;
  }
  function play(){
    if(!current||!player||context?.state!=='running')return;
    const notes=current.notes;
    const valid=notes?.length>0&&notes.length<=12&&notes.every(n=>
      Number.isInteger(n.midi)&&n.midi>=59&&n.midi<=67&&Number.isFinite(n.velocity)&&n.velocity>=0&&n.velocity<=1&&
      Number.isInteger(n.atMs)&&n.atMs>=0&&n.atMs<=15000);
    if(!valid){status.textContent='练习记录无效';return;}
    stop();
    const timeline=notes.map(n=>({time:n.atMs/1000,midi:n.midi,velocity:Math.max(1,Math.round(127*n.velocity)),duration:.25}));
    player.load({notes:timeline,pedals:[],duration:Math.max(...timeline.map(n=>n.time+n.duration))});
    player.play();status.textContent='播放中 · Open Grand';
    const epoch=++serial;
    function animate(){if(epoch!==serial||!player)return;player.update();const s=player.read();draw(notes,s.time);
      if(s.playing)frame=requestAnimationFrame(animate);else{draw([],0);status.textContent='播放结束';}}
    animate();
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
      serial++;player?.dispose();player=null;initializing=null;
      if(context)void context.close();
      context=null;
    }
  };
}
