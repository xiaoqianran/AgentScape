import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {withResidentShiftHost} from '../../apps/life/domain/residents/ShiftHost.mjs';
import {initial,plan,choose} from '../../apps/life/domain/residents/ResidentRuntime.mjs';
for(const policy of process.argv.includes('--duo')?['duo']:[undefined,'utility','goap']){
  const independent=policy==='duo'&&process.argv.includes('--independent');
  const directory=await mkdtemp(join(tmpdir(),'life-compare-')),principal={},playerPrincipal={};
  let minute=0;
  const state0=initial(),finance={canWork:true,wage:12,balance:0,price:8,lampAvailable:true};
  const makePlan=()=>plan(state0,0,'street',finance,policy==='goap'?{music:55,sociability:45,curiosity:50}:undefined);
  const decide=()=>choose(makePlan(),policy==='goap'?undefined:policy);
  for(let i=0;i<1000;i++)await decide();
  const start=performance.now();
  for(let i=0;i<10000;i++)await decide();
  const us=(performance.now()-start)/10;
  try{
    await withResidentShiftHost({directory,principal,playerPrincipal,worldId:'town',ownerId:'owner',
      now:()=>1700000000000+minute*60000,pollMs:86400000,autonomy:{policy,...(independent?{peerProfile:{sociability:0}}:{})}},async h=>{
      let blocked=0,repeats=0,last,state;
      const counts={},otherCounts={},failures={};

      while(minute<7*1440){
        await h.wake(principal);
        const snapshot=h.observe(principal);
        state=snapshot.autonomy;
        if(policy==='duo'){
          const events=[state,snapshot.peerState].map(s=>s.history.at(-1));
          if(events.every(e=>e.minute===minute)){
            const actions=events.map(e=>e.action);
            assert.notDeepEqual(actions,['practice_piano','practice_piano']);
            assert.equal(actions[0]==='meet_peer',actions[1]==='meet_peer');
          }
          for(const [id,s,totals] of [['a',state,counts],['b',snapshot.peerState,otherCounts]]){
            const event=s.history.at(-1);
            if(s.calls!==0||s.next<=minute)throw Error('Invalid schedule');
            if(event.minute!==minute)continue;
            totals[event.action]=(totals[event.action]??0)+1;
            if(event.status==='blocked'){
              if(process.argv.includes('--trace')&&minute<1600)console.log(minute,id,event.action,JSON.stringify(snapshot.positions));
              const key=id+'-'+event.action;
              failures[key]=(failures[key]??0)+1;
            }
          }
          minute=Math.min(state.next,snapshot.peerState.next);
          continue;
        }
        const e=state.history.at(-1);
        if(e?.minute!==minute||state.next<=minute||state.calls!==0)throw Error('Unexpected clock or model usage');
        counts[e.action]=(counts[e.action]??0)+1;
        if(e.status!=='verified')blocked++;
        if(last===e.action)repeats++;
        last=e.action;
        minute=state.next;
      }
      if(policy==='duo'){
        const peer=h.observe(principal).peerState;
        const sum=obj=>Object.values(obj).reduce((a,b)=>a+b,0);
        const attempts=sum(counts)+sum(otherCounts),blocked=sum(failures);
        console.log(JSON.stringify({attempts,verified:attempts-blocked,blocked,failures,counts,otherCounts,
          balance:state.balance,lamp:state.lampInstalled,goal:state.goal,bond:state.bond,
          peerGoal:peer.goal,peerBond:peer.bond,practice:[state.piano?.sessions,peer.piano?.sessions]}));
        if(independent)assert.equal(counts.meet_peer??0,0);
        assert.equal(state.goal,undefined);
        assert.equal(peer.goal,undefined);
        assert.deepEqual(state.bond,peer.bond);
        assert.ok(state.memory.days.length===7&&peer.memory.days.length===7);
        const economy=h.observe(playerPrincipal).economy;
        assert.equal(state.balance,(3-economy.stock)*finance.wage-(state.lampOwned?finance.price:0));
        assert.ok(!state.lampInstalled||state.lampOwned);
        return;
      }
      console.log(JSON.stringify({policy:policy??'baseline',planAndChooseUs:us,bond:state.bond,counts,blocked,repeats,balance:state.balance,lamp:state.lampInstalled,practice:state.piano?.sessions}));
    });
  }finally{await rm(directory,{recursive:true,force:true});}
}
