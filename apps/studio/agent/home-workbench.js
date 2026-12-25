const $=s=>document.querySelector(s), command=window.homeCommand;
const controls=$('fieldset'), status=$('output'), html=$('#html');
let saved;
async function act(fn){
  controls.disabled=true;
  try{status.textContent=await fn()??'已完成';}
  catch{status.textContent='操作未完成。请确认工作台仍连接；预览和发布只支持静态 HTML。';}
  finally{controls.disabled=false;update();}
}
function update(){
  const dirty=saved!==html.value;
  $('#preview').disabled=$('#publish').disabled=dirty||!saved;
  $('#author').disabled=dirty;
  if(dirty){$('#image').hidden=true;$('#image').removeAttribute('src');}
}
html.oninput=update;
$('#save').onclick=()=>act(async()=>{await command('save',html.value);saved=html.value;return '草稿已保存，电视未变化。';});
$('#preview').onclick=()=>act(async()=>{const img=$('#image');img.src='data:image/png;base64,'+await command('preview');img.hidden=false;return '仅自己可见';});
$('#publish').onclick=()=>act(async()=>{const v=await command('publish',$('#tv').value);return '已发布版本 '+v.slice(0,12);});
$('#revoke').onclick=()=>act(async()=>{await command('revoke',$('#tv').value);return '已撤销播放';});
$('#view').onclick=()=>act(async()=>{await command('view');return '已打开访客画面';});
$('#author').onclick=()=>act(async()=>{saved=html.value=await command('author',$('#prompt').value);return '居民草稿已保存，尚未发布。';});
function selection(s){
  const select=$('#engine');select.replaceChildren(new Option('手动','manual'));
  if(s.offered)select.add(new Option(s.offered,s.offered));
  if(s.selection!=='manual'&&s.selection!==s.offered)select.add(new Option(s.selection+'（未连接）',s.selection));
  select.value=s.selection;$('#framework').hidden=!s.offered&&s.selection==='manual';
  $('#agent').hidden=!s.canAuthor;
}
$('#engine').onchange=()=>act(async()=>{selection(await command('select',$('#engine').value));return '已保存居民的创作方式';});
await act(async()=>{const s=await command('read');selection(s);$('#resident').textContent=s.world+' / '+s.resident;
  saved=html.value=s.content;$('#agent').hidden=!s.canAuthor;return '工作台已就绪';});

const {bindComputer}=await import('/computer.js');await bindComputer(command);
