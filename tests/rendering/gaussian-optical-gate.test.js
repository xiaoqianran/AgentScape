import {it,expect} from 'vitest';
import {compareGaussianOpticalReports} from '../../dev/gaussian-optical-gate.mjs';
const report=(aggregation,mae,union=mae,unionPixels=100)=>({aggregation,sourceHash:'a'.repeat(64),leafHash:'b'.repeat(64),cutHash:'c'.repeat(64),fixture:'test',camera:{width:640,height:360},result:{info:{backend:'webgpu',fallback:false},errors:[],retryVerified:true,closed:{decoded:0,encoded:0,storage:0},shDegree:3,samples:[{z:-200,count:512,levels:{0:2},max:0,optical:{mae:union,foregroundPixels:unionPixels,referenceForeground:{mae,pixels:100}}}]}});
it('only promotes a nonregressing measured candidate',()=>{
 const baseline=report('moments',10);
 expect(compareGaussianOpticalReports(baseline,report('adaptive',9)).selected).toBe('adaptive');
 expect(compareGaussianOpticalReports(baseline,report('adaptive',11)).selected).toBe('moments');
 expect(compareGaussianOpticalReports(baseline,report('adaptive',10)).selected).toBe('moments');
 // Foreground mean alone cannot hide increased outside coverage.
 expect(compareGaussianOpticalReports(baseline,report('adaptive',8,8,200)).selected).toBe('moments');
});
it('rejects mismatched source, view, leaf and budget evidence',()=>{
 const baseline=report('moments',10);
 for(const key of ['sourceHash','leafHash','cutHash']){
   const b=report('adaptive',8);b[key]='d'.repeat(64);
   expect(()=>compareGaussianOpticalReports(baseline,b)).toThrow('GAUSSIAN_OPTICAL_REPORT_MISMATCH');
 }
 const b=report('adaptive',8);b.result.samples[0].count=1024;
 expect(()=>compareGaussianOpticalReports(baseline,b)).toThrow('GAUSSIAN_OPTICAL_CUT_MISMATCH');
});
