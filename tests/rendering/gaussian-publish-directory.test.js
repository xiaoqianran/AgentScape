import {it,expect,vi} from 'vitest';
import {publishGaussianDirectory} from '../../dev/gaussian-publish-directory.mjs';
it('retries only transient publication errors and does not overwrite a destination',async()=>{
 const missing=()=>Promise.reject(Object.assign(Error('missing'),{code:'ENOENT'}));
 const renameFile=vi.fn().mockRejectedValueOnce(Object.assign(Error('busy'),{code:'EPERM'})).mockResolvedValueOnce(undefined),sleep=vi.fn();
 await publishGaussianDirectory('temp','dest',{statFile:missing,renameFile,sleep});
 expect(renameFile).toHaveBeenCalledTimes(2);expect(sleep).toHaveBeenCalledWith(25);
 await expect(publishGaussianDirectory('temp','dest',{statFile:async()=>({}),renameFile,sleep})).rejects.toThrow('GS_OUTPUT_EXISTS');
 expect(renameFile).toHaveBeenCalledTimes(2);
 const io=vi.fn().mockRejectedValue(Object.assign(Error('io'),{code:'EIO'}));
 await expect(publishGaussianDirectory('temp','dest',{statFile:missing,renameFile:io,sleep})).rejects.toThrow('io');expect(io).toHaveBeenCalledOnce();
});

it('publishes copied pages and manifest without overwriting existing assets',async()=>{
 const {mkdtemp,mkdir,writeFile,readFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const path=await import('node:path');
 const {publishGaussianDirectoryByCopy}=await import('../../dev/gaussian-publish-directory.mjs');
 const root=await mkdtemp(path.join(tmpdir(),'gs-publish-'));
 try{
  const src=path.join(root,'src'),dst=path.join(root,'dst');await mkdir(path.join(src,'pages'),{recursive:true});await writeFile(path.join(src,'pages','node.spz'),'page');await writeFile(path.join(src,'pages','manifest.json'),'{}');
  expect(await publishGaussianDirectoryByCopy(src,dst)).toBe('manifest-last-copy');
  expect(await readFile(path.join(dst,'pages','node.spz'),'utf8')).toBe('page');expect(await readFile(path.join(dst,'pages','manifest.json'),'utf8')).toBe('{}');
  expect(JSON.parse(await readFile(path.join(dst,'.gs-publication-complete'),'utf8')).mode).toBe('manifest-last-copy');
  await expect(publishGaussianDirectoryByCopy(src,dst)).rejects.toMatchObject({code:'EEXIST'});
 }finally{await rm(root,{recursive:true,force:true});}
});
