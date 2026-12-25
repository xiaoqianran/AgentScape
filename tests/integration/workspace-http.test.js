import {test, expect} from 'vitest';
import {createScreenServer} from '../../services/workspace-providers/http-server.mjs';
import {httpScreenTransport} from '../../services/workspace-providers/http.mjs';
import {modalHttpWorkspaceProvider} from '../../services/workspace-providers/modal.mjs';
import {openWorkspace} from '../../sdk/extras/workspace.js';

async function start(options={}, closeHook) {
  const events=[], opened=[], headers=[];
  const provider={async open({input}){
    const state={clicks:0,closed:false}; opened.push(state);
    return {capture: async()=>new Blob([String(state.clicks)],{type:'image/png'}),
      click:async()=>{if(!input) throw Error('Read only');state.clicks++;},
      close:async()=>{await closeHook?.();state.closed=true;events.push('close');}};
  }};
  const service=createScreenServer(provider,{authenticate(req){
    headers.push(req.headers);
    return {A:{owner:'a',input:true},B:{owner:'b',input:true},R:{owner:'a',input:false}}[(req.headers.authorization||'').slice(7)];
  },...options});
  await new Promise((ok,fail)=>service.server.once('error',fail).listen(0,'127.0.0.1',ok));
  const url='http://127.0.0.1:'+service.server.address().port;
  return {service,url,headers,events,opened};
}

test('live HTTP transport enforces owner, read grants, dimensions and bounded sessions',async()=>{
  const {service,url,opened}=await start({maxSessions:1});
  const a=httpScreenTransport(url,{token:'A'}),b=httpScreenTransport(url,{token:'B'}),read=httpScreenTransport(url,{token:'R'});
  try {
    await expect(httpScreenTransport(url,{token:'wrong'}).createScreen({})).rejects.toThrow('HTTP 401');
    await expect(read.createScreen({input:true})).rejects.toThrow('HTTP 403');
    await expect(a.createScreen({width:10**9})).rejects.toThrow('HTTP 400');
    await expect(a.createScreen({url:'about:blank'})).rejects.toThrow('HTTP 400');
    const key=await a.createScreen({width:10,height:10,input:true});
    await expect(a.createScreen({})).rejects.toThrow('HTTP 429');
    await expect(b.readFrame(key)).rejects.toThrow('HTTP 404');
    await b.closeScreen(key);expect(opened[0].closed).toBe(false);
    await expect(read.click(key,{x:1,y:1})).rejects.toThrow('HTTP 403');
    await expect(a.click(key,{x:21,y:1})).rejects.toThrow('HTTP 400');
    await a.click(key,{x:0,y:0}); expect(await (await a.readFrame(key)).text()).toBe('1');
    await a.closeScreen(key);expect(opened[0].closed).toBe(true);
    const ro=await a.createScreen({input:false});await expect(a.click(ro,{x:0,y:0})).rejects.toThrow('HTTP 403');
  } finally {await service.close();}
  expect(opened.every(s=>s.closed)).toBe(true);
});

test('Modal HTTP adapter supplies proxy credentials only to configured host; no paid invocation',async()=>{
  const {service,url,headers}=await start();
  try {
    const provider=modalHttpWorkspaceProvider(url,{token:'A',key:'synthetic',secret:'synthetic-secret'});
    const desk=await openWorkspace(provider);expect(await (await desk.capture()).text()).toBe('0');
    expect(headers[0]['modal-key']).toBe('synthetic');expect(headers[0]['modal-secret']).toBe('synthetic-secret');
    await desk.close();
    expect(()=>httpScreenTransport('http://remote.invalid',{token:'A'})).toThrow('HTTPS');
    expect(()=>httpScreenTransport(url+'?token=x',{token:'A'})).toThrow();
  } finally {await service.close();}
});

test('closing a session keeps its resource slot occupied until cleanup finishes',async()=>{
  const began=Promise.withResolvers(),finish=Promise.withResolvers();
  const {service,url,opened}=await start({maxSessions:1},async()=>{began.resolve();await finish.promise;});
  const a=httpScreenTransport(url,{token:'A'});let close;
  try {
    const key=await a.createScreen({});close=a.closeScreen(key);
    await began.promise;expect(opened[0].closed).toBe(false);
    await expect(a.readFrame(key)).rejects.toThrow('HTTP 404');
    await expect(a.createScreen({})).rejects.toThrow('HTTP 429');
    expect(opened).toHaveLength(1);
    finish.resolve();await close;
    const next=await a.createScreen({});expect(opened[0].closed).toBe(true);
    await a.closeScreen(next);
  } finally {finish.resolve();await close;await service.close();}
});

test('failed cleanup stays charged and is reported at service shutdown',async()=>{
  const problem=Error('backend close failed');
  const {service,url,opened}=await start({maxSessions:1},()=>{throw problem;});
  const a=httpScreenTransport(url,{token:'A'});
  try {
    const key=await a.createScreen({});
    await expect(a.closeScreen(key)).rejects.toThrow('HTTP 500');
    await expect(a.createScreen({})).rejects.toThrow('HTTP 429');
    expect(opened).toHaveLength(1);
  } finally {await expect(service.close()).rejects.toMatchObject({errors:[problem]});}
});

test('expired sessions release browser leases; a late close is harmless',async()=>{
  const {service,url,opened}=await start({ttlMs:30});
  try {
    const transport=httpScreenTransport(url,{token:'A'}),key=await transport.createScreen({});
    await expect.poll(()=>opened[0].closed).toBe(true);
    await expect(transport.readFrame(key)).rejects.toThrow('HTTP 404');
    await transport.closeScreen(key);
  } finally {await service.close();}
});

test('failed open, abort and shutdown release capacity and late leases',async()=>{
  const started=Promise.withResolvers(), late=Promise.withResolvers();
  let calls=0,closed=0;
  const second=createScreenServer({async open(){
    if(++calls===1) throw Error('startup failed');
    started.resolve(); await late.promise; return {close(){closed++;}};
  }},{authenticate:()=>({owner:'a'}),maxSessions:1});
  await new Promise(ok=>second.server.listen(0,'127.0.0.1',ok));
  const transport=httpScreenTransport('http://127.0.0.1:'+second.server.address().port,{token:'A'});
  try {
    await expect(transport.createScreen({})).rejects.toThrow('HTTP 500');
    const attempt=transport.createScreen({}).catch(()=>{});await started.promise;
    const shutdown=second.close();late.resolve();await Promise.all([attempt,shutdown]);
    expect(closed).toBe(1);
  } finally {await second.close();}
});
