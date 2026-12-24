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
const ext = (await client.execute('other.extension')).data;
// @ts-expect-error No result type is invented for extensions.
ext.status;
(await client.execute<{ status: string }>('other.extension')).data.status.toUpperCase();
