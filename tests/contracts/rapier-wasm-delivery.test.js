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
    const context={emitFile:vi.fn(()=> 'verified'),warn:vi.fn()};
    const result=await splitRapierWasm().transform.call(context,code,id);
    expect(context.warn).not.toHaveBeenCalled();
    expect(context.emitFile.mock.calls[0][0].source.equals(binary)).toBe(true);
    expect(result.code).toContain('import.meta.ROLLUP_FILE_URL_verified');
    expect(result.code.length).toBeLessThan(code.length/5);
  });
  it('keeps unrecognized wrappers intact instead of rewriting upstream code blindly',async()=>{
    const context={warn:vi.fn(),emitFile:vi.fn()};
    expect(await splitRapierWasm().transform.call(context,'export const init=()=>{}','/node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs')).toBeNull();
    expect(context.warn).toHaveBeenCalledOnce();
    expect(context.emitFile).not.toHaveBeenCalled();
  });
});
