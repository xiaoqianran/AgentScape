// Demonstration proposal, not an engine type, permission, or award.
// The joint raises a paper silhouette into the open frame of a tabletop stage.
const part=(id,shape,position,size,color,parent=null,collision=true)=>({id,shape,position,size,color,parent,collision});
const panel='PaperLift',recipe='reveal_silhouette',version='1.0.0';
export const shadowTheatreCandidate={
  schema:'agentscape.skill-candidate',schemaVersion:1,
  recipe:{schema:'agentscape.skill-recipe',schemaVersion:1,id:recipe,version,
    description:'Raise the paper silhouette into the stage frame.',slots:['stage'],
    steps:[{slot:'stage',source:'asset',name:'open',partName:'lift'}]},
  world:{name:'Pocket shadow theatre',environment:{type:'builtin',id:'monument-hall'},models:[{
    id:'stage',position:[0,0,7],level:'interactive',purposes:[{need:'curiosity',recipe,version}],
    asset:{schema:'agentscape.mechanical-draft',schemaVersion:1,name:'Pocket shadow theatre',type:'paper_stage',
      components:[
        part('Plinth','box',[0,.32,0],[.44,.64,.29],'#4e3541'),
        part('LeftWing','box',[-.202,1.08,0],[.025,.91,.24],'#835361'),
        part('RightWing','box',[.202,1.08,0],[.025,.91,.24],'#835361'),
        part('Marquee','box',[0,1.53,-.10],[.42,.05,.028],'#e0b96c'),
        part(panel,'group',[0,.85,0],[1,1,1],'#ad8965',null,false),
        part('PaperHill','box',[0,0,0],[.30,.14,.045],'#434b68',panel),
        part('PaperMoon','sphere',[.055,.095,0],[.075,.075,.075],'#e4b35d',panel,false)
      ],motions:[{id:'lift',node:panel,type:'prismatic',axis:[0,1,0],limits:[0,.52],open:.42,mass:1,stiffness:600,damping:30}]}
  }]}
};
