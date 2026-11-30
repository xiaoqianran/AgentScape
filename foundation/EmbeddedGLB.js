/** Reject external glTF resources before any loader or compiler can fetch them. */
export function assertEmbeddedGLB(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 20 || bytes.length > 32 * 1024 * 1024) throw new Error('ASSET_INPUT_INVALID');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.length || view.getUint32(16, true) !== 0x4e4f534a) throw new Error('INVALID_GLB');
  const length = view.getUint32(12, true);
  if (length > bytes.length - 20) throw new Error('INVALID_GLB');
  const document = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)).trim());
  if ([...(document.buffers || []), ...(document.images || [])].some(item => item.uri != null)) throw new Error('EXTERNAL_RESOURCE_FORBIDDEN');
  if ((document.nodes?.length || 0) > 256) throw new Error('ASSET_NODE_LIMIT');
  const parents = new Set();
  for (const node of document.nodes || []) for (const child of node.children || []) {
    if (!Number.isInteger(child) || child < 0 || parents.has(child)) throw new Error('INVALID_NODE_HIERARCHY');
    parents.add(child);
  }
  const visit = (index, ancestors = new Set()) => {
    if (ancestors.has(index) || ancestors.size > 16 || !document.nodes?.[index]) throw new Error('INVALID_NODE_HIERARCHY');
    const next = new Set(ancestors).add(index);
    for (const child of document.nodes[index].children || []) visit(child, next);
  };
  for (let i = 0; i < (document.nodes?.length || 0); i++) visit(i);
  return document;
}
