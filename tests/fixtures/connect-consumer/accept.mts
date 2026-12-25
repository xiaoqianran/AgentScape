// Compiled in a clean Connect-only installation, then executed against the selected server.
import { connect } from 'agentscape3d-connect';

export async function exercise(url: string, token: string) {
  const client = await connect({url, token});
  try {
    const world = (await client.execute('world.create')).data.worldSessionId;
    const before = await client.snapshot(world);
    await client.execute('object.create', {id: 'release_cup', asset:'builtin://cup', position:[4,1,4]},
      {world, expectedRevision:before.revision});
    const {operation, params, options} = await client.prepareUpdate(world, 'release_cup', {position:[5,1,4]});
    const first = await client.execute(operation, params, options);
    const replay = await client.execute(operation, params, options);
    const after = await client.snapshot(world);
    return {world, first, replay, expectedRevision:options.expectedRevision, revision:after.revision};
  } finally { await client.close(); }
}
