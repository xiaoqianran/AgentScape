// Loaded only in the exact-origin, operator-only panel; never on the TV.
export async function bindComputer(command){
 if(!await command('computerAvailable'))return;
 const $=s=>document.querySelector(s),pc=$('#private-computer'),guest=$('#guest'),result=$('#computer-result'),picture=$('#desktop-frame');
 pc.hidden=false;
 const rpc=(action,input)=>command('computer',{action,input});
 function mode(value){$('#close-computer').disabled=!value;$('#cli').hidden=value!=='linux-cli';
   $('#gui').hidden=!value||value==='linux-cli';if(!value)picture.removeAttribute('src');}
 async function act(fn){if(pc.disabled)return;pc.disabled=true;try{await fn();}
   catch{$('#close-computer').disabled=false;result.textContent='操作未确认，不会自动重发。请刷新或断开后重连。';}finally{pc.disabled=false;}}
 const show=f=>picture.src='data:image/png;base64,'+f.png;
 const refresh=async()=>show(await rpc('desktop',{action:'frame'}));
 const input=async op=>{await rpc('desktop',op);await refresh();};
 $('#connect-computer').onclick=()=>act(async()=>{mode();const r=await rpc('connect',guest.value);mode(r.mode);if(r.png)show(r);
   result.textContent=r.png?'桌面已连接。':'已选择无桌面模式，执行时分配算力。';});
 $('#close-computer').onclick=()=>act(async()=>{await rpc('disconnect');mode();result.textContent='会话已释放。';});
 $('#run-computer').onclick=()=>act(async()=>{const r=await rpc('run',$('#program').value);result.textContent='退出码 '+r.exitCode+'\n'+(r.output??'');});
 $('#capture').onclick=()=>act(refresh);$('#send-text').onclick=()=>act(()=>input({action:'type',text:$('#type-text').value}));
 for(const b of pc.querySelectorAll('[data-key]'))b.onclick=()=>act(()=>input({action:'key',key:b.dataset.key}));
 picture.onclick=e=>{const b=picture.getBoundingClientRect();void act(()=>input({action:'click',
   x:Math.floor((e.clientX-b.left)*960/b.width),y:Math.floor((e.clientY-b.top)*540/b.height)}));};
}
