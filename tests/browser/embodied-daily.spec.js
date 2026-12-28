import {test,expect} from '@playwright/test';

test('browser world runs single and cooperative carry through the registered Agent skill',async({page})=>{
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await page.goto('/examples/code-project/');
  await page.waitForFunction(()=>Boolean(window.codeProjectDemo));
  const result=await page.evaluate(async()=>{
    const source=`export function createProject({THREE,container}){
      const scene=new THREE.Scene();scene.background=new THREE.Color('#dbe8d8');
      const camera=new THREE.PerspectiveCamera(45,1,.1,100);camera.position.set(4,3,6);camera.lookAt(0,.6,0);
      const renderer=new THREE.WebGLRenderer({antialias:true});container.appendChild(renderer.domElement);
      renderer.setSize(720,480);
      const ground=new THREE.Mesh(new THREE.BoxGeometry(12,.2,12),new THREE.MeshBasicMaterial({color:0x61795e}));
      ground.position.y=-.1;scene.add(ground);
      return {scene,camera,renderer,walkableMesh:ground,dispose(){renderer.dispose();}};
    }`;
    await window.codeProjectDemo.open({schema:'agentscape.code-project',schemaVersion:1,id:'embodied_daily',name:'Embodied daily',source});
    const {scene,world}=window.codeProjectDemo.session;
    const add=(id,asset,position)=>scene.addModel({id,asset,position});
    const recipe=(id,mass,parts)=>({schema:'agentscape.asset-recipe',schemaVersion:1,id:'test/'+id,
      parts:parts.map(([name,position,size])=>({id:name,position,geometry:{type:'box',size}})),
      capabilities:{level:'physical',physics:{body:mass==null?'fixed':'dynamic',...(mass==null?{}:{mass}),friction:.5,
        colliders:parts.map(([,translation,size])=>({shape:'box',halfExtents:size.map(n=>n/2),translation}))}}});
    await add('a','builtin://agent',[-1,0,0]);await add('b','builtin://agent',[1,0,0]);
    await add('table',recipe('table',36,[['top',[0,0,0],[1.1,.08,.64]],...[-.47,.47].flatMap((x,i)=>[-.25,.25].map((z,j)=>['leg'+i+j,[x,-.38,z],[.08,.68,.08]]))]),[0,.72,0]);
    await add('pad',recipe('pad',null,[['rest',[0,0,0],[1.3,.024,.8]]]),[0,.012,1.2]);
    await add('box',recipe('box',8,[['body',[0,0,0],[1.1,.72,.64]]]),[0,.36,-3]);
    // Use production fixed-step simulation and registry including the mutation/history wrapper.
    world.simulation.pause();
    for(let i=0;i<60;i++)world.simulation.step();
    async function run(args){
      let result;
      const job=world.skills.invoke('carryTogether',args,{profile:'builder',actor:args.actorId}).then(value=>result=value);
      for(let i=0;i<900&&!result;i++){
        world.simulation.step();
        if(i%10===0)await new Promise(r=>setTimeout(r,0));
        else await Promise.resolve();
      }
      if(!result)throw Error('carry stalled');
      return job;
    }
    const before=world.physics.getPosition('table');
    const table=await run({actorId:'a',partnerId:'b',targetId:'table',supportId:'pad',dx:0,dz:1.2});
    const after=world.physics.getPosition('table');
    // The lightweight box is a separate single actor transfer.
    await add('c','builtin://agent',[-1,0,-3]);
    for(let i=0;i<30;i++)world.simulation.step();
    const box=await run({actorId:'c',targetId:'box',dx:0,dz:.65});
    const proof=scene.verify([{id:'transfer',kind:'interaction-verified',targetId:'table',capability:'CARRY',source:'body-carry'}]).value;
    return {table,box,before,after,proof,boxPosition:world.physics.getPosition('box'),leases:['a','b','c','table','box'].map(id=>world.agents.blockingLease(id))};
  });
  expect(result.table,JSON.stringify(result)).toMatchObject({success:true,result:{verified:true,graspVerified:false,settled:true,supportVerified:true,
    supportContact:{target:{objectId:'pad'},evidenceKind:'solver-contact'}}});
  expect(result.proof).toMatchObject({status:'world-accepted',checks:[{verified:true}]});
  expect(result.box,JSON.stringify(result)).toMatchObject({success:true,result:{verified:true,settled:true}});
  expect(result.after[2]-result.before[2]).toBeCloseTo(1.2,1);
  expect(result.boxPosition[2]).toBeCloseTo(-2.35,1);
  expect(result.leases).toEqual([null,null,null,null,null]);
  await expect(page.locator('#world canvas')).toBeVisible();
  expect(errors).toEqual([]);
});
