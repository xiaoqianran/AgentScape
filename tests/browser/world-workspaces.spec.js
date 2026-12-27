import {test,expect} from '@playwright/test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);

// Use the existing production preview, not a second CI build or a cloud session.
test('two authored worlds use private local note sessions and passive exact displays',async({baseURL},testInfo)=>{
  const url=new URL('/examples/digital-workspace/worlds/index.html',baseURL).href;
  let result;
  try{result=await run(process.execPath,['examples/digital-workspace/worlds/acceptance.mjs',url],{timeout:160000,maxBuffer:2*1024*1024});}
  catch(error){await testInfo.attach('world-workspaces-error',{body:String(error.stdout||'')+'\n'+String(error.stderr||''),contentType:'text/plain'});throw error;}
  await testInfo.attach('world-workspaces-result',{body:result.stdout+'\n'+result.stderr,contentType:'text/plain'});
  const report=JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
  expect(report.worlds).toEqual(['research-station-desk','library-archive-desk']);
  expect(report.roles).toEqual({foreign:404,readerInput:403});
  expect(report.changedPixels.station).toBeGreaterThan(1000);expect(report.changedPixels.library).toBeGreaterThan(1000);
  for(const key of ['independentStation','independentLibrary','lateAfterRevoke'])expect(report.changedPixels[key]).toBeLessThan(25);
  expect(report.swapped).toEqual({oldDetached:true,stale:true,world:'library-archive-desk'});
  expect(report.explicitNewSession).toBe(true);expect(report.preferenceOnly).toBe(true);
  expect(report.contexts).toBe(0);expect(report.pageErrors).toEqual([]);
});
