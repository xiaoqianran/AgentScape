import { Ajv2020 } from 'ajv/dist/2020.js';

// Public skills use JSON Schema 2020-12. Format annotations are complemented by
// domain validators; never coerce, supply defaults, or remove unknown input.
const ajv=new Ajv2020({strictSchema:false,strictTypes:false,validateFormats:false,addUsedSchema:false});
const cache=new Map();

export function skillValidator(schema) {
  const key=JSON.stringify(schema);
  let validate=cache.get(key);
  if (!validate) {
    try { validate=ajv.compile(schema); }
    finally { ajv.removeSchema(schema); }
    if (cache.size>=128) cache.delete(cache.keys().next().value);
    cache.set(key,validate);
  }
  return validate;
}

export function schemaDetails(errors) {
  return errors.map(error=>{
    const segments=error.instancePath.split('/').slice(1).map(v=>v.replace(/~1/g,'/').replace(/~0/g,'~'));
    if (error.keyword==='required') segments.push(error.params.missingProperty);
    return {path:segments.join('.').slice(0,240),code:error.keyword,message:(error.message||'Invalid input').slice(0,240)};
  }).sort((a,b)=>b.path.length-a.path.length).slice(0,12);
}

// Return bounded schema issues to the model, never rejected raw input values.
export function validationDetails(error) {
  if (!Array.isArray(error?.issues)) return [];
  const flatten = (issues,prefix=[]) => issues.flatMap(issue => {
    const path=[...prefix,...(issue.path??[])];
    if (issue.code !== 'invalid_union' || !Array.isArray(issue.errors)) return [{...issue,path}];
    const branches = issue.errors.filter(Array.isArray);
    if (!branches.length) return [{...issue,path}];
    const ranked = branches.map(items => ({
      items, depth:Math.max(0, ...items.map(item => item.path?.length || 0))
    })).sort((a, b) => b.depth - a.depth || a.items.length - b.items.length);
    return flatten(ranked[0].items,path);
  });
  return flatten(error.issues).slice(0, 12).map(issue => ({
    path:Array.isArray(issue.path) ? issue.path.join('.').slice(0,240) : '',
    code:issue.code || 'invalid_input',
    message:String(issue.message || 'Invalid input').slice(0, 240)
  }));
}
