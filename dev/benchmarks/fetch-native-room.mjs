import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,writeFile,readFile} from 'node:fs/promises';

// Tevy, Furnished Apartment Room and Office Break Room v2, CC0 1.0.
const office=process.argv.includes('--office');
const model=office?'break-room':'apartment-room';
const directory=new URL('../../.tmp/',import.meta.url);
const path=new URL(office?'native-break.glb':'native-room.glb',directory);
const hash=office?'6f9e7657565ff0a92c75e6ec8ef484e7377f4a536314af6f868efa9c0edceb2e':
  'e1e2d25701acf123dc38fb77757d6cf80a552053b4e4d8dd74a05a48254fafd1';
await mkdir(directory,{recursive:true});
let data;
try{data=await readFile(path);}catch(error){
  if(error.code!=='ENOENT')throw error;
  data=execFileSync('curl',['-fsSL','--max-time','60','https://tevy.dev/models/'+model+'/v2/lod0.glb'],{maxBuffer:2*1024*1024});
}
if(createHash('sha256').update(data).digest('hex')!==hash)throw new Error(model+' sample digest mismatch');
try{await writeFile(path,data,{flag:'wx'});}catch(error){if(error.code!=='EEXIST')throw error;}
console.log(office?'Historical break-room asset: .tmp/native-break.glb':'AGENTSCAPE_ROOM_GLB=.tmp/native-room.glb');
