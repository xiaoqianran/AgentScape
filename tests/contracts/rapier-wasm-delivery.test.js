import {gunzipSync,gzipSync} from 'node:zlib';
import {loadWasmModule} from '../../foundation/wasmDelivery.js';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
import {describe,expect,it,vi} from 'vitest';
import {splitRapierWasm} from '../../dev/splitRapierWasm.js';

const require=createRequire(import.meta.url);
describe('production Rapier WASM split',()=>{
  it('emits the exact official binary while removing the inline base64 from JS',async()=>{
    const folder=dirname(require.resolve('@dimforge/rapier3d-compat'));
    const id=join(folder,'rapier.mjs');
    const code=await readFile(id,'utf8');
    const binary=await readFile(join(folder,'rapier_wasm3d_bg.wasm'));
    const context={emitFile:vi.fn().mockReturnValueOnce('verified').mockReturnValueOnce('gzip'),warn:vi.fn()};
    const result=await splitRapierWasm().transform.call(context,code,id);
    expect(context.warn).not.toHaveBeenCalled();
    expect(context.emitFile.mock.calls[0][0].source.equals(binary)).toBe(true);
    expect(result.code).toContain('import.meta.ROLLUP_FILE_URL_verified');
    expect(result.code).toContain('import.meta.ROLLUP_FILE_URL_gzip');
    expect(gunzipSync(context.emitFile.mock.calls[1][0].source).equals(binary)).toBe(true);
    expect(result.code.length).toBeLessThan(code.length/5);
  });
  it('keeps unrecognized wrappers intact instead of rewriting upstream code blindly',async()=>{
    const context={warn:vi.fn(),emitFile:vi.fn()};
    expect(await splitRapierWasm().transform.call(context,'export const init=()=>{}','/node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs')).toBeNull();
    expect(context.warn).toHaveBeenCalledOnce();
    expect(context.emitFile).not.toHaveBeenCalled();
  });
});

describe('compressed WASM delivery',()=>{
  const bytes=Buffer.from('0061736d01000000','hex');
  const response=(data,type)=>new Response(data,{headers:{'Content-Type':type}});
  it('compiles the compressed stream without requesting the raw file',async()=>{
    const fetchFn=vi.fn(async()=>response(gzipSync(bytes),'application/octet-stream'));
    const module=await loadWasmModule('/gzip.bin','/raw.wasm',{fetchFn});
    expect(module).toBeInstanceOf(WebAssembly.Module);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0][0]).toBe('/gzip.bin');
  });
  it('falls back to raw WASM when compressed delivery fails',async()=>{
    const fetchFn=vi.fn(async url=>url==='/gzip.bin'?new Response('',{status:404}):response(bytes,'application/wasm'));
    const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
    try{
      expect(await loadWasmModule('/gzip.bin','/raw.wasm',{fetchFn})).toBeInstanceOf(WebAssembly.Module);
      expect(fetchFn.mock.calls.map(call=>call[0])).toEqual(['/gzip.bin','/raw.wasm']);
    }finally{warn.mockRestore();}
  });
  it('falls back if the gzip payload is damaged',async()=>{
    const fetchFn=vi.fn(async url=>url==='/gzip.bin'?response(new Uint8Array([1,2,3]),'application/octet-stream'):response(bytes,'application/wasm'));
    const warn=vi.spyOn(console,'warn').mockImplementation(()=>{});
    try{
      expect(await loadWasmModule('/gzip.bin','/raw.wasm',{fetchFn})).toBeInstanceOf(WebAssembly.Module);
      expect(fetchFn.mock.calls.map(call=>call[0])).toEqual(['/gzip.bin','/raw.wasm']);
    }finally{warn.mockRestore();}
  });
  it('uses raw WASM directly without Compression Streams support',async()=>{
    const fetchFn=vi.fn(async()=>response(bytes,'application/wasm'));
    expect(await loadWasmModule('/gzip.bin','/raw.wasm',{fetchFn,Decompress:null})).toBeInstanceOf(WebAssembly.Module);
    expect(fetchFn.mock.calls.map(call=>call[0])).toEqual(['/raw.wasm']);
  });
});
