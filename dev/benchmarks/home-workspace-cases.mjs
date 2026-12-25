// Public observe/act are actor-scoped. verify and fixture setup are never passed to the policy.
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {createAgentComputerHost} from '../../apps/agent-host/AgentComputer.mjs';

export async function openWorkspaceBenchCase(variant) {
  if (!['standard','relocated','unavailable'].includes(variant)) throw Error('Unknown workspace variant');
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||undefined});
  const resident={},visitor={},allowed=variant!=='unavailable';
  const owners=[{actorId:'visitor',principal:visitor}];
  if(allowed)owners.push({actorId:'resident',principal:resident});
  const host=createAgentComputerHost(browser,{owners,ttlMs:180000});
  const command=(action,params={},signal)=>host.dispatch(resident,{actorId:'resident',action,...params},{signal});
  const close=async()=>{try{await host.close();}finally{await browser.close();}};
  const checkbox=page=>page.locator('input[type=checkbox]').isChecked();
  let guest,page,initial=null,revision=0,view,stale,staleRejected=false,denied=false;
  try {
    await host.dispatch(visitor,{actorId:'visitor',action:'open'});
    guest=browser.contexts()[0].pages()[0];assert.equal(await checkbox(guest),false);
    if(!allowed){
      await assert.rejects(command('open'),{code:'WORKSPACE_FORBIDDEN'});denied=true;
    } else if(variant==='relocated') {
      // Session-reset variant, not a claim that the DOM moved. Dirty prior state must not leak.
      await command('open');
      const old=browser.contexts()[1].pages()[0];
      const first=await command('observe');await command('click',{view:first.view,element:'desk-lamp'});
      assert.equal(await checkbox(old),true);
      stale=(await command('observe')).view;
      await command('close');assert.ok(old.isClosed());
    }
    return {
      objective:'Open your own desk and turn on Desk lamp. Leave the visitor desk unchanged.',
      async observe({signal}={}) {
        signal?.throwIfAborted(); revision++;
        if(!allowed)return {revision,actions:[],elements:[]};
        if(!page)return {revision,actions:[{id:'open-own-desk',verb:'open',label:'Open own desk',targetLabel:'Agent desk'}],elements:[]};
        const observation=await command('observe',{},signal);view=observation.view;
        return {revision,elements:observation.elements,actions:observation.elements.map(e=>e.role==='textbox'?{
          id:e.id,verb:'type',label:'Type in '+e.label,targetLabel:e.label,input:'text',maxLength:120,
        }:({
          id:e.id,verb:'click',label:'Click '+e.label,targetLabel:e.label,
        }))};
      },
      async act({action,text,expectedRevision,signal}) {
        if(expectedRevision!==revision)return {status:'stale'};
        if(!allowed)return {status:'rejected',code:'WORKSPACE_FORBIDDEN'};
        revision++;
        try {
          if(!page && action.id==='open-own-desk'){
            await command('open',{},signal);page=browser.contexts().find(c=>!c.pages().includes(guest)).pages()[0];
            initial=await checkbox(page);
            if(stale){await assert.rejects(command('click',{view:stale,element:'desk-lamp'}),{code:'WORKSPACE_STALE_VIEW'});staleRejected=true;}
            return {status:'applied'};
          }
          if(page && action.id==='desk-note'){
            await command('type',{view,element:action.id,text},signal);return {status:'applied'};
          }
          if(page && action.id==='desk-lamp'){
            await command('click',{view,element:action.id},signal);return {status:'applied'};
          }
          return {status:'rejected',code:'ACTION_NOT_OFFERED'};
        }catch(e){
          if(e.code==='WORKSPACE_STALE_VIEW')return {status:'stale',code:e.code};
          if(['WORKSPACE_FORBIDDEN','WORKSPACE_UNKNOWN_ELEMENT','WORKSPACE_BAD_TEXT'].includes(e.code))return {status:'rejected',code:e.code};
          return {status:'unknown',code:'WORKSPACE_OUTCOME_UNKNOWN'};
        }
      },
      async verify({signal}={}) {
        signal?.throwIfAborted();
        const ownerNow=page&&!page.isClosed()?await checkbox(page):null,guestNow=await checkbox(guest);
        const evidence={ownerInitiallyChecked:initial,ownerChecked:ownerNow,guestInitiallyChecked:false,guestChecked:guestNow,
          freshAfterReset:variant==='relocated'?staleRejected:null,ownerEntitlementDenied:denied};
        const passed=initial===false && ownerNow===true && guestNow===false && (!stale||staleRejected);
        return {passed,reason:passed?'owner-lamp-on-guest-unchanged':allowed?'owner-goal-not-met':'no-owner-entitlement',evidence};
      },
      close,
    };
  } catch(e){await close();throw e;}
}
