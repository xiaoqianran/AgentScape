import {afterEach,describe,it,expect,vi} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ActorRoleRegistry} from '../../apps/mcp-server/ActorRoleRegistry.js';
import {StudioLiveBridge} from '../../apps/mcp-server/StudioLiveBridge.js';
import {openHomeCollaboration} from '../../apps/agent-host/HomeCollaboration.mjs';

const dirs=[];
afterEach(async()=>{for(const d of dirs.splice(0))await rm(d,{recursive:true,force:true});});
async function house(){
  const directory=await mkdtemp(join(tmpdir(),'home-reviews-'));dirs.push(directory);
  const roles=new ActorRoleRegistry(new StudioLiveBridge());
  const session=roles.bridge.registerAuto(randomUUID(),'house','runtime');
  const grant=actorId=>roles.grant('owner',{worldSessionId:session.worldSessionId,actorId,ttlSeconds:300});
  const gp=grant('author'),gr=grant('reviewer');
  const authorRole=roles.authenticate(gp.token),reviewerRole=roles.authenticate(gr.token);
  const version='1'.repeat(64),ownerPrincipal={},reviewerDisplay={};
  const bytes=Buffer.from('public fixture'),frameHash=createHash('sha256').update(bytes).digest('hex');
  let allowed=true;
  const publication={
    describe:vi.fn(async(p,v)=>{if(p!==ownerPrincipal||v!==version)throw Error('PUBLICATION_NOT_FOUND');return {worldId:'house',actorId:'author',version,frameHash};}),
    frame:vi.fn(async(p,v)=>{if(!allowed||p!==reviewerDisplay||v!==version)throw Error('PUBLICATION_FORBIDDEN');return new Blob([bytes],{type:'image/png'});}),
  };
  const options={directory,roles,authorRole,reviewerRole,publication,ownerPrincipal,reviewerDisplay};
  return {...await openHomeCollaboration(options),version,options,publication,gr,grant,frameHash,
    revokeFrame:()=>{allowed=false;},reopen:()=>openHomeCollaboration(options)};
}
describe('private pair review',()=>{
  it('allows only existing publications and never assigns a frame grant',async()=>{
    const f=await house(),id=randomUUID();
    await expect(f.author.offer(id,'a'.repeat(64))).rejects.toThrow('PUBLICATION_NOT_FOUND');
    await expect(f.author.offer(id,'private.html')).rejects.toThrow();expect(f.reviewer.inbox()).toEqual([]);
    await f.author.offer(id,f.version);await f.reviewer.accept(id);f.revokeFrame();
    await expect(f.reviewer.read(id)).rejects.toThrow('PUBLICATION_FORBIDDEN');
    await expect(f.reviewer.reply(id,'approve')).rejects.toThrow('NOT_READ');
    expect(f.author.history()[0].status).toBe('accepted');
  });
  it('ties responses to actual frame reads and independently verifies their version',async()=>{
    const f=await house(),id=randomUUID();
    await Promise.all([f.author.offer(id,f.version),f.author.offer(id,f.version)]);
    await expect(f.author.offer(id,'a'.repeat(64))).rejects.toThrow('ID_CONFLICT');
    expect(f.reviewer.inbox()).toHaveLength(1);await f.reviewer.accept(id);
    expect(await (await f.reviewer.read(id)).text()).toBe('public fixture');
    const got=await f.reviewer.reply(id,'changes-requested');
    expect(got.reply).toEqual({frameHash:f.frameHash,verdict:'changes-requested'});
    expect(await f.reviewer.reply(id,'changes-requested')).toEqual(got);
    await expect(f.reviewer.reply(id,'approve')).rejects.toThrow('ID_CONFLICT');
    expect((await f.author.verify(id)).verified).toBe(true);expect(f.author.history()).toHaveLength(1);
    expect(f.publication.frame.mock.calls.every(([,v])=>v===f.version)).toBe(true);
  });
  it('does not accept the wrong publisher, world, or self-assignment',async()=>{
    const f=await house(),other={...f.options.reviewerRole};
    await expect(openHomeCollaboration({...f.options,reviewerRole:other})).rejects.toThrow();
    await expect(openHomeCollaboration({...f.options,reviewerRole:f.options.authorRole})).rejects.toThrow();
    for(const data of [{actorId:'other',worldId:'house'},{actorId:'author',worldId:'foreign'}]){
      f.publication.describe.mockResolvedValueOnce({...data,version:f.version,frameHash:f.frameHash});
      await expect(f.author.offer(randomUUID(),f.version)).rejects.toThrow('FORBIDDEN');
    }
  });
  it('decline/cancel repeat safely and an in-flight read cannot complete a cancelled assignment',async()=>{
    const f=await house(),one=randomUUID(),two=randomUUID();await f.author.offer(one,f.version);
    await f.reviewer.decline(one);await f.reviewer.decline(one);
    await expect(f.reviewer.accept(one)).rejects.toThrow('WRONG_STATE');
    await f.author.offer(two,f.version);await f.reviewer.accept(two);
    const {resolve,promise}=Promise.withResolvers();f.publication.frame.mockReturnValueOnce(promise);
    const pending=f.reviewer.read(two);await f.author.cancel(two);await f.author.cancel(two);
    resolve(new Blob(['image'],{type:'image/png'}));await expect(pending).rejects.toThrow('WRONG_STATE');
    await expect(f.reviewer.reply(two,'approve')).rejects.toThrow();
  });
  it('rejects a withdrawn display and reissued role; a new grant inherits no inbox',async()=>{
    const f=await house(),id=randomUUID();await f.author.offer(id,f.version);await f.reviewer.accept(id);
    await f.reviewer.read(id);f.revokeFrame();await expect(f.reviewer.reply(id,'approve')).rejects.toThrow('PUBLICATION_FORBIDDEN');
    f.options.roles.revoke('owner',f.gr.grantId);expect(()=>f.reviewer.inbox()).toThrow('FORBIDDEN');
    const reviewerRole=f.options.roles.authenticate(f.grant('reviewer').token);
    const reopened=await openHomeCollaboration({...f.options,reviewerRole});
    expect(reopened.reviewer.inbox()).toEqual([]);expect(reopened.author.history()[0].status).toBe('cancelled');
    await expect(reopened.reviewer.accept(id)).rejects.toThrow('FORBIDDEN');
  });
  it('isolates different owner accounts with the same public house and actor names',async()=>{
    const f=await house(),id=randomUUID();await f.author.offer(id,f.version);
    const roles=new ActorRoleRegistry(new StudioLiveBridge());
    const {worldSessionId}=roles.bridge.registerAuto(randomUUID(),'house','runtime2');
    const role=actorId=>roles.authenticate(roles.grant('other-owner',{worldSessionId,actorId,ttlSeconds:60}).token);
    const stranger=await openHomeCollaboration({...f.options,roles,authorRole:role('author'),reviewerRole:role('reviewer')});
    expect(stranger.author.history()).toEqual([]);expect(stranger.reviewer.inbox()).toEqual([]);
    await expect(stranger.author.cancel(id)).rejects.toThrow('FORBIDDEN');
  });
  it('bounds history without dropping active tasks; persists decisions but not permissions',async()=>{
    const f=await house();
    for(let i=0;i<32;i++)await f.author.offer(randomUUID(),f.version);
    await expect(f.author.offer(randomUUID(),f.version)).rejects.toThrow('LIMIT');
    const [old,done]=f.author.history();await f.author.cancel(old.id);
    await f.reviewer.accept(done.id);await f.reviewer.read(done.id);await f.reviewer.reply(done.id,'approve');
    await f.author.offer(randomUUID(),f.version);expect(f.author.history()).toHaveLength(32);
    expect(f.author.history().some(r=>r.id===old.id)).toBe(false);
    const reopened=await f.reopen();expect(reopened.reviewer.inbox()).toEqual([]);
    expect(reopened.author.history().filter(r=>r.status==='cancelled')).toHaveLength(31);
    expect((await reopened.author.verify(done.id)).verified).toBe(true);
  });
});
