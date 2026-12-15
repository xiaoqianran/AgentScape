import { optionalStorage } from '../../../foundation/browserStorage.js';
import { isStandaloneHost } from '../config/capabilityEntry.js';

const fail = code => Object.assign(new Error(code),{code});
const encodeId = id => {
  if(typeof id!=='string'||!/^[A-Za-z][A-Za-z0-9_-]{0,95}$/.test(id))
    throw fail('WORLD_REPOSITORY_ID_INVALID');
  return encodeURIComponent(id);
};

/** Browser transport only. A missing API means the deployment is static/read-only.
 * Publication is always explicit and requires a bearer token entered by the user.
 */
export class SharedWorldRepository {
  constructor({base='/api/studio/worlds',fetchImpl=globalThis.fetch,storage=optionalStorage('localStorage')}={}) {
    this.base=base;
    this.fetch=fetchImpl.bind(globalThis);
    this.storage=storage;
    this.versions=new Map();
  }
  async request(url,options={}) {
    if(isStandaloneHost())throw fail('WORLD_REPOSITORY_UNCONFIGURED');
    let response;
    try{response=await this.fetch(url,{cache:'no-store',...options});}
    catch{throw fail('WORLD_REPOSITORY_OFFLINE');}
    // A static SPA can serve its index page for an absent /api route.
    if(response.headers?.get?.('content-type')?.toLowerCase().startsWith('text/html') &&
      (response.ok || response.status===404))throw fail('WORLD_REPOSITORY_UNCONFIGURED');
    let body;
    try{body=await response.json();}
    catch{throw fail('WORLD_REPOSITORY_INVALID_RESPONSE');}
    if(!response.ok) throw Object.assign(fail(body.code||'WORLD_REPOSITORY_REQUEST_FAILED'),{commitStatus:body.commitStatus});
    return body;
  }
  async list({kind=null,offset=0,limit=50}={}) {
    const query=new URLSearchParams({offset:String(offset),limit:String(limit)});
    if(kind)query.set('kind',kind);
    return this.request(this.base+'?'+query);
  }
  async get(id) {
    return this.request(this.base+'/'+encodeId(id));
  }
  async openCode(id) {
    const record=await this.get(id);
    if(record.kind!=='code-project')throw fail('WORLD_REPOSITORY_KIND_INVALID');
    const {parseCodeProject}=await import('../../../application/native-scene/CodeProject.js');
    const project=await parseCodeProject(record.content);
    if(project.id!==id)throw fail('WORLD_REPOSITORY_ID_MISMATCH');
    return {...record,content:project};
  }
  async history(id,{offset=0,limit=20}={}) {
    const query=new URLSearchParams({offset:String(offset),limit:String(limit)});
    return this.request(this.base+'/'+encodeId(id)+'/versions?'+query);
  }
  async version(id,version) {
    if(!Number.isSafeInteger(version)||version<1)throw fail('WORLD_REPOSITORY_VERSION_INVALID');
    return this.request(this.base+'/'+encodeId(id)+'/versions/'+version);
  }
  /** CAS rollback creates a new server version, never touching local drafts. */
  async rollback({id,targetVersion,baseVersion,token}={}) {
    if(typeof token!=='string'||!token.trim())throw fail('WORLD_REPOSITORY_AUTH_REQUIRED');
    if(!Number.isSafeInteger(targetVersion)||targetVersion<1)throw fail('WORLD_REPOSITORY_VERSION_INVALID');
    if(!Number.isSafeInteger(baseVersion)||baseVersion<1)throw fail('WORLD_REPOSITORY_BASE_VERSION_REQUIRED');
    const value=await this.request(this.base+'/'+encodeId(id)+'/rollback',{
      method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+token.trim()},
      body:JSON.stringify({targetVersion,baseVersion})
    });
    // Server HEAD now points to the restored snapshot, but the local IndexedDB
    // draft has NOT been updated. Do not advance its optimistic baseVersion:
    // a later local publish must conflict until the user explicitly reloads.
    return this.confirmVisible(value);
  }
  versionKey(id){return 'agentscape.shared-world.version.'+encodeId(id);}
  versionOf(id) {
    const cached=this.versions.get(id);
    if(cached!=null)return cached;
    try{
      const raw=this.storage?.getItem(this.versionKey(id));
      if(!raw)return null;
      const value=JSON.parse(raw);
      return Number.isSafeInteger(value?.version)&&value.version>=1?value.version:null;
    }catch{return null;}
  }
  remember(id,version) {
    if(!Number.isSafeInteger(version)||version<1)throw fail('WORLD_REPOSITORY_VERSION_INVALID');
    this.versions.set(id,version);
    try{this.storage?.setItem(this.versionKey(id),JSON.stringify({version}));}catch{/* Keep in-memory ownership as fallback. */}
    return version;
  }
  async confirmVisible(receipt) {
    if(receipt.commitStatus!=='durability_unknown') return receipt;
    try {
      const version=await this.version(receipt.id,receipt.version);
      return {...receipt,visibilityConfirmed:version.digest===receipt.digest};
    } catch { return {...receipt,visibilityConfirmed:false}; }
  }
  async publish({kind,content,token,baseVersion}={}) {
    if(typeof token!=='string'||!token.trim())throw fail('WORLD_REPOSITORY_AUTH_REQUIRED');
    const id=encodeId(content?.id);
    const version=baseVersion===undefined?this.versionOf(content.id):baseVersion;
    const value=await this.request(this.base+'/'+id,{
      method:'PUT',headers:{'content-type':'application/json','authorization':'Bearer '+token.trim()},
      body:JSON.stringify({kind,baseVersion:version,content})
    });
    this.remember(content.id,value.version);
    return this.confirmVisible(value);
  }
}
