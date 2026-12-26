import {it,expect,vi} from 'vitest';
import {cloudDesk} from '../../apps/agent-host/CloudDesk.mjs';

function setup(){
  const a={owner:'o',worldId:'w',actorId:'a'},b={...a,actorId:'b'};
  const live=new Set([a,b]),notify=vi.fn(),browse=vi.fn(async()=>({title:'page'}));
  const provider={close:vi.fn(),runProject:vi.fn(),desktop:vi.fn(async()=>({png:'YWJj'}))};
  let time=0;
  const desk=cloudDesk({authorRole:a,reviewerRole:b,provider,notify,now:()=>time,
    roles:{active:r=>live.has(r)},domains:['example.com'],browse});
  function tools(role){
    const table={};
    desk.register({registerTool:(name,_,handler)=>{table[name]=handler;}},role);
    return table;
  }
  const writer=tools(a),reader=tools(b);
  return {writer,reader,desk,browse,notify,provider,expire:()=>{time+=61000;},revoke:()=>live.delete(a),
    frame:()=>writer.home_computer_desktop({profile:'linux-desktop',op:{action:'frame'}})};
}

it('keeps review read-only and prevents late delivery or spectator wakeup',async()=>{
  const {reader,desk,frame,provider,expire,revoke}=setup();
  expect(Object.keys(reader)).toEqual(['home_shared_frame']);
  await expect(desk.share('room')).rejects.toThrow();
  await frame();await desk.share('reviewer');
  expect((await reader.home_shared_frame()).content[0].data).toBe('YWJj');
  expect(()=>desk.capture()).toThrow();
  expire();expect((await reader.home_shared_frame()).isError).toBe(true);
  await desk.share('room');expect(desk.capture().size).toBe(3);
  expect((await reader.home_shared_frame()).isError).toBe(true);
  revoke();expect(()=>desk.capture()).toThrow();
  await desk.dispose();expect(provider.desktop).toHaveBeenCalledTimes(1);
});

it('blocks lookalikes, nonstandard ports, credentials and revoked results',async()=>{
  const {writer,browse,revoke,desk}=setup();
  for(const url of ['http://example.com','https://example.com:8080','https://example.com.evil','https://a@example.com']){
    expect((await writer.home_browser_read({url})).isError).toBe(true);
  }
  expect(browse).not.toHaveBeenCalled();
  browse.mockImplementationOnce(async()=>{revoke();return 'private';});
  expect((await writer.home_browser_read({url:'https://example.com'})).isError).toBe(true);
  await desk.dispose();
});
