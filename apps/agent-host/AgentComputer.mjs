// Trusted Node application adapter. Do not serialize principals, leases or browser handles.
import {randomUUID} from 'node:crypto';
import {localBrowserProvider} from '../../services/workspace-providers/local-browser.mjs';

import {artifactKeys,createArtifacts} from './AgentArtifacts.mjs';
import {ArtifactBrowserFailure,artifactPreview} from './AgentArtifactPreview.mjs';

const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>Agent desk</title><style>body{font:18px system-ui;background:#eff5fa;color:#172b43} label{display:block;padding:8px}</style>
<h1>Agent desk</h1><label><input type="checkbox">Desk lamp</label>
<label>Desk note <input type="text" maxlength="120" autocomplete="off"></label></html>`;
const error = code => Object.assign(new Error(code), {code});
const roles = {'desk-lamp':'checkbox','desk-note':'textbox'};
const names = {'desk-lamp':'Desk lamp','desk-note':'Desk note'};
const wait = {timeout:3000};
function controls(page) {
  const target = id => page.getByRole(roles[id], {name:names[id], exact:true});
  return {
    async observe() {
      const elements = [];
      for (const [id,role] of Object.entries(roles)) {
        const el = target(id);
        if (!await el.isVisible() || !await el.isEnabled()) continue;
        const state = role === 'checkbox' ? {checked:await el.isChecked(wait)} : {value:await el.inputValue(wait)};
        elements.push({id,role,label:names[id],...state});
      }
      return elements;
    },
    click:id => target(id).click(wait),
    type:(id,text) => target(id).fill(text,wait),
  };
}

const commandKeys = {open:[],close:[],observe:[],click:['view','element'],type:['view','element','text']};
function validate(command,creative) {
  const keys=creative && Object.hasOwn(artifactKeys,command?.action) ? artifactKeys : commandKeys;
  if (!command || typeof command !== 'object' || typeof command.action!=='string' || !Object.hasOwn(keys,command.action) ||
      Object.keys(command).some(k => !['actorId','action',...keys[command.action]].includes(k)))
    throw error('WORKSPACE_BAD_COMMAND');
  if (command.action==='type' && (typeof command.text!=='string' || command.text.length>120 ||
      /[\x00-\x1f\x7f-\x9f\u2028\u2029]/u.test(command.text))) throw error('WORKSPACE_BAD_TEXT');
}

// owners are trusted host registrations, NOT model-provided claims. One fresh offline
// context per registered actor; the caller retains ownership of the dedicated browser.
export function createAgentComputerHost(browser,{owners,ttlMs=60000,creative=false}={}) {
  if (typeof creative!=='boolean' || !Array.isArray(owners) || !owners.length || owners.length>32 ||
      !Number.isSafeInteger(ttlMs) || ttlMs<1 || ttlMs>2147483647) throw error('WORKSPACE_BAD_CONFIG');
  const byActor=new Map(), principals=new Set();
  for (const {actorId,principal} of owners) {
    if (typeof actorId!=='string' || !/^[\w.-]{1,128}$/.test(actorId) ||
        !principal || typeof principal!=='object' || byActor.has(actorId) || principals.has(principal))
      throw error('WORKSPACE_BAD_CONFIG');
    byActor.set(actorId,{principal,artifacts:creative?createArtifacts():null,entry:null,reason:'WORKSPACE_NOT_OPEN'}); principals.add(principal);
  }
  const provider=localBrowserProvider(browser,{pageHTML:html,bindControls:page=>({...controls(page),...(creative?artifactPreview(page):{})})});
  let stopped=false,closing;
  function retire(owner,reason) {
    const entry=owner.entry;
    if (!entry) return Promise.resolve();
    if (!entry.closing) {
      owner.reason=reason; entry.view=null; clearTimeout(entry.timer); entry.abort.abort();
      // Release only the original entry. A denied/failed close must not free capacity.
      entry.closing=entry.opening.then(resource=>resource.close(),()=>{}).then(()=>{
        if (owner.entry===entry) owner.entry=null;
      });
    }
    return entry.closing;
  }
  function live(owner,entry) {
    if (entry && owner.entry===entry && entry.expires<=Date.now()) retire(owner,'WORKSPACE_EXPIRED').catch(()=>{});
    if (!entry || entry.closing || owner.entry!==entry) throw error(owner.reason);
  }
  return Object.freeze({
    // Host-only identity check; opening a live workspace is not required to view a publication.
    owns:(principal,actorId)=>!stopped && byActor.has(actorId) && byActor.get(actorId).principal===principal,
    async dispatch(principal,command,{signal}={}) {
      const owner=byActor.get(command?.actorId);
      if (!owner || owner.principal!==principal) throw error('WORKSPACE_FORBIDDEN');
      validate(command,creative); signal?.throwIfAborted();
      if (stopped) throw error('WORKSPACE_HOST_CLOSED');
      const {action}=command;
      if (action==='close') { await retire(owner,'WORKSPACE_NOT_OPEN'); return {status:'closed'}; }
      if (owner.busy) throw error('WORKSPACE_BUSY');
      owner.busy=true;
      try {
        let entry=owner.entry;
        if (action==='open') {
          if (entry?.closing) {await entry.closing; entry=owner.entry;}
          if (stopped) throw error('WORKSPACE_HOST_CLOSED');
          signal?.throwIfAborted();
          if (!entry) {
            entry={abort:new AbortController(),view:null};
            owner.entry=entry; owner.reason='WORKSPACE_NOT_OPEN';
            entry.opening=provider.open({width:480,height:250,input:true,signal:entry.abort.signal});
            try { entry.resource=await entry.opening; }
            catch { await retire(owner,'WORKSPACE_NOT_OPEN'); throw error('WORKSPACE_OPEN_FAILED'); }
            if (!entry.closing) {
              entry.expires=Date.now()+ttlMs;
              entry.timer=setTimeout(()=>retire(owner,'WORKSPACE_EXPIRED').catch(()=>{}),ttlMs);
              entry.timer.unref();
            }
          }
          live(owner,entry);
          if (signal?.aborted) {await retire(owner,'WORKSPACE_NOT_OPEN'); signal.throwIfAborted();}
          return {status:'open'};
        }
        live(owner,entry);
        if (Object.hasOwn(artifactKeys,action)) {
          let result;
          try { result=await owner.artifacts(command,entry); }
          catch (cause) {
            live(owner,entry);
            if (cause instanceof ArtifactBrowserFailure) throw cause;
            if (typeof cause?.code==='string' && cause.code.startsWith('ARTIFACT_')) throw cause;
            throw error('WORKSPACE_READ_FAILED'); // do not expose host browser diagnostics to a model
          }
          live(owner,entry); signal?.throwIfAborted();
          return result;
        }
        const controls=entry.resource.controls;
        if (action==='observe') {
          entry.view=null;
          let elements;
          try {elements=await controls.observe();} catch {live(owner,entry); throw error('WORKSPACE_READ_FAILED');}
          live(owner,entry); signal?.throwIfAborted();
          const view=randomUUID(); // read generation only; never accepted as an actor/session credential
          entry.view={value:view,ids:new Set(elements.map(e=>e.id))};
          return {view,elements};
        }
        if (!entry.view || typeof command.view!=='string' || entry.view.value!==command.view)
          throw error('WORKSPACE_STALE_VIEW');
        if (!entry.view.ids.has(command.element) || (action==='click' ? roles[command.element]!=='checkbox' :
            roles[command.element]!=='textbox')) throw error('WORKSPACE_UNKNOWN_ELEMENT');
        entry.view=null;
        try {
          await controls[action](command.element,command.text);
          live(owner,entry); signal?.throwIfAborted();
        } catch {throw error('WORKSPACE_OUTCOME_UNKNOWN');} // never replay a possibly applied input
        return {status:'sent'}; // not an independent observation of the result
      } finally {owner.busy=false;}
    },
    close() {
      if (!closing) {
        stopped=true;
        closing=Promise.allSettled([...byActor.values()].map(o=>retire(o,'WORKSPACE_HOST_CLOSED'))).then(results=>{
          if(results.some(r=>r.status==='rejected'))throw error('WORKSPACE_CLEANUP_FAILED');
        });
      }
      return closing;
    },
  });
}
