// True git "before" comparison + npm pack/tar inspection. Never call a registry or publish.
import { expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

it('plans one changed package, packs independently versioned SDKs and rejects swapped tarballs', () => {
  const cwd = mkdtempSync(join(tmpdir(),'agentscape-release-'));
  const run = (command,args,extra={}) => execFileSync(command,args,{cwd,encoding:'utf8',stdio:'pipe',
    env:{...process.env,GITHUB_ACTIONS:'false',GITHUB_OUTPUT:'',GITHUB_EVENT_NAME:'push',GITHUB_REF:'refs/heads/main',
      REQUESTED_PACKAGE:'',REQUESTED_VERSION:'',npm_config_cache:join(cwd,'cache'),npm_config_offline:'true',...extra}});
  const cli=(mode,env)=>run(process.execPath,['dev/publish-npm.mjs',mode],env);
  try {
    mkdirSync(join(cwd,'dev'));
    for(const s of ['publish-npm','npm-release-plan','npm-release-confirmation','npm-release-upload'])
      copyFileSync(resolve(import.meta.dirname,'../../dev/'+s+'.mjs'),join(cwd,'dev',s+'.mjs'));
    const packages = [['typescript','agentscape3d','1.4.2'],['engine','agentscape3d-engine','2.0.0'],['studio','agentscape3d-studio','1.1.0'],
      ['runtime','agentscape3d-runtime','1.3.0'],
      ['providers/rapier','agentscape3d-physics-rapier','1.3.0'],
      ['providers/jolt','agentscape3d-physics-jolt','1.3.0'],
      ['providers/recast','agentscape3d-navigation-recast','1.3.0']];
    const write=(dir,name,version)=>{
      const path=join(cwd,'sdk',dir);mkdirSync(path,{recursive:true});
      writeFileSync(join(path,'package.json'),JSON.stringify({name,version,publishConfig:{access:'public',registry:'https://registry.npmjs.org/',tag:'latest'}}));
    };
    for(const p of packages) write(...p);
    run('git',['init','-q']);run('git',['add','sdk']);run('git',['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','fixture']);
    const PREVIOUS_SHA=run('git',['rev-parse','HEAD']).trim();
    expect(cli('plan',{PREVIOUS_SHA})).toContain('unchanged; no upload');
    write('engine','agentscape3d-engine','2.0.1');
    const output=join(cwd,'outputs');cli('plan',{PREVIOUS_SHA,GITHUB_OUTPUT:output});
    const env={RELEASE_TARGETS:'["agentscape3d-engine@2.0.1"]'};
    expect(readFileSync(output,'utf8')).toBe('targets='+env.RELEASE_TARGETS+'\nshould_publish=true\n');
    // Promote an existing private preview, never normalize arbitrary invalid public versions.
    const manifestPath=join(cwd,'sdk','runtime','package.json');
    const released=readFileSync(manifestPath,'utf8');
    writeFileSync(manifestPath,JSON.stringify({...JSON.parse(released),private:true,version:'0.0.0-development'}));
    run('git',['add',manifestPath]);run('git',['-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','private baseline']);
    const privateSHA=run('git',['rev-parse','HEAD']).trim();
    writeFileSync(manifestPath,released);
    expect(cli('plan',{PREVIOUS_SHA:privateSHA})).toContain('agentscape3d-runtime@1.3.0');
    cli('pack');cli('verify-artifacts',env);
    const archive=name=>join(cwd,'.tmp-npm-release',name+'.tgz');
    copyFileSync(archive('agentscape3d-1.4.2'),archive('agentscape3d-engine-2.0.1'));
    expect(()=>cli('verify-artifacts',env)).toThrow(/Archive manifest mismatch/);
    expect(()=>cli('publish',env)).toThrow(/requires GitHub Actions OIDC/);
    writeFileSync(manifestPath,JSON.stringify({...JSON.parse(released),exports:{'.':'./dist/missing.js'}}));
    expect(()=>cli('pack')).toThrow(/missing packed entry/);
  } finally { rmSync(cwd,{recursive:true,force:true}); }
},30_000);
