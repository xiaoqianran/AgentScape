import {parse} from '@babel/parser';

// Only annotate a component's direct Three root. A chair component may contain
// several anonymous screws; applying "chair" to each mesh would corrupt search.
export function annotateFiber(code,entry,discovery){
  if(code.length>1_000_000||code.includes('__asFiber')||!/<(?:mesh|group|instancedMesh)\b/.test(code))return null;
  let body;
  try{
    body=parse(code,{sourceType:'module',plugins:entry.endsWith('.tsx')?['jsx','typescript']:['jsx']}).program.body;
  }catch{return null;}
  const edits=[],callbacks=[];
  function inspect(variable,fn){
    if(!/^[A-Z][A-Za-z0-9_$]{0,99}$/.test(variable||'')||!fn?.body)return;
    const roots=fn.body.type==='BlockStatement'?fn.body.body.filter(n=>n.type==='ReturnStatement').map(n=>n.argument):[fn.body];
    for(const root of roots){
      const tag=root?.openingElement;
      if(!tag||!['mesh','group','instancedMesh'].includes(tag.name.name))continue;
      if(tag.attributes.some(a=>a.type==='JSXSpreadAttribute'||a.name?.name==='onUpdate'))continue;
      const callback='__asFiberUpdate'+callbacks.length;
      const data=JSON.stringify({entry,variable,line:tag.loc.start.line});
      callbacks.push('function '+callback+'(object){__asFiberRecord(object,'+data+')}');
      edits.push([tag.name.end,' onUpdate={'+callback+'}']);
    }
  }
  for(const statement of body){
    const n=statement.type.startsWith('Export')?statement.declaration:statement;
    if(n?.type==='FunctionDeclaration')inspect(n.id?.name,n);
    if(n?.type==='VariableDeclaration')for(const decl of n.declarations){
      if(['ArrowFunctionExpression','FunctionExpression'].includes(decl.init?.type))inspect(decl.id?.name,decl.init);
    }
  }
  if(!edits.length||edits.length>512)return null;
  for(const [offset,value] of edits.reverse())code=code.slice(0,offset)+value+code.slice(offset);
  return {code:code+'\nimport {recordFiberSource as __asFiberRecord} from '+JSON.stringify(discovery)+';\n'+callbacks.join('\n'),map:null};
}
