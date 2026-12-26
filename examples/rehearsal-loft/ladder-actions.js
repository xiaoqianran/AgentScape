// Register the ladder's native job contract once for all hosts.
export function bindLadderActions({host,fixture,climber,actorId}) {
  const {ladder}=fixture;
  const {world}=host;
  const native=host.scene.native;
  let releaseClaim;
  const placement=()=>fixture.readPlacement();
  const resumeSafe=()=>climber.read().state==='idle';
  const physicalPosition=()=>world.physics.getPosition(actorId);
  function releaseIfSafe(release){
    if(!resumeSafe())return;
    release?.();
    if(releaseClaim===release)releaseClaim=null;
  }
  const moveAction=name=>({name,description:name==='dock'?'沿地面移入夹层泊位':'将梯具移回停放区',
    available:()=>resumeSafe(),execute:(_,{signal})=>fixture.move(name,{signal}),
    verify:({before,after,value})=>({verified:after.destination===name&&after.revision>before.revision&&
      value?.physicsVerified===true&&(name!=='dock'||after.locked===true),kind:'solver-ladder-placement',physicsVerified:false})
  });
  native.bindComponent({id:ladder.id,object:ladder.object,physics:ladder.physics,semantic:{
    label:'移动工作梯',read:()=>({ ...fixture.read(), climb:climber.read() })
  },actions:[
    moveAction('dock'),moveAction('park'),
    {name:'climb',description:'从已停靠的梯脚逐档攀登到夹层',
      available:({actor})=>actor===actorId&&climber.available(),
      route:({actor})=>{
        const dock=placement();
        return actor===actorId&&dock&&resumeSafe()&&!fixture.read().occupied?
          {entry:dock.approach,exit:dock.exit,cost:3,args:{dockRevision:dock.revision}}:null;
      },
      parameters:{type:'object',properties:{dockRevision:{type:'integer',minimum:0}},additionalProperties:false},
      execute:async({dockRevision},{signal})=>{
        const release=releaseClaim=fixture.lockForClimb(dockRevision);
        try {return await climber.climb({signal});}
        finally {releaseIfSafe(release);}
      },
      verify:({value})=>({verified:value?.walkOut===true&&Boolean(value?.landing)&&value.rungs?.length===placement()?.rungs.length,
        kind:'solver-route-and-rung-evidence',physicsVerified:false})
    },
    {name:'recover',description:'取消或受阻后，沿原梯下撤到地面',
      available:({actor})=>actor===actorId&&climber.read().state==='needs-recovery',
      execute:async(_,{signal})=>{
        const release=releaseClaim;
        try {return await climber.recover({signal});}
        finally {releaseIfSafe(release);}
      },
      verify:()=>({verified:resumeSafe()&&physicalPosition()[1]<.12,kind:'solver-recovery',physicsVerified:false})
    }
  ]});
  for(const block of Object.values(fixture.blockers))
    native.bindComponent({id:block.id,object:block.object,physics:block.physics});
  fixture.bind(world.physics);
}
