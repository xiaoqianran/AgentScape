// No second runtime: execute on the same foreground Life scene as the player.
export function mountMeeting({meeting,exclusive,writeSave,run,available,idle,conflicted}){
  if(!navigator.locks)return;
  const get=id=>document.getElementById(id),button=get('meeting-action'),label=get('meeting-state');
  get('meeting-tools').hidden=false;
  let attempted=false,stopped=false,unwritten=false;
  const execute=()=>run(async()=>exclusive(async()=>{
    if(stopped||!available())return;
    if(unwritten){await writeSave();unwritten=false;return;}
    if(meeting.state()==='none'){await meeting.schedule();}
    else if(meeting.state()==='due'){
      attempted=true;
      await meeting.attend(()=>!stopped&&available());
    }else return;
    unwritten=true;
    await writeSave();unwritten=false;
  }));
  function draw(auto){
    if(stopped)return;
    if(!idle()){button.disabled=true;return;} // A running Scene job owns its state until it settles.
    const phase=meeting.state();
    label.textContent=conflicted()?'存档已更新，请刷新':unwritten?'尚未保存':({none:'未安排',scheduled:'已安排，一分钟后集合',due:'已到期，等待实际到场',met:'两位居民已在工作室会面'})[phase];
    button.textContent=unwritten?'重试保存':phase==='none'?'安排会面':'继续会面';
    button.hidden=!unwritten&&(phase==='scheduled'||phase==='met');
    button.disabled=!available();
    if(auto&&!unwritten&&!button.disabled&&phase==='due'&&!attempted){
      void execute().finally(()=>draw(false));
    }
  }
  button.onclick=()=>{if(!button.disabled)void execute().finally(()=>draw(false));};
  draw(false);
  const timer=setInterval(()=>draw(true),1000);
  return ()=>{stopped=true;clearInterval(timer);};
}
