import * as z from 'zod/v4';
import {createHash} from 'node:crypto';
import {canonicalJson} from '../../../../foundation/canonicalJson.js';
import {compileSkillRecipe} from '../../../../application/skills/SkillRecipe.js';
import {managedHostWorld} from '../../../../application/scene/ManagedHostBindings.js';
import {assetAdmission} from '../../../../modules/asset/model/admission.js';
import {portableAssetDefinition} from '../../../../modules/asset/model/AssetInputContracts.js';
import {purposeKey} from '../../../../modules/world/spec/ObjectPurposes.js';

const fail=code=>Object.assign(new Error(code),{code});
const id=z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/);
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const minute=z.int().nonnegative();
const coordinate=z.number().finite().min(-10000).max(10000);
const position=z.tuple([coordinate,coordinate,coordinate]);
const recipeRef=z.strictObject({id,version:z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),sha256:hash});
export const installationLimit=8;
// Read old single-row saves without pretending they had the new proof fields.
export const legacyInstallation=z.strictObject({worldKey:z.string(),visitMinute:minute,digest:z.string().min(1),id:z.string().min(1)});
export const installationApproval=z.strictObject({schemaVersion:z.literal(2),worldKey:z.uuid(),visitMinute:minute,
  digest:hash,id,draftSha256:hash,recipe:recipeRef,position,need:purposeKey.optional()});
const installed=installationApproval.extend({assetId:z.string().regex(/^asset_[a-f0-9]{64}$/),
  resourceSha256:hash,definitionSha256:hash});
export const installationCollection=z.array(z.union([installed,legacyInstallation])).max(installationLimit);
export const installationDigest=value=>createHash('sha256').update(canonicalJson(value)).digest('hex');
export const recipeIdentity=({recipe,criteria})=>({id:recipe.id,version:recipe.version,sha256:installationDigest({recipe,criteria})});
const same=(a,b)=>canonicalJson(a)===canonicalJson(b);
const ref=r=>r.id+'@'+r.version;
// Earlier approvals had one fixed purpose. New drafts carry their own hint;
// neither the hint nor its saved copy grants permission or an effect.
export const installationPurpose=r=>({need:r.need??'enjoyment',recipe:r.recipe.id,version:r.recipe.version});

export function readInstallations(record,gameMinute){
  if(!record)return [];
  if(record.claimedStudioMinute!==undefined&&record.claimedStudioMinute>gameMinute)throw fail('LIFE_INSTALLATION_CONFLICT');
  if(record.installation&&record.installations)throw fail('LIFE_INSTALLATION_CONFLICT');
  const rows=record.installations??(record.installation?[record.installation]:[]);
  if(rows.length>installationLimit||new Set(rows.map(r=>r.id)).size!==rows.length||
    rows.some((r,i)=>r.worldKey!==record.worldKey||r.visitMinute>record.claimedStudioMinute||
      record.claimedStudioMinute===undefined||i>0&&r.visitMinute<=rows[i-1].visitMinute))
    throw fail('LIFE_INSTALLATION_CONFLICT');
  const versions=new Map();
  for(const row of rows)if(row.schemaVersion===2){
    const key=ref(row.recipe),old=versions.get(key);
    if(old&&old!==row.recipe.sha256)throw fail('LIFE_INSTALLATION_CONFLICT');
    versions.set(key,row.recipe.sha256);
  }
  return rows;
}

const savedObject=(record,id)=>record?.bundle.snapshot?.objects?.find(o=>o.id===id);
function sameApproval(row,approval,record){
  if(row.schemaVersion===2){
    const {assetId,resourceSha256,definitionSha256,...prior}=row;
    return same(prior,approval);
  }
  // Legacy rows didn't record a placement/draft/recipe hash. Accept an
  // idempotent repeat only against the exact old visit/report/id and existing
  // object purpose/position. A removed device is an inert tombstone, not a
  // fresh approval; never reinstall it or let it block other installations.
  const object=savedObject(record,row.id);
  return !approval.need&&['worldKey','visitMinute','digest','id'].every(k=>row[k]===approval[k])&&(!object||
    same(object.purposes,[installationPurpose(approval)])&&Math.hypot(...object.transform.position.map((v,i)=>v-approval.position[i]))<1e-4);
}

// A copied/serialized handoff is never an installation grant. The author
// module is loaded only when the host explicitly supplies an approval.
export async function planInstallations(record,catalog,gameMinute){
  const rows=readInstallations(record,gameMinute);
  if(catalog?.installation==null&&catalog?.installations==null)return {rows,pending:null};
  const {readApprovedLifeCatalogue}=await import('../../../agent-host/LifeStudioCreator.js');
  const handoffs=readApprovedLifeCatalogue(catalog);
  let pending=null;
  for(const entry of handoffs){
    const a=entry.approval,old=rows.find(r=>r.id===a.id||r.visitMinute===a.visitMinute);
    if(a.worldKey!==record?.worldKey)throw fail('LIFE_INSTALLATION_CONFLICT');
    if(old){
      if(!sameApproval(old,a,record))throw fail('LIFE_INSTALLATION_CONFLICT');
      continue;
    }
    if(rows.length>=installationLimit)throw fail('LIFE_INSTALLATION_LIMIT');
    if(pending||record.claimedStudioMinute!==a.visitMinute||
      record.bundle.project.objects.some(o=>o.id===a.id)||
      record.receipts.some(r=>r.status==='started')||record.playerRequests?.some(r=>r.status==='started')||
      rows.some(r=>r.schemaVersion===2&&ref(r.recipe)===ref(a.recipe)&&r.recipe.sha256!==a.recipe.sha256))
      throw fail('LIFE_INSTALLATION_CONFLICT');
    pending=entry;
  }
  return {rows,pending};
}

// Keep the authority decision in the existing resident affordance adapter.
// A missing/replaced/rebound device does not affect other approved devices;
// an exact saved recipe version must still have a trusted live implementation.
export function installedDeviceGuard(scene,rows,record,catalog){
  const bindings=new Map(),recipes=new Map(),world=managedHostWorld(scene);
  const entityOf=id=>world.store.has(id)?world.store.get(id):null;
  for(const row of rows){
    const object=savedObject(record,row.id);
    const purpose=row.schemaVersion===2?installationPurpose(row):object?.purposes?.length===1&&object.purposes[0].need==='enjoyment'?object.purposes[0]:null;
    const assetId=row.schemaVersion===2?row.assetId:object?.assetId;
    const entity=entityOf(row.id),descriptor=record?.bundle.assets?.find(a=>a.id===assetId);
    // The enclosing package already validates the actual bytes against this
    // descriptor. Its identity alone cannot promise the approved contents.
    const exactResource=row.schemaVersion!==2||descriptor?.sha256===row.resourceSha256&&
      installationDigest(descriptor.definition)===row.definitionSha256&&entity&&
      installationDigest(portableAssetDefinition(entity.manifest))===row.definitionSha256;
    bindings.set(row.id,{purpose,assetId,recipeSha:row.recipe?.sha256,entity:exactResource?entity:null});
  }
  const needed=new Set([...bindings.values()].filter(b=>b.purpose).map(b=>b.purpose.recipe+'@'+b.purpose.version));
  for(const entry of catalog?.recipes??[]){
    const recipe=entry.recipe;
    if(!needed.has(recipe.id+'@'+recipe.version))continue;
    const normalized=compileSkillRecipe(recipe,entry.criteria);
    const identity=recipeIdentity(normalized);
    recipes.set(ref(identity),identity.sha256);
  }
  return target=>{
    if(world.disposed||scene.getLifecycleState()==='closed')return false;
    const binding=bindings.get(target);
    if(!binding)return true;
    if(!binding.purpose||!binding.assetId||!binding.entity)return false;
    const digest=recipes.get(binding.purpose.recipe+'@'+binding.purpose.version);
    if(!digest||binding.recipeSha&&binding.recipeSha!==digest)return false;
    const entity=entityOf(target);
    return Boolean(entity===binding.entity&&entity.active!==false&&entity.assetId===binding.assetId&&same(entity.purposes??null,[binding.purpose]));
  };
}

// Stage in the unopened fresh host scene, and inspect the actual registered
// root and moving-part colliders. A tiny resting/contact tolerance is not
// a grant to place through other objects or the environment.
export async function installApprovedDevice(scene,entry){
  const {approval,object}=entry;
  if(object.id!==approval.id||!same(object.position,approval.position)||
    !same(object.purposes,[installationPurpose(approval)])||installationDigest(object.asset)!==approval.draftSha256||
    !same(recipeIdentity(entry.recipe),approval.recipe))throw fail('LIFE_INSTALLATION_PROOF_REQUIRED');
  const added=await scene.addModel(object);
  if(added.status!=='succeeded')throw fail('LIFE_AFFORDANCE_OBJECT_REJECTED');
  const world=managedHostWorld(scene),physics=world.physics,record=world.store.get(approval.id),body=physics.entries.get(approval.id);
  if(!record||!body?.body||!physics.solverEnabled||!physics.backend.hasCapability('collision')||
    assetAdmission(record.manifest).layers.runtime.status!=='ready'||!same(record.purposes,[installationPurpose(approval)]))
    throw fail('LIFE_AFFORDANCE_OBJECT_REJECTED');
  const backend=physics.backend,colliders=[body.body,...[...body.parts.values()].map(p=>p.body)].flatMap(b=>backend.colliders(b));
  if(!colliders.length)throw fail('LIFE_INSTALLATION_PLACEMENT_BLOCKED');
  backend.syncSceneQueries(physics.world);
  for(const collider of colliders)for(const hit of backend.penetrations(physics.world,collider)){
    if(physics.provenanceOfCollider(hit.other)?.objectId===approval.id)continue;
    if(!Number.isFinite(hit.distance)||hit.distance<-.005)
      throw Object.assign(fail('LIFE_INSTALLATION_PLACEMENT_BLOCKED'),{details:{id:approval.id,
        against:physics.provenanceOfCollider(hit.other),distance:hit.distance}});
  }
  const bundle=(await scene.save()).value,actual=bundle.snapshot.objects.find(o=>o.id===approval.id);
  const descriptor=bundle.assets.find(a=>a.id===actual?.assetId);
  if(!actual||actual.assetId!==record.assetId||!descriptor)throw fail('LIFE_AFFORDANCE_OBJECT_REJECTED');
  return {bundle,row:installed.parse({...approval,assetId:actual.assetId,resourceSha256:descriptor.sha256,
    definitionSha256:installationDigest(descriptor.definition)})};
}
