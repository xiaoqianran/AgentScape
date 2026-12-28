import {test,expect} from '@playwright/test';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const run=promisify(execFile);

// Reuse Playwright's production server. No extra Vite build, workflow or owner secret.
test('Life creation studio renders authorized artwork and clears the same screen on expiry and revoke',async({baseURL},testInfo)=>{
  const url=new URL('/apps/life/',baseURL).href;
  const evidence=testInfo.outputPath('workshop-evidence');
  let result;
  try{
    result=await run(process.execPath,['dev/acceptance/life-workshop.mjs','--life-url',url,'--evidence-dir',evidence],{
      timeout:165000,maxBuffer:2*1024*1024,
    });
  }catch(error){
    await testInfo.attach('workshop-error',{body:String(error.stdout||'')+'\n'+String(error.stderr||''),contentType:'text/plain'});
    throw error;
  }
  await testInfo.attach('workshop-result',{body:result.stdout+'\n'+result.stderr,contentType:'text/plain'});
  const report=JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
  expect(report.lifePage).toBe(true);
  expect(report.reviewVerified).toBe(true);
  expect(report.privateDraftHashDifferent).toBe(true);
  expect(report.screenMaskPixels).toBeGreaterThanOrEqual(1000);
  for(const key of ['privateChanged','clearedChanged','expiredChanged'])expect(report[key]).toBeLessThanOrEqual(Math.ceil(report.screenMaskPixels*.01));
  expect(report.browserContexts).toBe(0);
  expect(report.workspaceRendererIsolated).toBe(true);
  expect(report.browserProcessesClosed).toBe(true);
});

test('Hosted resident model receives only its current authorized visible caption',async({},testInfo)=>{
  let result;
  try{result=await run(process.execPath,['dev/acceptance/life-screen-resident.mjs'],{timeout:165000,maxBuffer:2*1024*1024});}
  catch(error){await testInfo.attach('resident-caption-error',{body:String(error.stdout||'')+'\n'+String(error.stderr||''),contentType:'text/plain'});throw error;}
  await testInfo.attach('resident-caption-proof',{body:result.stdout+'\n'+result.stderr,contentType:'text/plain'});
  const report=JSON.parse(result.stdout.trim().split(/\r?\n/).at(-1));
  expect(report.modelRequests).toBe(3);
  expect(report.observations).toEqual([[],[{kind:'published-screen-text',displayId:'creation_studio_display',text:'Workshop exhibition opens at noon'}],[]]);
  expect(report.exactPublicFrame).toBe(true);
  expect(report.privateDraftExcluded).toBe(true);
  expect(report.hostRestartRequiresGrant).toBe(true);
  expect(report.notPersisted).toBe(true);
  expect(report.defaultDisabled).toBe(true);
  expect(report.contexts).toBe(0);
});
