import { AgentScape } from '../../sdk/engine/src/index.ts';
import project from './scene.json';
import './style.css';

const status = document.querySelector('#status');
const buttons = [...document.querySelectorAll('button:not(#expand)')];
const assetPicker = document.querySelector('#asset');
const maxUploadBytes = 256 * 1024;
let lessonActive = true;
const intro = document.querySelector('.intro p');
const lessonIntro = intro.textContent;
function describeScene(p) {
  // A saved/restored tutorial keeps the lesson. Imported worlds may contain no cup or desk.
  lessonActive = p?.environment?.id === 'woodland-workshop' &&
    project.objects.filter(o=>['helper','mug','desk'].includes(o.id)).every(o=>p.objects.some(m=>m.id===o.id && m.asset==='builtin://'+o.asset));
  document.querySelector('#lesson-controls').hidden = !lessonActive;
  document.querySelector('#world-name').textContent = p?.name===project.name && lessonActive ? '林间工坊' : p?.name || '已导入的世界';
  intro.textContent = lessonActive ? lessonIntro : '这是你导入的独立世界。可以查看场景、添加物体或下载存档。';
}
const setBusy = value => {
  buttons.forEach(button => { button.disabled = value; });
  assetPicker.disabled = value;
  document.querySelector('#move').disabled = value || !selectedId;
};
const assetPlans = {
  agent: { label: '智能体', position: [-4, 0, 2] },
  cup: { label: '杯子', position: [-3, 0, 3] },
  table: { label: '桌子', position: [0, 0, -3] },
  chair: { label: '椅子', position: [-4, 0, 4] }
};
let scene;

let selectedId;
const updateCount = () => { document.querySelector('#count').textContent = `${scene.observe().objects.length} 个物体`; };
const viewport = document.querySelector('#viewport');
const expand = document.querySelector('#expand');
function setExpanded(value) {
  viewport.classList.toggle('expanded',value);
  document.querySelector('aside').inert = value;
  document.querySelector('header').inert = value;
  expand.setAttribute('aria-pressed',String(value));
  expand.title = value ? '退出放大' : '放大场景';
  expand.setAttribute('aria-label',expand.title);
}
expand.onclick = () => setExpanded(!viewport.classList.contains('expanded'));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && viewport.classList.contains('expanded')) setExpanded(false);
});

const steps = [...document.querySelectorAll('.steps button')];
const completed = new Set();
function updateProgress() {
  const next = steps.find(step => !completed.has(step.id));
  for (const step of steps) {
    const done = completed.has(step.id);
    step.classList.toggle('done',done);
    if (step === next) step.setAttribute('aria-current','step');
    else step.removeAttribute('aria-current');
    step.querySelector('.mark').setAttribute('aria-label',done ? '已验证' : '执行');
  }
  document.querySelectorAll('.meter i').forEach((part,i) => part.classList.toggle('done',i < completed.size));
  document.querySelector('#progress').textContent = completed.size + ' / ' + steps.length;
}
function report(message,state) {
  status.dataset.state = state;
  status.textContent = message;
}
async function run(operation, pending='正在更新场景…', button) {
  setBusy(true);
  button?.setAttribute('aria-busy','true');
  report(pending,'busy');
  try {
    const message = await operation();
    updateCount();
    report(message,'ok');
  } catch (error) {
    report(error.userMessage || '操作未完成，请检查场景或重置后重试。','error');
    console.warn(error);
  } finally {
    button?.removeAttribute('aria-busy');
    setBusy(false);
  }
}
function explain(userMessage) {
  return Object.assign(new Error(userMessage),{userMessage});
}
function practice(id,input,pending,success,failure) {
  const button = document.getElementById(id);
  button.onclick = () => run(async () => {
    const result = await interact(input);
    if (result?.verification?.status !== 'verified') throw explain(failure);
    completed.add(id);
    updateProgress();
    return completed.size === steps.length ? success + ' 三项练习全部完成！' : success;
  },pending,button);
}
const interact = async input => (await scene.waitJob(scene.interact(input).id)).result;
const createProject = () => ({
  schema: 'agentscape.scene-project', schemaVersion: 1, name: project.name,
  environment: { type: 'builtin', id: 'woodland-workshop' },
  objects: project.objects.map(object => ({ id: object.id, asset: 'builtin://' + object.asset, level: 'physical', transform: { position: object.position } }))
});
async function replaceScene(source) {
  const next = await AgentScape.open({ ...source, canvas: '#viewport', autoStart: false });
  try { scene.close(); } catch (error) { next.close(); throw error; }
  scene = next;
  describeScene(source.project || source.bundle.project);
  selectedId = null;
  completed.clear();
  updateProgress();
}
updateProgress();
try {
  scene = await AgentScape.open({ autoStart: false, canvas: '#viewport', project: createProject() });
  const frame = timestamp => {
    try { scene.frame(timestamp); requestAnimationFrame(frame); }
    catch (error) { setBusy(true); report('渲染已停止，请刷新页面重试。','error'); console.error(error); }
  };
  requestAnimationFrame(frame);
  updateCount();
  report('场景已就绪。点击第一步，观察智能体的移动。','ready');
  setBusy(false);
  practice('navigate',{ action:'navigate', actor:'helper', position:[-3,0,5] },
    '智能体正在前往指定位置…','已验证，智能体到达指定位置。','没有到达目标，请检查路径是否被挡住。');
  practice('pickup',{ action:'pickup', actor:'helper', target:'mug' },
    '智能体正在靠近杯子…','已验证，智能体拿起了杯子。','没有拿起杯子，请检查杯子是否可达或已被拿起。');
  practice('place',{ action:'place', actor:'helper', target:'desk', surfaceId:'top' },
    '智能体正在把杯子送到桌边…','已验证，杯子已稳稳放在桌上。','放置未成功，请先拿起杯子，再检查桌面是否有空位。');
  document.querySelector('#reset').onclick = () => {
    if (!window.confirm('重置将清除本次修改和练习进度。确定要重新开始吗？')) return;
    run(async () => {
      await replaceScene({project:createProject()});
      return '已恢复初始场景，可以重新练习。';
    });
  };
  document.querySelector('#add').onclick = () => run(async () => {
    const asset = assetPicker.value;
    const plan = assetPlans[asset];
    const objects = scene.observe().objects;
    const existingIds = new Set(objects.map(object => object.id));
    const assetCount = objects.filter(object => object.asset?.split('/').at(-1) === asset).length;
    let index = assetCount + 1;
    while (existingIds.has(`${asset}_${index}`)) index++;
    const id = `${asset}_${index}`;
    await scene.addModel({ id, asset: `builtin://${asset}`, position: [plan.position[0], plan.position[1], plan.position[2] + index * 0.8] });
    selectedId = id;
    return '已添加' + plan.label + '「' + id + '」。点击移动按钮试试。';
  });
  document.querySelector('#move').onclick = () => run(async () => {
    if (!selectedId) throw explain('请先添加一个物体。');
    await scene.setTransform({ id: selectedId, transform: { position: [-2, 0, 6] } });
    return '已移动「' + selectedId + '」，物理位置已同步。';
  });
  document.querySelector('#save').onclick = () => run(async () => {
    const blob = new Blob([JSON.stringify((await scene.save()).value)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'my-world.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (blob.size > maxUploadBytes) return '世界已下载。文件超过 256 KiB，请在 Studio 中打开。';
    return '已下载 my-world.json。点击「打开存档」即可恢复场景。';
  });
  document.querySelector('#restore').onclick = () => document.querySelector('#file').click();
  document.querySelector('#file').onchange = event => run(async () => {
    const file = event.target.files[0]; event.target.value = '';
    if (!file) return '未选择存档。';
    if (file.size > maxUploadBytes) throw explain('存档超过 256 KiB，请在 Studio 中打开较大的项目包。');
    try { await replaceScene({bundle:JSON.parse(await file.text())}); }
    catch (cause) { throw Object.assign(explain('无法打开存档，请选择有效的世界 JSON 文件。'),{cause}); }
    return '已恢复 ' + scene.observe().objects.length + (lessonActive ? ' 个物体。练习进度已重置。' : ' 个物体。');
  });
} catch (error) {
  report('启动失败，请检查浏览器是否支持 WebGL 2，然后刷新页面。','error');
  console.error(error);
}
