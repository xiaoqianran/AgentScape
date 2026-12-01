import {describe,it,expect,vi} from 'vitest';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createExampleCatalog} from '../../application/native-scene/ExampleWorldCatalog.js';
import {discoverExampleWorlds,packageExampleWorld} from '../../dev/exampleWorldPlugin.js';
import {openPublishedCodeWorld} from '../../apps/studio/code-project/openPublishedCodeWorld.js';

const id='world_'+ 'a'.repeat(32);
const manifest={slug:'test-world',id,name:'Test world',description:'A world',entry:'main.js',preview:'index.html'};
const entries=(meta=manifest)=>[['examples/test-world/world.example.json',meta]];
describe('example world catalogue',()=>{
  it('derives both public routes from one local manifest',()=>{
    const [world]=createExampleCatalog(entries());
    expect(world).toMatchObject({id,projectUrl:'/code-projects/catalog/test-world.json',
      thumbnailUrl:'/previews/code-worlds/test-world.webp',previewUrl:'/examples/test-world/',studioUrl:'/studio/?page=world&codeWorld=test-world',entry:'examples/test-world/main.js'});
  });
  it('rejects duplicate identity, unsafe paths and ambiguous inputs',()=>{
    expect(()=>createExampleCatalog([...entries(),['examples/other/world.example.json',{...manifest,slug:'other'}]])).toThrow('duplicate');
    expect(()=>createExampleCatalog(entries({...manifest,entry:'../private.js'}))).toThrow('invalid project entry');
    expect(()=>createExampleCatalog(entries({...manifest,project:'project.json'}))).toThrow('invalid project entry');
    expect(()=>createExampleCatalog(entries({...manifest,id:'portal'}))).toThrow('invalid metadata');
  });
  it('discovers opt-in worlds without a central hand-edited list and packages their source',async()=>{
    const root=await mkdtemp(path.join(tmpdir(),'example-catalog-'));
    try{
      const dir=path.join(root,'examples','new');
      await mkdir(dir,{recursive:true});
      await writeFile(path.join(dir,'world.example.json'),JSON.stringify(manifest));
      await writeFile(path.join(dir,'main.js'),'export function createProject(){return {}}');
      await writeFile(path.join(dir,'index.html'),'<html></html>');
      const [world]=discoverExampleWorlds(root);
      expect(world.slug).toBe('test-world');
      const result=await packageExampleWorld(root,world);
      expect(result).toMatchObject({schema:'agentscape.code-project',id,name:manifest.name});
      expect(result.source).toContain('createProject');
    }finally{await rm(root,{recursive:true,force:true});}
  });
  it('discovers the shipped source worlds with stable unique IDs',()=>{
    expect(discoverExampleWorlds(process.cwd()).map(w=>w.slug)).toEqual(
      expect.arrayContaining(['beyond-reality','eldermere-academy','portal','semantic-workshop','standard-three']));
  });
});
describe('published example import',()=>{
  const published=createExampleCatalog(entries())[0];
  const payload={id,name:'Example source'};
  const options=()=>({fetchProject:vi.fn(async()=>({ok:true,json:async()=>payload})),parse:async v=>v});
  const controller=()=>({store:{load:vi.fn(async()=>null)},load:vi.fn(async()=>{}),write:vi.fn(async()=>{})});
  it('opens existing edits without network or overwrite',async()=>{
    const c=controller(),o=options();c.store.load.mockResolvedValue({id});
    expect(await openPublishedCodeWorld(c,published,o)).toEqual({source:'local'});
    expect(c.load).toHaveBeenCalledWith(id);expect(c.write).not.toHaveBeenCalled();expect(o.fetchProject).not.toHaveBeenCalled();
  });
  it('imports new trusted examples once and verifies identity',async()=>{
    const c=controller(),o=options();
    expect(await openPublishedCodeWorld(c,published,o)).toEqual({source:'example'});
    expect(c.write).toHaveBeenCalledWith({create:true,project:payload});
    await expect(openPublishedCodeWorld(controller(),published,{...o,parse:async()=>({id:'wrong'})})).rejects.toThrow('CODE_WORLD_ID_MISMATCH');
  });
  it('preserves a copy imported concurrently while fetching',async()=>{
    const c=controller(),o=options();c.store.load.mockResolvedValueOnce(null).mockResolvedValueOnce({id});
    expect(await openPublishedCodeWorld(c,published,o)).toEqual({source:'local'});
    expect(c.write).not.toHaveBeenCalled();
  });
});
