import {expect,it,vi} from 'vitest';
import {mkdir,mkdtemp,readdir,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ownerSnapshotFile} from '../../apps/agent-host/OwnerSnapshotFile.mjs';

vi.mock('node:fs/promises',async importOriginal=>{
  const fs=await importOriginal();return {...fs,rm:vi.fn(fs.rm)};
});

it('publishes complete snapshots and cleans up only the failed temporary write',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'owner-snapshot-'));
  try{
    const file=ownerSnapshotFile(dir,{kind:'test',worldId:'town',actorId:'ada',maxBytes:64});
    await file.write({n:1});await file.write({n:2});
    expect(rm).not.toHaveBeenCalled();
    await expect(file.read()).resolves.toEqual({n:2});
    const entries=await readdir(dir);
    expect(entries).toHaveLength(1);
    const [name]=entries,target=join(dir,name);
    // A nonempty directory is not a replaceable file on either Windows or Linux.
    await rm(target);await mkdir(target);await writeFile(join(target,'keep'),'untouched');
    vi.mocked(rm).mockClear();
    await expect(file.write({n:3})).rejects.toThrow();
    expect(rm).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/\.tmp$/),{force:true});
    expect(await readFile(join(target,'keep'),'utf8')).toBe('untouched');
    expect(await readdir(dir)).toEqual([name]);
  }finally{await rm(dir,{recursive:true,force:true});}
});
