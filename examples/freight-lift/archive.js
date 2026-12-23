import {parseCodeProject} from '../../application/native-scene/CodeProject.js';
import {projectLibraryResolver} from '../../application/native-scene/ProjectLibraries.js';
import source from './project.js?raw';
import liftCode from './lift.js?raw';
import actionCode from '../../modules/world/runtime/behavior/FixedStepAction.js?raw';

export const FREIGHT_ASSET='/assets/freight/cheesebox-01-1k.glb';
export const FREIGHT_RESOURCE='cheesebox.glb', FREIGHT_ARCHIVE_LIMIT=3*1024*1024;
const ASSET_HASH='0f6f780dc125c6fbe39991da49f7a435a5a91fc5e656a3808a204ea3258dea53';
// Released template before the action lease refactor (9579db67); only
// newline normalization is allowed. Legacy text is never run on reopen.
const LEGACY_LIFT_HASH='8d8c6a00cc0b1221fc1258350dafeb73e5db01f4cc0691e52ded0b085bd62259';
const FILE_LIFT='lift.js',FILE_ACTION='fixed-step-action.js';
const lf=code=>typeof code==='string'?code.replaceAll('\r\n','\n'):null;
const fail=code=>Object.assign(new Error(code),{code});
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
  value=>value.toString(16).padStart(2,'0')).join('');
export const freightBlueprint=Object.freeze({schema:'agentscape.code-project',schemaVersion:1,
  id:'freight-handoff',name:'夜班货运 · 资产交接',entry:'main.js',source,
  files:Object.freeze({[FILE_LIFT]:liftCode,[FILE_ACTION]:actionCode})});

export async function checkFreightResource(bytes){
  if(await hash(bytes)!==ASSET_HASH)throw fail('FREIGHT_ASSET_BYTES_MISMATCH');
}

let trustedVendorPromise;
function trustedVendorFiles(){
  trustedVendorPromise??=(async()=>{
    const snapshots={};
    await projectLibraryResolver({}, {}, snapshots)('three/addons/loaders/GLTFLoader.js');
    return snapshots;
  })();
  return trustedVendorPromise;
}
async function trustedFiles(files) {
  const vendor=await trustedVendorFiles();
  if(Object.entries(vendor).some(([path,code])=>files?.[path]!==code))return false;
  const keys=Object.keys(files??{}).filter(path=>!Object.hasOwn(vendor,path));
  if(keys.length===2)return lf(files[FILE_LIFT])===lf(liftCode)&&lf(files[FILE_ACTION])===lf(actionCode);
  if(keys.length!==1||typeof files[FILE_LIFT]!=='string')return false;
  return await hash(new TextEncoder().encode(lf(files[FILE_LIFT])))===LEGACY_LIFT_HASH;
}

export async function loadFreightArchive(file) {
  if(!file||file.size>FREIGHT_ARCHIVE_LIMIT)throw fail('FREIGHT_FILE_TOO_LARGE');
  const parsed=await parseCodeProject(await file.text(),{maxBytes:FREIGHT_ARCHIVE_LIMIT});
  if(parsed.id!==freightBlueprint.id||parsed.entry!==freightBlueprint.entry||lf(parsed.source)!==lf(source)||
    !parsed.integrity||!parsed.runtime||!await trustedFiles(parsed.files))throw fail('FREIGHT_ARCHIVE_NOT_OURS');
  if(Object.keys(parsed.resources).length!==1)throw fail('FREIGHT_ASSET_MISSING');
  const resource=parsed.resources[FREIGHT_RESOURCE];
  if(!resource||resource.mime!=='model/gltf-binary')throw fail('FREIGHT_ASSET_MISSING');
  await checkFreightResource(Uint8Array.from(atob(resource.base64),value=>value.charCodeAt(0)));
  // Companion modules, entry source and assets are trusted by exact source
  // or pinned digest. State restoration uses the current declaration only.
  return {...freightBlueprint,resources:{[FREIGHT_RESOURCE]:resource},state:parsed.state,runtime:parsed.runtime};
}
