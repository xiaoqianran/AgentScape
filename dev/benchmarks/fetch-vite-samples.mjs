import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';

// Rebuild the non-hidden source tree at a pinned commit. Never execute npm scripts.
for(const [repo,commit,entry,extra] of [
  ['nkthuan/threejs-vite','5e15e277cd9dd7e66788711010f677128cac045c','src/main.js','LICENSE'],
  ['stnwlls/threejs-vite-starter','7ab0e67884a15c5d8b8d247c75b166643fc73add','src/app.js','scripts/threejs']
]){
  const hash=createHash('sha256');
  for(const name of ['index.html','src/style.css',entry,'package.json','package-lock.json','README.md',extra]){
    const path=join('.tmp','vite-samples',repo.split('/')[0],name);
    await mkdir(dirname(path),{recursive:true});
    let bytes;
    try{bytes=await readFile(path);}catch(error){
      if(error.code!=='ENOENT')throw error;
      bytes=execFileSync('curl',['-fsSL','--max-time','30','https://raw.githubusercontent.com/'+repo+'/'+commit+'/'+name]);
      await writeFile(path,bytes,{flag:'wx'});
    }
    if(name===entry)hash.update(bytes);
  }
  console.log(repo,hash.digest('hex'));
}
