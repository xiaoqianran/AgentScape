import {WorldDirectory,WorldStorage} from 'agentscape3d-engine';

const key='agentscape.interactive-home.v1.';
async function storage() {
  const root=await navigator.storage.getDirectory();
  return new WorldStorage(new WorldDirectory(await root.getDirectoryHandle('agentscape-interactive-home-v1',{create:true})));
}
export async function captureHome(home) {
  const store=await storage();
  // Bound native physics and managed entities are in the overlay. The Three host
  // owns the light. Do not serialize a seat lease, a Three UUID or a proof receipt.
  return {root:await home.api.saveOverlay(store),host:{lightOn:home.lamp.read().powered},storage:store};
}
export function publishHome(layout,{root,host}) {
  // Publish the head only after writing the blocks and reopening them successfully.
  localStorage.setItem(key+layout,JSON.stringify({root,host}));
}
export async function readSaved(layout) {
  const raw=localStorage.getItem(key+layout);
  if(!raw)throw Error('No saved home for this layout');
  const {root,host}=JSON.parse(raw);
  if(typeof host?.lightOn!=='boolean'||root?.kind!=='native-overlay')throw Error('Invalid home checkpoint');
  return {root,host,storage:await storage()};
}
export function checkReopened(home) {
  const support=home.api.verify([{id:'on-desk',kind:'relation-exists',subject:'blue-cup',predicate:'ON',object:'study-desk',surfaceId:'top'}]).value.checks[0];
  const door=home.api.inspect('cupboard').actions.find(a=>a.partName==='door'&&a.state)?.state;
  if(!support.verified||home.bulb.visible||!Number.isFinite(door?.coordinate)||Math.abs(door.coordinate-(-1.35))>.08)
    throw Error('Restored cup, lamp or cupboard failed live verification');
  return {desk:support.verified,source:support.evidenceKind,lightOn:home.bulb.visible,
    doorCoordinate:door.coordinate,posture:home.posture.read().posture};
}
