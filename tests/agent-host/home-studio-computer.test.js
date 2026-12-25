import {it,expect,vi} from 'vitest';
import {homeStudioComputer} from '../../apps/agent-host/HomeStudioComputer.mjs';

it('needs an explicit owner connection; closes old profile before a switch and denies stale panel input',async()=>{
  const calls=[];const p={close:async o=>calls.push(['close',o]),desktop:async(o,m,op)=>{calls.push([m,o,op]);return {png:'x'};},
    runProject:vi.fn().mockResolvedValue({exitCodes:[0],project:{files:{'studio-output.txt':'2'}}})};
  const u=homeStudioComputer(p,{account:'owner',worldId:'home',actorId:'alice'});
  await expect(u.execute('desktop',{action:'click',x:0,y:0})).rejects.toThrow();
  await expect(u.execute('connect','invalid')).rejects.toThrow();expect(calls).toHaveLength(0);
  await u.execute('connect','linux-cli');expect(await u.execute('run','print(2)')).toEqual({exitCode:0,output:'2'});
  await u.execute('connect','windows-desktop');await u.execute('desktop',{action:'key',key:'save'});
  expect(calls.map(c=>c[0])).toEqual(['close','windows-desktop','windows-desktop']);
  expect(calls[1][1].actor).toBe('alice');expect(calls[1][1].world).toHaveLength(64);
  await u.close();await expect(u.execute('connect','windows-desktop')).rejects.toThrow();
});
