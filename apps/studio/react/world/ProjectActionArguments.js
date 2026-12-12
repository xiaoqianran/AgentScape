/** Human-facing inputs for the scalar subset of custom-action JSON Schema. */
const SCALAR_TYPES = new Set(['string', 'number', 'integer', 'boolean']);

export function formFieldsForAction(schema) {
  if (!schema || schema.type !== 'object' || !schema.properties || typeof schema.properties !== 'object'
    || Array.isArray(schema.properties) || schema.patternProperties || schema.oneOf || schema.anyOf || schema.allOf) return null;
  const entries = Object.entries(schema.properties);
  if (entries.length > 20 || !Array.isArray(schema.required ?? [])) return null;
  const required = new Set(schema.required || []);
  if ([...required].some(key => !Object.prototype.hasOwnProperty.call(schema.properties, key))) return null;
  const fields = [];
  for (const [name, definition] of entries) {
    if (!definition || !SCALAR_TYPES.has(definition.type) || definition.oneOf || definition.anyOf || definition.allOf) return null;
    if (definition.enum && (!Array.isArray(definition.enum) || definition.enum.some(value => {
      if (definition.type === 'integer') return !Number.isInteger(value);
      return typeof value !== (definition.type === 'integer' ? 'number' : definition.type);
    }))) return null;
    fields.push({ name, type:definition.type, required:required.has(name), description:definition.description || '',
      values:definition.enum || null, minimum:definition.minimum, maximum:definition.maximum,
      defaultValue:definition.default });
  }
  return fields;
}

export function initialActionFieldValues(fields) {
  return Object.fromEntries(fields.filter(field => field.defaultValue !== undefined)
    .map(field => [field.name, String(field.defaultValue)]));
}

export function actionArgumentsFromFields(fields, values, partial = false) {
  const args = Object.create(null);
  for (const field of fields) {
    const raw = values[field.name] ?? '';
    if (raw === '') {
      if (field.required && !partial) throw new Error('请填写动作参数：' + field.name);
      continue;
    }
    let value = raw;
    if (field.type === 'number' || field.type === 'integer') {
      value = Number(raw);
      if (!Number.isFinite(value) || (field.type === 'integer' && !Number.isInteger(value))) throw new Error('动作参数应为有效数字：' + field.name);
      if (field.minimum != null && value < field.minimum || field.maximum != null && value > field.maximum)
        throw new Error('动作参数超出范围：' + field.name);
    } else if (field.type === 'boolean') {
      if (!['true', 'false'].includes(raw)) throw new Error('动作参数应为布尔值：' + field.name);
      value = raw === 'true';
    }
    if (field.values && !field.values.includes(value)) throw new Error('动作参数不在允许值内：' + field.name);
    args[field.name] = value;
  }
  return Object.fromEntries(Object.entries(args));
}

export function actionFieldsFromJson(fields, text) {
  const args = parseActionJson(text);
  const values = Object.fromEntries(Object.entries(args).map(([key,value]) => [key,String(value)]));
  const converted = actionArgumentsFromFields(fields, values, true);
  for (const [key,value] of Object.entries(args)) {
    if (!Object.hasOwn(converted,key) || converted[key] !== value)
      throw new Error('表单无法保留参数「' + key + '」，请在 JSON 中继续编辑');
  }
  return values;
}

/** Advanced JSON is still subject to the authoritative Runtime schema validation. */
export function parseActionJson(text) {
  const value=JSON.parse(text);
  if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('动作参数必须是 JSON 对象');
  return value;
}

/** Sample each visible/selected entity once per refresh, even if it appears in both panels. */
export function sampleProjectInspections(scene, ids, actor) {
  const result=Object.create(null);
  for(const id of new Set(ids.filter(Boolean))){
    try{result[id]=scene.inspect(id,actor?{actor}:{});}
    catch{result[id]=null;}
  }
  return result;
}

/** Project action groups are derived from the same SceneFacade capability projection used by MCP. */
export function projectActionGroups(view) {
  return (view?.project?.entities||[]).map(entity=>({
    id:entity.id,label:entity.label||entity.id,description:entity.description||'',
    actions:(entity.capabilities||[]).filter(action=>action.executor==='project-action'&&action.source==='project')
  })).filter(entity=>entity.actions.length>0);
}
