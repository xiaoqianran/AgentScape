import {rename,stat,mkdir,readdir,copyFile,rm,writeFile} from 'node:fs/promises';
import {constants} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';

// Safe fallback for Windows volumes where directory rename is denied even
// after handles have closed. Claim the destination exclusively; publish
// page bytes before any manifest, and the completion marker last.
// This is manifest-last publication, NOT an atomic directory move.
export async function publishGaussianDirectoryByCopy(source,destination){
 const dirs=[],files=[];
 async function walk(relative){
  for(const entry of await readdir(path.join(source,relative),{withFileTypes:true})){
   const name=path.join(relative,entry.name);
   if(entry.isDirectory()){dirs.push(name);await walk(name);}
   else if(entry.isFile())files.push(name);
   else throw Error('GS_OUTPUT_UNSUPPORTED_ENTRY');
  }
 }
 await walk('');
 await mkdir(destination);
 try{
  for(const name of dirs)await mkdir(path.join(destination,name));
  const rank=name=>path.basename(name)==='summary.json'?2:path.basename(name)==='manifest.json'?1:0;
  files.sort((a,b)=>rank(a)-rank(b)||a.localeCompare(b));
  for(const name of files)await copyFile(path.join(source,name),path.join(destination,name),constants.COPYFILE_EXCL);
  await writeFile(path.join(destination,'.gs-publication-complete'),JSON.stringify({mode:'manifest-last-copy'})+'\n',{flag:'wx'});
  return 'manifest-last-copy';
 }catch(e){await rm(destination,{recursive:true,force:true});throw e;}
}

export async function publishGaussianDirectory(source,destination,{renameFile=rename,statFile=stat,sleep=delay,copyFallback=publishGaussianDirectoryByCopy}={}){
 const backoff=[25,50,100,200,400,800,1200];
 for(let attempt=0;;attempt++){
   try{await statFile(destination);throw Object.assign(Error('GS_OUTPUT_EXISTS'),{code:'GS_OUTPUT_EXISTS'});}
   catch(e){if(e.code!=='ENOENT')throw e;}
   try{await renameFile(source,destination);return 'atomic-rename';}
   catch(e){
     if(!['EPERM','EACCES','EBUSY'].includes(e.code))throw e;
     if(attempt>=backoff.length)return copyFallback(source,destination);
     await sleep(backoff[attempt]);
   }
 }
}
