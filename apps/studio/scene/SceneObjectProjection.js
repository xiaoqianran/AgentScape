const runtimeLabel = (record, id) => (
  record?.label || record?.manifest?.label || record?.object?.name || record?.asset || record?.assetId || id
);

const selectionMatches = (selection, source, id) => (
  selection?.source === source && selection.id === id
);

/** @param {{source:'runtime'|'authoring'|'environment',id:string}|null} selection */
export function sceneRowIsSelected(row, selection = null) {
  return Boolean(row && selectionMatches(selection, row.source, row.id));
}

export function sceneProjectionKey(source, id) {
  return source + ':' + id;
}

/**
 * Projects formal Runtime World Entities without leaking ObjectStore records into Studio UI.
 */
export function collectRuntimeSceneRows(objects, selection = null) {
  return (objects || [])
    .map((record) => ({
      key:sceneProjectionKey('runtime',record.id),
      source:'runtime',
      kind:'entity',
      id:record.id,
      assetId:record.asset ?? record.assetId ?? null,
      type:record.type ?? record?.manifest?.type ?? null,
      label:runtimeLabel(record,record.id),
      parentKey:'runtime-root',
      selected:selectionMatches(selection,'runtime',record.id)
    }))
    .sort((a,b)=>a.id.localeCompare(b.id));
}

function flattenAuthoringNode(node, parentKey, selection, rows) {
  if (!node?.id) return;
  const key=sceneProjectionKey('authoring',node.id);
  rows.push({
    key,
    source:'authoring',
    kind:'authoring-node',
    id:node.id,
    assetId:null,
    type:node?.components?.modelRef ? 'model' : node?.components?.mesh ? 'mesh' : 'node',
    label:node.name || node.id,
    parentKey,
    selected:selectionMatches(selection,'authoring',node.id)
  });
  for (const child of node.children || []) flattenAuthoringNode(child,key,selection,rows);
}

/**
 * Projects the persistent AuthoringDocument identity graph. Runtime GLTF descendants are intentionally opaque.
 */
export function collectAuthoringSceneRows(document, selection = null) {
  if (!document?.root) return [];
  const rows=[];
  for (const child of document.root.children || []) {
    flattenAuthoringNode(child,'authoring-root',selection,rows);
  }
  return rows;
}

/**
 * Builds the Studio read model. Runtime and Authoring identities remain tagged and never collapse.
 */
/**
 * @param {{runtimeObjects?:any[],authoringDocument?:any,environment?:any,selection?:any}} options
 */
export function collectStudioSceneProjection({
  runtimeObjects = [],
  authoringDocument = null,
  environment = null,
  selection = null
} = {}) {
  const roots=[
    {
      key:'environment-root',
      source:'environment',
      kind:'group',
      id:'environment-root',
      label:'Environment',
      parentKey:null,
      selected:false
    },
    {
      key:'runtime-root',
      source:'runtime',
      kind:'group',
      id:'runtime-root',
      label:'Runtime Entities',
      parentKey:null,
      selected:false
    },
    {
      key:'authoring-root',
      source:'authoring',
      kind:'group',
      id:'authoring-root',
      label:'Authoring',
      parentKey:null,
      selected:false
    }
  ];

  const environmentRows=environment?.id ? [{
    key:sceneProjectionKey('environment',environment.id),
    source:'environment',
    kind:'environment',
    id:environment.id,
    label:environment.title || environment.label || environment.id,
    parentKey:'environment-root',
    selected:selectionMatches(selection,'environment',environment.id)
  }] : [];
  // Only named, selectable native interactions are projected. Decorative meshes
  // are not Runtime entities and must not be advertised as independently editable.
  const seenInteractions=new Set();
  for (const item of environment?.interactions || []) {
    if (!environment?.id || !item?.id || !item?.object) continue;
    const interactionId=item.contractId || item.id;
    if (seenInteractions.has(interactionId)) continue;
    seenInteractions.add(interactionId);
    environmentRows.push({
      key:sceneProjectionKey('environment',interactionId),
      source:'environment',
      kind:'environment-interaction',
      id:interactionId,
      label:item.label || item.object.name || interactionId,
      parentKey:sceneProjectionKey('environment',environment.id),
      selected:selectionMatches(selection,'environment',interactionId)
    });
  }

  const runtimeRows=collectRuntimeSceneRows(runtimeObjects,selection);
  const authoringRows=collectAuthoringSceneRows(authoringDocument,selection);

  return {
    roots:roots.filter((root)=>root.source !== 'authoring' || authoringRows.length > 0),
    rows:[...environmentRows,...runtimeRows,...authoringRows],
    runtimeRows,
    authoringRows,
    environmentRows
  };
}

// Compatibility helpers for non-React callers. New Studio code should use collectStudioSceneProjection.
export function collectSceneObjectSummaries(objects, selectedId = null) {
  const selection=selectedId ? { source:'runtime', id:selectedId } : null;
  return collectRuntimeSceneRows(objects,selection).map(({key,source,kind,parentKey,...row})=>row);
}

export function collectSceneObjects(store, selectedId = null) {
  return collectSceneObjectSummaries(
    store.list().map(([id,record])=>({
      id,
      assetId:record?.assetId || null,
      type:record?.manifest?.type || null,
      label:runtimeLabel(record,id)
    })),
    selectedId
  );
}

/**
 * Outliner-only view: preserve document order and ancestor context while
 * filtering. Never create a second selection identity or alter the projection.
 * @param {any[]} rows
 * @param {(row:any)=>boolean} matches
 * @param {boolean} searching
 * @param {Set<string>} collapsed
 */
export function visibleSceneHierarchy(rows, matches, searching, collapsed = new Set()) {
  const byKey=new Map(rows.map(row=>[row.key,row]));
  const parents=new Set(rows.map(row=>row.parentKey));
  const included=new Set();
  if(searching) {
    for(const row of rows) {
      if(!matches(row)) continue;
      let current=row;
      while(current&&!included.has(current.key)) {
        included.add(current.key);
        current=byKey.get(current.parentKey);
      }
    }
  }
  const result=[];
  for(const row of rows) {
    if(searching&&!included.has(row.key)) continue;
    let depth=0,hidden=false;
    let current=byKey.get(row.parentKey);
    const seen=new Set([row.key]);
    while(current&&!seen.has(current.key)) {
      seen.add(current.key);
      depth++;
      if(!searching&&collapsed.has(current.key)) { hidden=true;break; }
      current=byKey.get(current.parentKey);
    }
    if(!hidden) result.push({...row,depth,hasChildren:parents.has(row.key),contextOnly:searching&&!matches(row)});
  }
  return result;
}
