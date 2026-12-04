import { AgentScape } from '../../sdk/engine/src/index.ts';
import project from './scene.json';
import './style.css';

const status = document.querySelector('#status');
const buttons = [...document.querySelectorAll('button')];
const assetPicker = document.querySelector('#asset');
const maxUploadBytes = 256 * 1024;
const setBusy = value => {
  buttons.forEach(button => { button.disabled = value; });
  assetPicker.disabled = value;
};
const assetPlans = {
  agent: { label: 'agent', position: [-4, 0, 2] },
  cup: { label: 'cup', position: [-3, 0, 3] },
  table: { label: 'table', position: [0, 0, -3] },
  chair: { label: 'chair', position: [-4, 0, 4] }
};
let scene;
let frameId;
let selectedId;
const updateCount = () => { document.querySelector('#count').textContent = `${scene.observe().objects.length} objects`; };
const selectLatestObject = () => {
  const objects = scene.observe().objects;
  selectedId = objects.at(-1)?.id;
};
async function run(operation) {
  setBusy(true);
  status.textContent = 'Working in the world…';
  try { status.textContent = await operation(); updateCount(); }
  catch (error) { status.textContent = `${error.code || 'ERROR'}: ${error.message}`; }
  finally { setBusy(false); }
}
const describe = (result, message) => result.verification.status === 'verified' ? message : `Not verified: ${result.value?.status || result.status}. Try opening the original scene again.`;
const interact = async input => (await scene.waitJob(scene.interact(input).id)).result;
const createProject = () => ({
  schema: 'agentscape.scene-project', schemaVersion: 1, name: project.name,
  environment: { type: 'builtin', id: 'woodland-workshop' },
  objects: project.objects.map(object => ({ id: object.id, asset: 'builtin://' + object.asset, level: 'physical', transform: { position: object.position } }))
});
try {
  scene = await AgentScape.open({ autoStart: false, canvas: '#viewport', project: createProject() });
  const frame = timestamp => {
    try { scene.frame(timestamp); frameId = requestAnimationFrame(frame); }
    catch (error) { setBusy(true); status.textContent = `Rendering stopped: ${error.message}`; }
  };
  frameId = requestAnimationFrame(frame);
  selectLatestObject();
  updateCount();
  status.textContent = 'Ready. Explore the agent, cup, table and chair, then add more objects.';
  setBusy(false);
  document.querySelector('#pickup').onclick = () => run(async () => describe(await interact({ action: 'pickup', actor: 'helper', target: 'mug' }), 'Verified: the helper is holding the cup.'));
  document.querySelector('#place').onclick = () => run(async () => describe(await interact({ action: 'place', actor: 'helper', target: 'desk', surfaceId: 'top' }), 'Verified: the cup is settled on the table.'));
  document.querySelector('#navigate').onclick = () => run(async () => describe(await interact({ action: 'navigate', actor: 'helper', position: [-3, 0, 5] }), 'Verified: the agent reached a new position.'));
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
    return `Added ${plan.label} “${id}”. Move it to test native transform and physics sync.`;
  });
  document.querySelector('#move').onclick = () => run(async () => {
    if (!selectedId) return 'Add or select an object first.';
    await scene.setTransform({ id: selectedId, transform: { position: [-2, 0, 6] } });
    return `Moved “${selectedId}”; its physics body follows the edit.`;
  });
  document.querySelector('#save').onclick = () => run(async () => {
    const blob = new Blob([JSON.stringify((await scene.save()).value)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'my-world.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (blob.size > maxUploadBytes) return 'World downloaded. This file exceeds the Starter upload limit of 256 KiB. Open the woodland workshop in Studio and import the project JSON there.';
    return 'World downloaded. Open it here after reloading to restore the current composition.';
  });
  document.querySelector('#restore').onclick = () => document.querySelector('#file').click();
  document.querySelector('#file').onchange = event => run(async () => {
    const file = event.target.files[0]; event.target.value = '';
    if (!file) return 'No file selected.';
    if (file.size > maxUploadBytes) throw new Error('Starter accepts saves up to 256 KiB. Open larger project bundles in Studio.');
    const next = await AgentScape.open({ bundle: JSON.parse(await file.text()), canvas: '#viewport', autoStart: false });
    try { scene.close(); } catch (error) { next.close(); throw error; }
    scene = next;
    selectLatestObject();
    return `Restored ${scene.observe().objects.length} objects. Previous action evidence is not reused.`;
  });
} catch (error) { status.textContent = `Unable to start: ${error.message}. Check browser WebGL support and reload.`; }
