import {it,expect} from 'vitest';
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {coordinate,prepare} from '../../apps/life/domain/residents/ResidentPair.mjs';
import {advance} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';

it('alternates contested piano access and selects a legal alternative',()=>{
  for(const day of [0,1]){
    const minute=day*1440;
    const pair=[0,1].map(()=>prepare(null,{music:100},minute,'music_hall'));
    const choices=coordinate(pair,minute);
    expect(choices[day]).toBe('practice_piano');
    expect(choices[1-day]).not.toBe('practice_piano');
    expect(pair[1-day].intent.ranked.map(x=>x.action)).toContain(choices[1-day]);
    const next=advance(pair[1-day].state,minute,{action:'wait',source:'rule'},true);
    expect(next.goal).toBeUndefined();
  }
});

it('records at most one verified day per goal and respects a declined meeting',()=>{
  const a=prepare(null,{sociability:100,music:0},0,'street');
  const b=prepare(null,{sociability:0},0,'street');
  expect(coordinate([a,b],0)).not.toContain('meet_peer');
  const meeting={action:'meet_peer',source:'rule'};
  const legacy={...a.state,goal:{action:'meet_peer',days:0,target:3}};
  let state=advance(legacy,0,meeting,false);
  expect(state.goal.days).toBe(0);
  for(const minute of [60,120,1440,2880,4320])state=advance(state,minute,meeting,true);
  expect(state.goal).toMatchObject({days:3,lastDay:2});
});

it('commits a shared meeting, separates private views and resumes both clocks',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-duo-'));
  const principal={},a={},b={},playerPrincipal={};
  let minute=0;
  const open=serve=>withResidentShiftHost({directory,principal,playerPrincipal,worldId:'town',ownerId:'owner',
    grants:new Map([[a,'life_resident_a'],[b,'life_resident_b']]),
    now:()=>1700000000000+minute*60000,pollMs:86400000,autonomy:{policy:'duo',profile:{sociability:100},peerProfile:{sociability:100}}},serve);
  try{
    await open(async h=>{
      await h.wake(principal);
      const start=h.observe(principal);
      expect(start.autonomy.history.at(-1).action).toBe('work_cafe');
      expect(start.peerState.bond).toBeUndefined();
      minute=60;
      await h.wake(principal);
      const v=h.observe(principal);
      expect(v.peerState.bond).toEqual({affinity:10,meetings:1,lastDay:0});
      expect(v.autonomy.bond).toEqual(v.peerState.bond);
      expect(v.peerState.goal).toBeUndefined();
      expect(v.autonomy.goal).toBeUndefined();
      expect(h.observe(a)).not.toHaveProperty('peerState');
      expect(h.observe(b)).not.toHaveProperty('autonomy');
      expect(h.observe(playerPrincipal)).not.toHaveProperty('peerState');
      expect(h.observe(playerPrincipal).autonomy).not.toHaveProperty('goal');
      await h.pause(principal,{paused:true,epoch:v.epoch});
    });
    minute=120;
    await open(async h=>{
      await h.wake(principal);
      expect(h.observe(b).peerState.history).toHaveLength(2);
      await h.pause(principal,{paused:false,epoch:h.observe(principal).epoch});
      await h.wake(principal);
      const v=h.observe(principal);
      for(const state of [v.autonomy,v.peerState]){
        expect(state.history.at(-1).minute).toBe(120);
        expect(state.history.at(-1).action).not.toBe('meet_peer');
      }
      expect(v.peerState.bond.meetings).toBe(1);
    });
  }finally{await rm(directory,{recursive:true,force:true});}
},30000);

it('requires mutual preference even if both agents can meet',()=>{
  const invite=prepare(null,{sociability:100},0,'street');
  const busy=prepare(null,{sociability:10,music:100},0,'street');
  expect(invite.intent.choice).toBe('meet_peer');
  expect(busy.intent.ranked.some(r=>r.action==='meet_peer')).toBe(true);
  expect(coordinate([invite,busy],0)).not.toContain('meet_peer');
  expect(coordinate([invite,{...invite,ready:false}],0)[1]).toBeNull();
});

it('changes priorities from outcomes without assigning a daily task',()=>{
  const traits={music:100,sociability:0,curiosity:0};
  const first=prepare(null,traits,0,'street');
  expect(first.intent.choice).toBe('music_hall');
  const blocked=advance(first.state,0,{action:'music_hall',source:'rule'},false);
  const retry=prepare(blocked,traits,10,'street');
  expect(retry.intent.choice).not.toBe('music_hall');
  expect(retry.intent.ranked.find(r=>r.action==='music_hall').reasons.experience).toBeLessThan(0);
  expect(retry.state.goal).toBeUndefined();
  expect(retry.intent.ranked.some(r=>r.mutual)).toBe(false);
  const quiet=prepare(null,{music:0,sociability:0,curiosity:100},0,'street');
  expect(quiet.intent.choice).not.toBe('music_hall');
});

it('starts duo mode through the real host launcher with separately scoped HTTP views',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'life-duo-cli-'));
  const origin='http://127.0.0.1:39015';
  const tokens=Array.from({length:4},()=>randomBytes(24).toString('base64url'));
  let child,closed,timeout;
  try{
    child=spawn(process.execPath,[fileURLToPath(new URL('../../apps/life/host.mjs',import.meta.url))],{
      windowsHide:true,stdio:['ignore','pipe','pipe'],
      env:{...(process.env.SystemRoot?{SystemRoot:process.env.SystemRoot}:{}),
        LIFE_HOST_DIR:directory,LIFE_UI_ORIGIN:origin,LIFE_HOST_PORT:'0',LIFE_AUTONOMY:'duo',
        LIFE_OPERATOR_TOKEN:tokens[0],LIFE_PLAYER_TOKEN:tokens[1],LIFE_A_TOKEN:tokens[2],LIFE_B_TOKEN:tokens[3]}
    });
    let output='',stderr='';
    child.stderr.on('data',chunk=>{stderr+=chunk;});
    closed=new Promise(resolve=>child.once('close',resolve));
    const port=await new Promise((resolve,reject)=>{
      child.stdout.on('data',chunk=>{
        output+=chunk;
        const match=/Life host listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(output);
        if(match)resolve(Number(match[1]));
      });
      child.once('error',reject);
      closed.then(code=>reject(Error('Life host exited before listening ('+code+'): '+stderr)));
      timeout=setTimeout(()=>reject(Error('Life host startup timed out: '+stderr)),15000);
    });
    clearTimeout(timeout);
    const read=async token=>{
      const response=await fetch('http://127.0.0.1:'+port+'/life/state',{
        headers:{Origin:origin,Authorization:'Bearer '+token},signal:AbortSignal.timeout(5000)
      });
      expect(response.status).toBe(200);
      return response.json();
    };
    const [operator,player,a,b]=await Promise.all(tokens.map(read));
    expect(operator).toHaveProperty('peerState');
    expect(operator.autonomy).toHaveProperty('agenda');
    expect(a).not.toHaveProperty('peerState');
    expect(a.autonomy).toHaveProperty('agenda');
    expect(b).not.toHaveProperty('autonomy');
    expect(b).toHaveProperty('peerState');
    expect(player).not.toHaveProperty('peerState');
    expect(player.autonomy).not.toHaveProperty('agenda');
    expect(player.autonomy).not.toHaveProperty('memory');
  }finally{
    clearTimeout(timeout);
    if(child?.pid&&child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');
    if(closed)await closed;
    await rm(directory,{recursive:true,force:true});
  }
},30000);

it('hands a contested instrument to the less recently served resident within the same day',()=>{
  const pair=[0,1].map(()=>prepare(null,{music:100},60,'music_hall'));
  pair[0].state.history=[{action:'practice_piano',minute:0,status:'verified'}];
  expect(coordinate(pair,60)[1]).toBe('practice_piano');
  pair[1].state.history=[{action:'practice_piano',minute:60,status:'verified'}];
  expect(coordinate(pair,60)).not.toContain('practice_piano');
  expect(coordinate(pair,120)[0]).toBe('practice_piano');
});
