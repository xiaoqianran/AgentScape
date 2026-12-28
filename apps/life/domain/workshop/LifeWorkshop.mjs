// Trusted Node host. Authenticated actor roles are fixed at composition time.
import {join} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {createAgentComputerHost} from '../../../agent-host/AgentComputer.mjs';
import {bindAgentArtifactFile} from '../../../agent-host/AgentArtifactFile.mjs';
import {bindAgentCreativeTool} from '../../../agent-host/AgentCreativeTool.mjs';
import {runHomeDraft} from '../../../agent-host/HomeDraftRun.mjs';
import {createHomePublication} from '../../../agent-host/HomePublication.mjs';
import {openHomeCollaboration} from '../../../agent-host/HomeCollaboration.mjs';
import {registerHomeAuthorTools,registerHomeReviewerTools} from '../../../agent-host/HomeCollaborationTools.mjs';
import {ownerScopeHash} from '../../../agent-host/OwnerSnapshotFile.mjs';
import {withWorldFileLock} from '../../../shared/node/WorldFileLock.js';
import {withWorkspaceRenderer} from '../../../../services/workspace-providers/local-browser.mjs';
import {bindScreenSight,registerWorkshopScreenReader} from './LifeScreenObservation.mjs';

export const workshopPlaceId='creation_studio',workshopDisplayId='creation_studio_display';
const reviewDisplayId='creation_studio_review',path='gallery.html';
const fail=code=>{throw Object.assign(new Error(code),{code});};

export async function withLifeWorkshop({directory,browser,workspaceBrowser,workspaceBrowserOptions={executablePath:process.env.CHROMIUM_PATH||undefined},roles,authorRole,reviewerRole,screenScene,onDisplay=()=>{}},serve){
  if(!roles?.active(authorRole)||!roles.active(reviewerRole)||authorRole.actorId===reviewerRole.actorId||
      authorRole.owner!==reviewerRole.owner||authorRole.worldId!==reviewerRole.worldId||
      authorRole.worldSessionId!==reviewerRole.worldSessionId||typeof serve!=='function'||typeof onDisplay!=='function'||(screenScene!==undefined&&typeof screenScene!=='function'))
    fail('LIFE_WORKSHOP_FORBIDDEN');
  const {worldId,actorId}=authorRole;
  const root=join(directory,'life-workshop-'+ownerScopeHash(authorRole.owner,worldId));
  await mkdir(root,{recursive:true,mode:0o700});
  // One writer per author in this owner/world, independent of reviewer or browser.
  return withWorldFileLock(join(root,ownerScopeHash(worldId,actorId)+'.mutex.sqlite'),()=>withWorkspaceRenderer(browser,{workspaceBrowser,launchOptions:workspaceBrowserOptions},async renderer=>{
    const ownerPrincipal={},viewerPrincipal={},reviewerDisplay={},reviewerPrincipal={};
    const scope={directory:root,worldId,actorId,principal:ownerPrincipal};
    const host=createAgentComputerHost(renderer,{owners:[{actorId,principal:ownerPrincipal},
      {actorId:reviewerRole.actorId,principal:reviewerPrincipal}],creative:true,ttlMs:3600000});
    const creative=bindAgentCreativeTool(host,scope),draft=bindAgentArtifactFile(host,scope);
    const reviewCreative=bindAgentCreativeTool(host,{actorId:reviewerRole.actorId,principal:reviewerPrincipal});
    let publication,timer,unregisterReader,readGrant=null,busy=false,closed=false,active=Promise.resolve();
    const abort=new AbortController(),captions=new WeakMap();
    const author=()=>{if(closed||!roles.active(authorRole))fail('LIFE_WORKSHOP_FORBIDDEN');};
    const reviewer=()=>{if(closed||!roles.active(reviewerRole))fail('LIFE_WORKSHOP_FORBIDDEN');};
    const notify=active=>Promise.resolve(onDisplay(active)).catch(()=>{});
    function grantExpiry(principal){try{return publication.activeUntil(principal);}catch{return 0;}}
    function expiry(ms){
      clearTimeout(timer);
      const check=()=>{
        if(closed||!roles.active(authorRole)||Date.now()>=ms){readGrant=null;void notify(false);return;}
        timer=setTimeout(check,Math.min(1000,ms-Date.now()));timer.unref();
      };
      check();
    }
    const ttl=ms=>{if(!Number.isSafeInteger(ms)||ms<1||ms>86400000)fail('LIFE_WORKSHOP_BAD_TTL');return Date.now()+ms;};
    const readerLive=role=>!!role&&typeof role==='object'&&roles.active(role)&&role.owner===authorRole.owner&&
      role.worldId===worldId&&role.worldSessionId===authorRole.worldSessionId;
    const call=(action,rest={})=>creative.execute({action,...rest});
    const open=()=>call('open');
    async function source(){const {paths}=await call('list');return paths.includes(path)?(await call('read',{path})).content:'';}
    function guarded(fn){
      author();if(busy)fail('LIFE_WORKSHOP_BUSY');busy=true;
      const work=Promise.resolve().then(fn).finally(()=>{busy=false;});
      active=work.catch(()=>{});return work;
    }
    function write(fn){
      return guarded(async()=>{
        await open();author();
        const before=await host.dispatch(ownerPrincipal,{actorId,action:'artifact.export'});
        try{const result=await fn();author();await draft.save();return result;}
        catch(error){await open();await host.dispatch(ownerPrincipal,{actorId,action:'artifact.import',snapshot:before});throw error;}
      });
    }
    try{
      publication=await createHomePublication(host,{...scope,displays:[
        {displayId:workshopDisplayId,principal:viewerPrincipal,worldId},
        {displayId:reviewDisplayId,principal:reviewerDisplay,worldId},
      ]});
      await open();await draft.load();await publication.restore(ownerPrincipal);
      const pair=await openHomeCollaboration({directory:root,roles,authorRole,reviewerRole,publication,ownerPrincipal,reviewerDisplay});
      // Display grants are resumed only on explicit authorize() in a new host.
      // An outstanding review is cancelled by the existing collaboration ledger.
      const api=Object.freeze({
        author:Object.freeze({
          async read(){return guarded(async()=>{await open();const page=await source();author();return page;});},
          save(content){return write(()=>call('write',{path,content}));},
          create(adapter,prompt){
            if(typeof adapter?.run!=='function'||typeof prompt!=='string'||!prompt.trim()||prompt.length>4000)
              fail('LIFE_WORKSHOP_BAD_TASK');
            return write(async()=>{await runHomeDraft(adapter,creative,prompt+'\nSave the finished private static page to gallery.html. Do not publish.',
              AbortSignal.any([abort.signal,AbortSignal.timeout(60000)]));await open();const page=await source();if(!page)fail('LIFE_WORKSHOP_EMPTY_DRAFT');return page;});
          },
          async preview(){return guarded(async()=>{await open();await call('preview',{path});const frame=await call('frame');author();return frame;});},
          publish({publicText}={}){return guarded(async()=>{await open();author();return publication.publish(ownerPrincipal,{path,publicText});});},
          async authorize(version,grantMs=60000,{readers=[]}={}){return guarded(async()=>{
            if(!Array.isArray(readers)||readers.length>32||new Set(readers).size!==readers.length||
                readers.some(role=>!readerLive(role))||(!screenScene&&readers.length))fail('LIFE_WORKSHOP_FORBIDDEN');
            // Exact scene/actor/surface incarnations are part of the read grant.
            // A same-ID replacement or a reopened scene must be authorized anew.
            const scene=readers.length?screenScene():null;
            const bindings=new Map(readers.map(role=>[role,{actorId:role.actorId,sight:bindScreenSight(scene,role.actorId,workshopDisplayId)}]));
            const current=()=>!readers.length||(screenScene()===scene&&readers.every(role=>readerLive(role)&&bindings.get(role)?.actorId===role.actorId&&bindings.get(role)?.sight?.isCurrent()));
            if(!current())fail('LIFE_WORKSHOP_FORBIDDEN');
            readGrant=null;
            const expiresAt=ttl(grantMs);const r=await publication.grant(ownerPrincipal,{version,displayId:workshopDisplayId,expiresAt});
            try{author();if(!current())fail('LIFE_WORKSHOP_FORBIDDEN');}catch(error){await publication.revoke(ownerPrincipal,workshopDisplayId);await notify(false);throw error;}
            readGrant={version,scene,bindings};expiry(expiresAt);await notify(true);return r;
          });},
          async revoke(){return guarded(async()=>{readGrant=null;try{return await publication.revoke(ownerPrincipal,workshopDisplayId);}
            finally{clearTimeout(timer);await notify(false);}});},
          async offerReview(id,version,grantMs=60000){return guarded(async()=>{
            reviewer();await publication.grant(ownerPrincipal,{version,displayId:reviewDisplayId,expiresAt:ttl(grantMs)});
            return pair.author.offer(id,version);
          });},
          history:pair.author.history,verify:pair.author.verify,cancel:pair.author.cancel,
        }),
        reviewer:Object.freeze({...pair.reviewer,async ownDraft(){
          reviewer();await reviewCreative.execute({action:'open'});const files=await reviewCreative.execute({action:'list'});reviewer();return files;
        }}),
        // The public screen receives pixel bytes only; author role is never serializable.
        async frame(){
          author();if(!grantExpiry(viewerPrincipal))fail('LIFE_WORKSHOP_FORBIDDEN');
          const frame=await publication.frame(viewerPrincipal);author();return frame;
        },
        async readScreen(role,{signal}={}){
          const grant=readGrant;
          const binding=grant?.bindings.get(role),sight=binding?.sight;
          const allowed=()=>!closed&&grant&&readGrant===grant&&binding?.actorId===role?.actorId&&sight?.isCurrent()&&
            screenScene()===grant.scene&&roles.active(authorRole)&&readerLive(role);
          signal?.throwIfAborted();if(!allowed())fail('LIFE_WORKSHOP_FORBIDDEN');
          if(!sight.visible())fail('LIFE_SCREEN_NOT_VISIBLE');
          const proof=await publication.readCaption(viewerPrincipal,grant.version);
          signal?.throwIfAborted();
          if(!allowed())fail('LIFE_WORKSHOP_FORBIDDEN');
          if(!sight.visible())fail('LIFE_SCREEN_NOT_VISIBLE');
          captions.set(proof,()=>!signal?.aborted&&allowed()&&sight.visible()&&publication.isCaptionCurrent(proof));
          return proof;
        },
        isScreenCurrent(proof){
          try{return captions.get(proof)?.()===true;}catch{return false;}
        },
        registerActor(server,role){
          if(role===authorRole){author();registerHomeAuthorTools(server,pair.author);return true;}
          if(role===reviewerRole){reviewer();registerHomeReviewerTools(server,pair.reviewer);return true;}
          return false;
        },
      });
      unregisterReader=registerWorkshopScreenReader(api);
      return await serve(api);
    }finally{
      closed=true;unregisterReader?.();readGrant=null;abort.abort();clearTimeout(timer);await active;await notify(false);publication?.close();await host.close();
    }
  }));
}
