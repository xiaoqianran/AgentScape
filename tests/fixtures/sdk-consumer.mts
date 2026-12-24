// Compiled as an external package consumer during sdk:verify:boundaries.
import { attach, type SemanticObject3D } from 'agentscape3d';
import { connect } from 'agentscape3d-engine/client';

const scene = { isScene: true, isObject3D: true };
const mesh = { isObject3D: true, position: { x: 0 }, parent: scene };
const world = attach(scene);
world.register(mesh, { actions: { move: (_, { object }) => { object.position.x++; } } });
world.registerAction(mesh, 'stop', (_, { object }) => { object.position.x = 0; });
world.getObject(mesh)?.position.x;
const byId: SemanticObject3D | null = world.getObject('mesh');
// @ts-expect-error String lookup cannot establish a particular mesh subtype.
byId?.position.x;

const client = await connect({token:'not-a-live-credential'});
const created = await client.execute('world.create');
const id: string = created.data.worldSessionId;
const page = (await client.execute('query.objects', {limit: 1}, {world:id})).data;
page.objects.map(o => o.id.toUpperCase());
const inspected = (await client.execute('object.inspect', {id:'cabinet_01', actor:'agent_01'}, {world:id})).data;
const door = inspected.capabilities.find(c => c.name === 'open');
if (door) {
  const job = (await client.execute('scene.interact', {interaction:{
    action:door.action, actor:'agent_01', target:door.target, name:door.name, source:door.source, partName:door.partName
  }}, {world:id, expectedRevision:page.revision})).data;
  await client.waitTask(id, job.id);
}
const ext = (await client.execute('other.extension')).data;
// @ts-expect-error No result type is invented for extensions.
ext.status;
(await client.execute<{ status: string }>('other.extension')).data.status.toUpperCase();
