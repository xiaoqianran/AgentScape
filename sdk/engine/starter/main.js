import { AgentScape } from 'agentscape3d-engine';

const button = document.querySelector('button');
const status = document.querySelector('output');
try {
  const world = await AgentScape.open({canvas:'#app', assetBaseUrl:import.meta.env.BASE_URL});
  window.world = world; // inspect the same world from DevTools
  for (const [id, asset, position] of [
    ['helper','agent',[0,0,7]], ['cup','cup',[0,0,3]], ['table','table',[4,0,3]]
  ]) {
    try {
      const added = await world.addModel({id, asset:'builtin://' + asset, position, level:'physical'});
      if (added.status !== 'succeeded') throw Error(added.diagnostics?.[0]?.code || added.status);
    } catch (error) { throw Error('Cannot load ' + id + ': ' + error.message, {cause:error}); }
  }
  status.textContent = 'Ready';
  button.disabled = false;
  button.onclick = async () => {
    button.disabled = true;
    status.textContent = 'Picking up…';
    try {
      const job = world.interact({action:'pickup', actor:'helper', target:'cup'});
      const { result, status:jobStatus } = await world.waitJob(job.id);
      if (result?.verification?.status !== 'verified') throw Error('Pickup not verified: ' + (result?.diagnostics?.[0]?.code || jobStatus || 'no evidence'));
      status.textContent = 'Verified: helper picked up the cup';
    } catch (error) { status.textContent = error.message; button.disabled = false; }
  };
  if (import.meta.hot) import.meta.hot.dispose(() => world.close());
} catch (error) {
  window.world?.close();
  status.textContent = 'World could not start: ' + error.message + '. Check browser WebGL2 support and the public assets folder.';
  console.error(error);
}
