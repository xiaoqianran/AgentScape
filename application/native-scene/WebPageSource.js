// Bind only static module-scope declarations with an unambiguous attachment.
// Only the execution copy is instrumented. The host owns all source offsets.
export async function instrumentPageModule(text,path,offset,bindings){
  if(offset<0||text.length>1024*1024||!text.includes('.add('))return text;
  const {parse}=await import('@babel/parser');
  let body;
  try{
    body=parse(text,{sourceType:'module',plugins:path.endsWith('.ts')?['typescript']:[]}).program.body;
  }catch{return text;}
  const constructors=new Set(['Mesh','Group','Object3D','Line','Points','InstancedMesh','Sprite']);
  const names=new Map(),targets=new Map(),edits=[];
  for(const node of body){
    if(node.type==='ImportDeclaration'&&['three','three/webgpu'].includes(node.source.value)){
      for(const spec of node.specifiers)
        names.set(spec.local.name,spec.type==='ImportNamespaceSpecifier'?'*':spec.imported?.name);
    }
  }
  for(const statement of body){
    const node=statement.declaration??statement;
    if(node.type==='VariableDeclaration'&&node.kind==='const'){
      for(const decl of node.declarations){
        const variable=decl.id.name,callee=decl.init?.callee;
        if(!/^[a-zA-Z_$][\w$]{0,70}$/.test(variable||'')||decl.init?.type!=='NewExpression')continue;
        const type=callee.type==='Identifier'?names.get(callee.name):
          !callee.computed&&names.get(callee.object?.name)==='*'?callee.property?.name:null;
        if(constructors.has(type))targets.set(variable,{end:statement.end,adds:[]});
      }
    }
    const call=statement.expression;
    if(call?.type!=='CallExpression'||call.arguments.length!==1||call.callee.computed||call.callee.property?.name!=='add')continue;
    for(const arg of call.arguments)targets.get(arg.name)?.adds.push(statement.end);
  }
  for(const [variable,{end,adds}] of targets){
    if(adds.length!==1||bindings.length>=1024)continue;
    const index=bindings.push({path,variable,at:offset+adds[0]})-1;
    edits.push({end,code:';globalThis.__agentScapeBind?.('+variable+','+index+');'});
  }
  for(const {end,code} of edits.sort((a,b)=>b.end-a.end))text=text.slice(0,end)+code+text.slice(end);
  return text;
}

export function pageVisualOperations(project,snapshot,bindings){
  const files=new Map(),seen=new Set();
  for(const [id,changes] of Object.entries(snapshot?.overrides||{})){
    const binding=bindings?.get(id);
    if(!binding){
      if(id.startsWith('page_'))throw Error('网页对象缺少唯一的顶层 const 声明或独立的 add 语句，已保留编辑覆盖');
      continue;
    }
    if(seen.has(binding))throw Error('PROJECT_PAGE_BINDING_AMBIGUOUS');
    seen.add(binding);
    const {path,variable,at}=binding;
    const list=files.get(path)||[];
    list.push({variable,at,changes});
    files.set(path,list);
  }
  const operations=[];
  for(const [path,edits] of files){
    const original=path===project.entry?project.source:project.files[path];
    const newline=original.includes('\r\n')?'\r\n':'\n';
    let content=original;
    for(const {variable,at,changes} of edits.sort((a,b)=>b.at-a.at)){
      const marker='/* AgentScape '+variable+' */';
      const line=';'+['position','quaternion','scale','visible'].filter(key=>Object.hasOwn(changes,key))
        .map(key=>variable+'.'+key+(key==='visible'?'='+JSON.stringify(changes[key]):'.fromArray('+JSON.stringify(changes[key])+')')+';').join('');
      const block=newline+marker+line+newline;
      let end=at;
      if(content.startsWith(newline+marker,at)){
        const start=at+newline.length+marker.length;
        end=content.indexOf('\n',start)+1;
        const prior=content.slice(start,end-newline.length).replaceAll(variable+'.','@');
        if(!end||!/^;(?:@(?:(?:position|scale|quaternion)\.fromArray\(\[[-+.\de,]+\]\)|visible=(?:true|false));)+$/.test(prior))
          throw Error('PROJECT_NATIVE_WRITE_CONFLICT');
      }
      content=content.slice(0,at)+block+content.slice(end);
    }
    if(content!==original)operations.push({kind:'file',action:'write',path,content});
  }
  return operations;
}
