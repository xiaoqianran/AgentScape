/** Capture browser drag entries before the drop event releases its data store. */
export async function readDroppedSources(transfer) {
  const items = Array.from(transfer.items || []).filter(item => item.kind === 'file');
  const entries = items.map(item => item.webkitGetAsEntry?.());
  const result = [];
  const add = (path,file) => result.push({path,file});
  if (!entries.some(entry => entry?.isDirectory)) {
    for (const file of transfer.files) add(file.name,file);
    return result;
  }
  async function visit(entry,prefix) {
    if (!entry) throw new Error('无法读取拖入的文件');
    if (entry.isFile) {
      const file = await new Promise((resolve,reject) => entry.file(resolve,reject));
      add(prefix+entry.name,file);
      return;
    }
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) return;
    const reader = entry.createReader();
    let batch;
    do {
      batch = await new Promise((resolve,reject) => reader.readEntries(resolve,reject));
      for (const child of batch) await visit(child,prefix+entry.name+'/');
    } while (batch.length);
  }
  for (const entry of entries) await visit(entry,'');
  if (entries.length === 1) for (const item of result) item.path=item.path.slice(entries[0].name.length+1);
  return result;
}
