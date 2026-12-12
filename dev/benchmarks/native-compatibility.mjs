import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {parse} from '@babel/parser';
import {createHash} from 'node:crypto';
import {analyzeThreeEntry,generateThreeFactory} from '../../apps/shared/ThreeSourceAdapter.js';

// Offline source-only audit. Do not run downloaded JS to infer application compatibility.
const directory=process.argv[2];
if(!directory)throw new Error('Usage: node dev/benchmarks/native-compatibility.mjs directory');
const results=[];
for(const file of (await readdir(directory)).sort()){
  if(!/\.(html|js|mjs|ts)$/i.test(file))continue;
  const bytes=await readFile(join(directory,file));
  const text=bytes.toString('utf8');
  const scripts=file.endsWith('.html')?[...text.matchAll(/<script\s+type=["']module["']\s*>([\s\S]*?)<\/script\s*>/gi)].map(m=>m[1]):[text];
  const report=scripts.length===1?analyzeThreeEntry(scripts[0],file):{adapted:false,reason:'module-count'};
  if(report.adapted)parse(generateThreeFactory(report),{sourceType:'module',plugins:file.endsWith('.ts')?['typescript']:[]});
  const dependencies=report.imports?.split('\n').filter(line=>!line.match(/from\s*['"]three['"]/))??[];
  results.push({file,requiresImportReview:report.adapted?dependencies.length>0:undefined,sha256:createHash('sha256').update(bytes).digest('hex'),factoryGenerated:report.adapted,
    reason:report.reason,sourceHints:report.objects?.length,execution:'not-tested'});
}
console.log(JSON.stringify({scope:'static-entry',total:results.length,adaptable:results.filter(r=>r.factoryGenerated).length,results},null,2));
