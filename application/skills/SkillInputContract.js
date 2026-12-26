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
