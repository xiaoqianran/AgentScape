import {it,expect,vi} from 'vitest';
import {Mesh,BoxGeometry,PerspectiveCamera,Vector3} from 'three';
import {batchEdit,focusObjects,objectsInRect} from '../../apps/studio/editor/SceneSelection.js';

function fixture(){
  const store=new Map();
  for(const [id,x,y,z] of [['a',-2,1,0],['b',1,3,2],['anchor',5,0,-1]]){
    const object=new Mesh(new BoxGeometry());
    object.position.set(x,y,z);
    store.set(id,{object,state:{}});
  }
  store.list=()=>store.entries();
  const camera=new PerspectiveCamera(50,2,.1,100);
  camera.position.set(0,0,10);
  const controls={target:new Vector3(),update:()=>camera.lookAt(controls.target)};
  const runtime={store,rendering:{},mutate:vi.fn((label,execute)=>execute()),
    commands:{transform:vi.fn((id,{position})=>store.get(id).object.position.fromArray(position))}};
  return {camera,controls,runtime,interactionMode:'edit',selectedIds:[...store.keys()],rebindSelection:vi.fn(),
    element:{getBoundingClientRect:()=>({left:50,top:10,width:800,height:400})}};
}

it.each(['x','y','z'])('aligns only %s to the last selected origin in one mutation',async axis=>{
  const editor=fixture();
  const {store,commands,mutate}=editor.runtime;
  const before=store.get('a').object.position.clone();
  await batchEdit(editor,'align',axis);
  before[axis]=store.get('anchor').object.position[axis];
  expect(store.get('a').object.position).toEqual(before);
  expect(mutate).toHaveBeenCalledTimes(1);
  expect(commands.transform.mock.calls.map(([id])=>id)).toEqual(['a','b']);
  expect(editor.rebindSelection).toHaveBeenCalledOnce();
});

it('projects in viewport CSS coordinates in either drag direction and skips hidden or behind-camera objects',()=>{
  const editor=fixture();
  const {store}=editor.runtime;
  store.get('b').object.visible=false;
  store.get('anchor').object.position.set(0,0,15);
  const start={x:300,y:120},end={x:430,y:210};
  expect(objectsInRect(editor,start,end)).toEqual(['a']);
  expect(objectsInRect(editor,end,start)).toEqual(['a']);
  expect(objectsInRect(editor,{x:50,y:10},{x:850,y:410})).toEqual(['a']);
});

it('frames the combined bounds while preserving the viewing direction',()=>{
  const editor=fixture();
  const direction=editor.camera.getWorldDirection(new Vector3());
  focusObjects(editor);
  expect(editor.controls.target.toArray()).toEqual([1.5,1.5,.5]);
  expect(editor.camera.getWorldDirection(new Vector3()).distanceTo(direction)).toBeLessThan(1e-6);
  expect(objectsInRect(editor,{x:50,y:10},{x:850,y:410})).toEqual(editor.selectedIds);
});

it('restores selection when the runtime rolls back a failed group deletion',async()=>{
  const editor=fixture();
  editor.select=vi.fn();
  editor.selectMany=vi.fn();
  editor.runtime.commands.remove=vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false);
  await expect(batchEdit(editor,'delete')).rejects.toThrow('无法删除 b');
  expect(editor.select).toHaveBeenCalledOnce();
  expect(editor.selectMany).toHaveBeenCalledWith(['a','b','anchor']);
});

it('moves the full selection by the snapped handle delta in one history transaction',async()=>{
  const {EditorController}=await import('../../apps/studio/editor/EditorController.js');
  const {runtime,camera,controls}=fixture();
  const element={style:{},addEventListener:vi.fn(),removeEventListener:vi.fn()};
  runtime.rendering={viewport:()=>({camera,controls,element}),addDecoration:vi.fn(),removeDecoration:vi.fn(),setAuthoringSelection:vi.fn()};
  runtime.events={on:vi.fn(),emit:vi.fn()};
  runtime.commands.beginTransform=vi.fn();
  runtime.commands.endTransform=vi.fn();
  runtime.beginMutation=vi.fn(()=>true);
  runtime.commitMutation=vi.fn();
  const editor=new EditorController(runtime);
  try{
    editor.selectMany(['a','b']);
    editor.organization.setSnap(.25);
    expect(editor.transform.translationSnap).toBe(.25);
    editor.transform.dragging=true;
    editor.transform.object.position.set(1.25,3.5,1.75);
    editor.transform.dispatchEvent({type:'objectChange'});
    editor.transform.object.position.set(1.5,3.75,1.5);
    editor.transform.dispatchEvent({type:'objectChange'});
    editor.transform.dragging=false;
    expect(runtime.store.get('a').object.position.toArray()).toEqual([-1.5,1.75,-.5]);
    expect(runtime.commands.beginTransform).toHaveBeenCalledTimes(2);
    expect(runtime.commands.endTransform).toHaveBeenCalledTimes(2);
    expect(runtime.commitMutation).toHaveBeenCalledOnce();
    await editor.organization.change('lock');
    expect(editor.transform.object).toBeUndefined();
    expect(editor.deleteSelected()).toBe(false);
    await editor.organization.change('hide');
    expect(runtime.store.get('b').object.visible).toBe(false);
    await editor.organization.change('show');
    expect(runtime.store.get('b').object.visible).toBe(true);
    await editor.organization.change('unlock');
    expect(editor.transform.object).toBe(runtime.store.get('b').object);
  }finally{editor.dispose();}
});

it('isolates hidden objects by project, shares only snap across projects and accepts legacy object states',async()=>{
  const {SceneOrganization}=await import('../../apps/studio/editor/SceneOrganization.js');
  const storage=new Map();
  vi.stubGlobal('localStorage',{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)});
  try{
    const editor=fixture();
    editor.runtime.events={on:vi.fn(),emit:vi.fn()};
    editor.transform={setTranslationSnap:vi.fn()};
    editor.selectMany=vi.fn();
    editor.selectedIds=['a','b'];
    let key='scene-a';
    const org=new SceneOrganization(editor);
    org.sceneKey=()=>key;
    org.restore();
    await org.change('group');
    await org.change('lock');
    await org.change('hide');
    org.setSnap(0);
    const {store}=editor.runtime;
    expect(Object.keys(store.get('a').state).sort()).toEqual(['studioGroup','studioLocked']);
    const saved=structuredClone(store.get('a').state);
    key='scene-b';
    store.get('a').state={};
    org.restore();
    expect(org.flags('a')).toMatchObject({locked:false,hidden:false,grouped:false});
    expect(store.get('a').object.visible).toBe(true);
    key='scene-a';
    store.get('a').state=saved;
    org.restore();
    expect(org.flags('a')).toMatchObject({locked:true,hidden:true,grouped:true});
    expect(new SceneOrganization(editor).snap).toBe(0);
    org.dispose();
  }finally{vi.unstubAllGlobals();}
});
