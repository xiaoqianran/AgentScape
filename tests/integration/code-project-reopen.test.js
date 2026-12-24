import { expect, it } from 'vitest';
import { AgentScape } from '../../sdk/engine/src/index.ts';

const project = {
  schema:'agentscape.code-project', schemaVersion:1, id:'home', name:'Home',
  source:`export function createProject({THREE, state = {room:'Default'}}) {
    const scene=new THREE.Scene(), room=new THREE.Group(), door=new THREE.Group();
    room.name=state===null?'No room':state.room; door.name='Door'; room.add(door); scene.add(room);
    return { scene, camera:new THREE.PerspectiveCamera(), renderer:{render(){},extensions:{has:()=>false}},
      setup({scene:api}) {
        api.registerStateMachine({id:'door',object:door,initialState:{open:false},
          transitions:[{name:'open',effects:[{field:'open',op:'set',value:true}]}],
          onChange({open}){door.rotation.y=open?1:0;}, verifyVisual({open}){return door.rotation.y===(open?1:0);}});
      }
    };
  }`
};
const open = project => AgentScape.openProject({project,authorized:true,autoStart:false});

it.each([
  ['stored JSON',{state:{room:'Office', options:{units:'m'}}}, 'Office'],
  ['missing state',{},'Default'],
  ['explicit null',{state:null},'No room']
])('reopens authored hierarchy, machine and %s through the public engine',async (_name, fields, roomName) => {
  const first=await open({...project,...fields});
  let fresh;
  try {
    const job=first.scene.interact({action:'custom',target:'door',name:'open'});
    expect((await first.scene.waitJob(job.id)).status).toBe('succeeded');
    await first.scene.addModel({id:'cup',asset:'builtin://cup',position:[1,2,3]});
    const saved=(await first.save()).value;
    first.close();
    fresh=await open(JSON.stringify(saved));
    const door=fresh.scene.native.scene.getObjectByName('Door');
    expect(door.parent.name).toBe(roomName);
    expect(door.rotation.y).toBe(1);
    expect(fresh.scene.inspect('door').state.open).toBe(true);
    expect(fresh.scene.snapshot().objects).toContainEqual(expect.objectContaining({id:'cup',assetId:'cup'}));
    expect(Object.hasOwn(saved,'state')).toBe(Object.hasOwn(fields,'state'));
    expect(saved.state).toEqual(fields.state);
  } finally {first.close();fresh?.close();}
});

it('allows an explicit serializer to clear a previously stored state', async()=>{
  const host=await open({...project,state:{room:'Office'},source:project.source.replace('return { scene,','return { serialize(){return null;}, scene,')});
  try {expect((await host.save()).value.state).toBeNull();} finally {host.close();}
});

it('round-trips opaque optional extension data without activating it, and rejects unknown required versions', async()=>{
  const extension={version:7,required:false,state:{labels:['north']}};
  const runtime={assets:[],snapshot:{schema:'agentscape.scene',schemaVersion:1,
    metadata:{name:'Home',environment:'code-project:home',savedAt:'2026-12-24T00:00:00Z',generator:'fixture'},
    objects:[],assets:[],extensions:{'example.labels':extension}}};
  const host=await open({...project,runtime});let fresh;
  try {
    const saved=(await host.save()).value;
    fresh=await open(JSON.stringify(saved));
    expect((await fresh.save()).value.runtime.snapshot.extensions['example.labels']).toEqual(extension);
    const unsupported=structuredClone(runtime);
    unsupported.snapshot.extensions['example.labels'].required=true;
    await expect(open({...project,runtime:unsupported})).rejects.toThrow('Unsupported scene extension: example.labels v7');
    expect(fresh.scene.inspect('door').state.open).toBe(false);
  } finally {host.close();fresh?.close();}
});
