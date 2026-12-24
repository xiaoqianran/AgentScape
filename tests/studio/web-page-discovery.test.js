import {describe,it,expect,vi} from 'vitest';
import * as THREE from 'three';
import {pageSceneBridge} from '../../application/native-scene/WebPageSceneBridge.js';

const row=(i,slot=0)=>({id:'page_'+i.toString(36)+'_'+slot,parentId:'root_'+slot,
  label:'Object '+i,position:[0,0,0],quaternion:[0,0,0,1],scale:[1,1,1],visible:true,appearance:{}});
const meta=count=>({total:count,scanned:count,discovered:count,truncated:false,depthLimited:false,scanLimited:false,conflicts:0});
function fixture(){
  const records=new Map(),notify=vi.fn();
  const bridge=pageSceneBridge(THREE,{contentWindow:{postMessage:vi.fn()}},()=>{});
  bridge.setup({scene:{exportNativeEdits:()=>null,native:{editables:{register(record){records.set(record.id,record);return ()=>records.delete(record.id);}}}},world:{events:{on:()=>()=>{},emit:notify}}});
  return {bridge,records,notify};
}
const page=(revision,offset,rows,count=300)=>({slot:0,revision,offset,rows,meta:meta(count)});
describe('web discovery bridge',()=>{
  it('commits complete bounded snapshots only and ignores stale or incomplete pages',()=>{
    const {bridge,records}=fixture();
    const rows=Array.from({length:300},(_,i)=>row(i));
    bridge.receive(page(1,0,rows.slice(0,256)));bridge.update();expect(records.size).toBe(0);
    bridge.receive(page(1,256,rows.slice(256)));bridge.update();
    expect(records.size).toBe(300);
    expect(bridge.discovery()).toMatchObject({total:300,discovered:300,truncated:false});
    bridge.receive(page(2,0,rows.slice(0,256)));
    bridge.receive(page(1,0,rows.slice(0,256)));
    bridge.update();expect(records.size).toBe(300);
    bridge.receive(page(2,256,rows.slice(256)));bridge.update();expect(records.size).toBe(300);
  });
  it('rejects oversized pages, bad vectors and duplicate row IDs across page boundaries',()=>{
    const {bridge,records}=fixture(),rows=Array.from({length:300},(_,i)=>row(i));
    bridge.receive(page(1,0,rows));bridge.update();expect(records.size).toBe(0);
    bridge.receive(page(2,0,rows.slice(0,256)));
    bridge.receive(page(2,256,[row(0),...rows.slice(257)]));bridge.update();
    expect(records.size).toBe(0);
    bridge.receive(page(3,0,[{...row(0),position:[Infinity,0,0]}],1));bridge.update();
    expect(records.size).toBe(0);
  });
});
