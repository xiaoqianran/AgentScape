// Parse only. Nothing in the supplied project runs until the normal trusted Run operation.
import {parse} from '@babel/parser';

const identifier=node=>node?.type==='Identifier'?node.name:null;
function pathOf(node){
  if(node?.type==='MemberExpression'&&!node.computed)return pathOf(node.object)+'.'+identifier(node.property);
  return identifier(node)||'';
}
function visit(node,callback,scope=null){
  if(!node?.type)return;
  if(node.type==='FunctionDeclaration')scope=node.id?.name;
  if(node.type==='VariableDeclarator'&&['FunctionExpression','ArrowFunctionExpression'].includes(node.init?.type))
    scope=identifier(node.id);
  callback(node,scope);
  for(const value of Object.values(node)){
    if(Array.isArray(value)){for(const child of value)visit(child,callback,scope);}
    else if(value?.type)visit(value,callback,scope);
  }
}

export function analyzeThreeEntry(source,entry,resources={}){
  const skip=reason=>({entry,adapted:false,reason});
  if(source.length>1_000_000)return skip('entry-size');
  let body;
  try{body=parse(source,{sourceType:'module',plugins:entry.endsWith('.ts')?['typescript']:[]}).program.body;}
  catch{return skip('syntax');}
  if(body.some(n=>n.type.startsWith('Export')))return skip('module-exports');
  if(source.includes('__asNative'))return skip('reserved-name');
  const imports=body.filter(n=>n.type==='ImportDeclaration');
  const three=new Map();
  for(const decl of imports)if(['three','three/webgpu'].includes(decl.source.value)){
    for(const spec of decl.specifiers)three.set(spec.local.name,spec.imported?.name||'*');
  }
  const objects=[];
  for(const statement of body){
    if(statement.type!=='VariableDeclaration')continue;
    for(const decl of statement.declarations){
      if(decl.init?.type!=='NewExpression'||!identifier(decl.id))continue;
      const [name,member]=pathOf(decl.init.callee).split('.');
      const type=three.get(name)==='*'?member:three.get(name);
      if(type)objects.push({variable:decl.id.name,type,line:decl.loc.start.line,actions:[]});
    }
  }
  // Many native examples initialize module-scoped references in a synchronous init().
  const globals=new Set(body.filter(n=>n.type==='VariableDeclaration').flatMap(n=>n.declarations)
    .filter(d=>!d.init).map(d=>identifier(d.id)));
  for(const fn of body.filter(n=>n.type==='FunctionDeclaration'&&!n.async&&!n.generator)){
    if(!body.some(n=>n.type==='ExpressionStatement'&&n.expression.type==='CallExpression'&&
       identifier(n.expression.callee)===fn.id.name))continue;
    for(const {expression:e} of fn.body.body){
      if(e?.type!=='AssignmentExpression'||e.operator!=='='||!globals.has(identifier(e.left))||e.right.type!=='NewExpression')continue;
      const [name,member]=pathOf(e.right.callee).split('.');
      const type=three.get(name)==='*'?member:three.get(name);
      if(type)objects.push({variable:e.left.name,type,line:e.loc.start.line,actions:[]});
    }
  }
  const unique=types=>{
    const choices=objects.filter(o=>types.includes(o.type));
    return choices.length===1?choices[0].variable:null;
  };
  const scene=unique(['Scene']),camera=unique(['PerspectiveCamera','OrthographicCamera']),renderer=unique(['WebGLRenderer','WebGPURenderer']);
  if(!scene||!camera||!renderer)return skip('ambiguous-or-missing-scene-camera-renderer');
  const textureLoaders=new Set();
  visit({type:'Program',body},node=>{
    if(node.type==='VariableDeclarator'&&node.init?.type==='NewExpression'&&
       pathOf(node.init.callee).endsWith('TextureLoader'))textureLoaders.add(identifier(node.id));
  });
  const edits=imports.map(n=>[n.start,n.end,'']);
  const managed=new Set(),initializers=body.filter(n=>n.type==='VariableDeclaration')
    .flatMap(n=>n.declarations).filter(d=>identifier(d.id)&&d.init);
  // Only lift top-level constructors. A nested sync function cannot await the
  // host's loader, and a second use of the imported symbol needs a prebundle.
  for(const decl of imports){
    const spec=decl.specifiers[0],path=decl.source.value;
    // The original entry remains untouched. Only own direct, top-level extras factories.
    const factory = new Map([
      ['agentscape3d-extras/trail','createTrail'],['agentscape3d-extras/spatial','createSpatialIndex'],
      ['agentscape3d-extras/scope','createScope'],['agentscape3d-extras/particles','createParticleLayer']
    ]).get(path);
    if (factory) for (const binding of decl.specifiers) {
      if (binding.imported?.name!==factory) continue;
      for (const variable of initializers) {
        if (variable.init.type!=='CallExpression'||identifier(variable.init.callee)!==binding.local.name) continue;
        const declaration=body.find(n=>n.type==='VariableDeclaration'&&n.declarations.includes(variable));
        edits.push([declaration.end,declaration.end,';__asNativeContext.onDispose?.('+variable.id.name+');']);
      }
    }
    if(!spec&&/^\.\/[\w./-]+\.css$/.test(path)&&
       Object.hasOwn(resources,entry.slice(0,entry.lastIndexOf('/')+1)+path.slice(2))){
      managed.add(decl); // keep CSS as a resource, never apply page styles to Studio
      continue;
    }
    if(decl.specifiers.length!==1||spec.type!=='ImportSpecifier')continue;
    const orbit=spec.imported.name==='OrbitControls'&&/^three\/(?:addons|examples\/jsm)\/controls\/OrbitControls(?:\.js)?$/.test(path);
    const gui=spec.imported.name==='GUI'&&/^three\/(?:addons|examples\/jsm)\/libs\/lil-gui\.module\.min\.js$/.test(path);
    if(!orbit&&!gui)continue;
    const uses=[];
    for(const n of body)if(n.type!=='ImportDeclaration')visit(n,x=>{if(identifier(x)===spec.local.name)uses.push(x);});
    const constructor=initializers.find(d=>d.init.type==='NewExpression'&&d.init.callee===uses[0])?.init;
    if(uses.length!==1||!constructor||constructor.arguments.length>(gui?1:2))continue;
    const args=constructor.arguments.map(arg=>source.slice(arg.start,arg.end));
    const call=orbit?'orbit('+args.join(',')+')':'debugPanel(__asNativeContext.container,'+(args[0]||'{}')+')';
    edits.push([constructor.start,constructor.end,'await __asNativeContext.rendering.'+call]);
    managed.add(decl);
  }
  // A renderer that explicitly consumes a DOM canvas needs its own element.
  // Restrict replacement to a simple selector bound directly to its canvas option.
  const display=initializers.find(d=>identifier(d.id)===renderer)?.init;
  const canvasRef=display?.arguments?.[0]?.properties?.find(p=>!p.computed&&identifier(p.key)==='canvas')?.value;
  const canvas=identifier(canvasRef)?initializers.find(d=>identifier(d.id)===identifier(canvasRef))?.init:canvasRef;
  if(canvas?.type==='CallExpression'&&canvas.arguments.length===1&&canvas.arguments[0].type==='StringLiteral'&&
     ['document.querySelector','document.getElementById'].includes(pathOf(canvas.callee))){
    edits.push([canvas.start,canvas.end,"document.createElement('canvas')"]);
  }
  let unsupported=null,usesTimers=false,shadowsTimer=false,fitViewport=false;
  const timerName=/^(setInterval|setTimeout|clearTimeout|clearInterval)$/;
  visit({type:'Program',body},(node,scope)=>{
    if((['VariableDeclarator','FunctionDeclaration'].includes(node.type)&&timerName.test(identifier(node.id)))||
      (node.params?.some?.(p=>timerName.test(identifier(p))))||
      (node.local&&timerName.test(identifier(node.local))))shadowsTimer=true;
    if(node.type==='AssignmentExpression'&&/^(window|document|globalThis)\./.test(pathOf(node.left)))
      unsupported='host-global-write';
    if(node.type==='AssignmentExpression'&&scope){
      const [variable,transform]=pathOf(node.left).split('.');
      const obj=objects.find(o=>o.variable===variable);
      if(obj&&['rotation','position','visible','scale'].includes(transform)&&!obj.actions.includes(scope))
        obj.actions.push(scope);
    }
    if(node.type!=='CallExpression')return;
    const callee=pathOf(node.callee);
    if(callee===renderer+'.setSize'&&pathOf(node.arguments[0])==='window.innerWidth'&&
       pathOf(node.arguments[1])==='window.innerHeight')fitViewport=true;
    const resource=node.arguments[0];
    if(node.callee.type==='MemberExpression'&&node.callee.property.name==='load'&&
       ((node.callee.object.type==='NewExpression'&&pathOf(node.callee.object.callee).endsWith('TextureLoader'))||
        (node.callee.object.type==='Identifier'&&textureLoaders.has(node.callee.object.name)))&&
       resource?.type==='StringLiteral'&&Object.hasOwn(resources,resource.value.replace(/^\.\//,''))){
      edits.push([resource.start,resource.end,'__asNativeContext.resource('+JSON.stringify(resource.value.replace(/^\.\//,''))+')']);
    }else if(node!==canvas&&callee==='document.getElementById'&&resource?.value==='container'){
      edits.push([node.start,node.end,'__asNativeContext.container']);
    }else if(['document.body.appendChild','document.body.append'].includes(callee)&&identifier(resource)==='container'){
      edits.push([node.callee.object.start,node.callee.object.end,'__asNativeContext.container']);
    }else if(['window.addEventListener','document.addEventListener','container.addEventListener'].includes(callee)&&
      node.arguments.length===2&&node.arguments[0].type==='StringLiteral'){
      const end=node.arguments[1].end;
      edits.push([end,end,',{signal:__asNativeContext.signal}']);
    }else if(['document.body.appendChild','document.body.append'].includes(callee)&&
        pathOf(node.arguments[0])===renderer+'.domElement'&&node.arguments.length===1)
      edits.push([node.start,node.end,'void 0']);
    else if(['requestAnimationFrame','window.requestAnimationFrame'].includes(callee))
      edits.push([node.callee.start,node.callee.end,'__asNativeRequest']);
    else if(['cancelAnimationFrame','window.cancelAnimationFrame'].includes(callee))
      edits.push([node.callee.start,node.callee.end,'__asNativeCancel']);
    else if(timerName.test(callee.replace(/^window\./,''))){
      const name=callee.split('.').pop();
      if(name.startsWith('set')&&!['Identifier','ArrowFunctionExpression','FunctionExpression'].includes(resource?.type)){
        unsupported='unmanaged-lifecycle';
        return;
      }
      usesTimers=true;
      edits.push([node.callee.start,node.callee.end,name.startsWith('clear')?'__asNativeClear':
        name==='setTimeout'?'__asNativeTimeout':'__asNativeInterval']);
    }
    else if(callee===renderer+'.setAnimationLoop')
      edits.push([node.callee.start,node.callee.end,'__asNativeSetLoop']);
    else if(callee===renderer+'.render'){
      if(node.arguments.length!==2||pathOf(node.arguments[0])!==scene||pathOf(node.arguments[1])!==camera)
        unsupported='multi-pass-render';
      else edits.push([node.start,node.end,'void 0']);
    }else if(/(?:^|\.)(addEventListener|setInterval|setTimeout|requestAnimationFrame|setAnimationLoop)$/.test(callee))
      unsupported='unmanaged-lifecycle';
  });
  if(usesTimers&&shadowsTimer)return skip('shadowed-timer');
  if(unsupported)return skip(unsupported);
  if(objects.some(o=>o.actions.length>32||o.variable.length>100||o.actions.some(a=>a.length>100)))
    return skip('source-hint-budget');
  // Do not generate overlapping substitutions for nested callbacks or chained calls.
  const sorted=edits.sort((a,b)=>b[0]-a[0]);
  if(sorted.some((edit,i)=>i>0&&edit[1]>sorted[i-1][0]))return skip('overlapping-edits');
  let code=source;
  for(const [start,end,value] of sorted)code=code.slice(0,start)+value+code.slice(end);
  const hints=objects.filter(o=>['Mesh','Group','Object3D','InstancedMesh','Points','Line'].includes(o.type));
  return {entry,adapted:true,objects:hints,imports:imports.filter(n=>!managed.has(n)).map(n=>source.slice(n.start,n.end)).join('\n'),code,
    scene,camera,renderer,usesTimers,fitViewport,disposables:objects.filter(o=>['Timer','PMREMGenerator'].includes(o.type)).map(o=>o.variable)};
}

// Timers follow project time. Coalesce missed intervals to one invocation per frame.
const timerSource=`
const __asNativeTimers=new Map();
let __asNativeNow=0;
function __asNativeSchedule(repeat,f,delay=0,...args){
  if(typeof f!=='function')throw new TypeError('Expected timer callback');
  const ms=Math.max(0,Number(delay)||0);
  __asNativeTimers.set(++__asNativeId,{repeat,f,args,ms,at:__asNativeNow+ms});
  return __asNativeId;
}
const __asNativeClear=id=>__asNativeTimers.delete(id);
const __asNativeTimeout=__asNativeSchedule.bind(null,false);
const __asNativeInterval=__asNativeSchedule.bind(null,true);
function __asNativeTick(dt){
  __asNativeNow+=Math.max(0,dt*1000);
  for(const [id,t] of [...__asNativeTimers]){
    if(!__asNativeTimers.has(id)||__asNativeNow<t.at)continue;
    if(t.repeat)t.at=t.ms?__asNativeNow+t.ms-((__asNativeNow-t.at)%t.ms):__asNativeNow;
    else __asNativeTimers.delete(id);
    t.f.apply(globalThis,t.args);
  }
}`;

export function generateThreeFactory(plan){
  const {scene,camera,renderer,entry,objects}=plan;
  if(!plan.adapted)throw new Error('THREE_ENTRY_UNSUPPORTED');
  const hints=objects.map(o=>'['+o.variable+','+JSON.stringify({...o,entry})+']').join(',');
  return [
    '// AgentScape adapter for '+JSON.stringify(entry),
    plan.imports,
    'export async function createProject(__asNativeContext){',
    'const __asNativeFrames=new Map(); let __asNativeId=0, __asNativeLoop=null;',
    'const __asNativeRequest=f=>{__asNativeFrames.set(++__asNativeId,f);return __asNativeId};',
    'const __asNativeCancel=id=>__asNativeFrames.delete(id);',
    'const __asNativeSetLoop=f=>{__asNativeLoop=f};',
    plan.usesTimers?timerSource:'',
    plan.code,
    ';if(!'+renderer+'.domElement?.parentNode)__asNativeContext.container?.appendChild('+renderer+'.domElement);',
    plan.fitViewport?'__asNativeContext.rendering.fitViewport(__asNativeContext.container,'+renderer+','+camera+');':'',
    'return {scene:'+scene+',camera:'+camera+',renderer:'+renderer+',sourceHints:new WeakMap(['+hints+'].filter(([object])=>object?.isObject3D)), ',
    'update({timestamp,dt=0}){'+(plan.usesTimers?'__asNativeTick(dt);':'')+'__asNativeLoop?.(timestamp);for(const [id,f] of [...__asNativeFrames]){if(__asNativeFrames.delete(id))f(timestamp);}},',
    'dispose(){__asNativeFrames.clear();__asNativeLoop=null;'+(plan.usesTimers?'__asNativeTimers.clear();':'')+
      plan.disposables.map(name=>name+'?.dispose();').join('')+renderer+'.dispose();}};',
    '}'
  ].join('\n');
}
