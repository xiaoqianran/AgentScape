// Shared installed-package and source smoke: run against the actual world kernel.
import assert from 'node:assert/strict';

export async function exerciseExtensionSnapshots(createHeadlessWorld) {
  const id='example.caption';
  const v1={id,version:1,parse(value) {
    if (typeof value?.label !== 'string') throw Error('LABEL_REQUIRED');
    return { label:value.label };
  }};
  const v2={id,version:2,parse(value) {
    if (typeof value?.caption !== 'string') throw Error('CAPTION_REQUIRED');
    return {caption:value.caption};
  },migrate:{1:value=>({caption:value.label})}};
  const broken={...v2,migrate:{1:()=>{throw Error('MIGRATION_FAILED');}}};
  const worlds=[v1,null,v2,broken].map(codec=>createHeadlessWorld({extensionCodecs:codec?[codec]:[]}));
  const [source,opaque,migrated,failing]=worlds;
  try {
    await Promise.all(worlds.map(world=>world.init()));
    await source.mutate('place cup',()=>source.commands.spawn('cup',{id:'c',position:[0,2,0]}));
    const input=source.snapshot();
    input.extensions={[id]:{version:1,required:false,state:{label:'North',discard:'transient'},vendor:'opaque'}};
    assert.equal(source.snapshot().extensions?.[id],undefined,'detached snapshot must not mutate live world');
    await source.restore(input);
    const saved=source.snapshot();
    assert.deepEqual(saved.extensions[id],{version:1,required:false,state:{label:'North'},vendor:'opaque'});
    assert.equal(source.snapshot().objects[0].id,'c');
    // A host without a codec retains only opaque JSON, including envelope metadata.
    await opaque.restore(saved);
    assert.deepEqual(opaque.snapshot().extensions,saved.extensions);
    assert.equal(opaque.extensionCodecs.has(id),false);
    const detached=opaque.snapshot();
    detached.extensions[id].state.label='external edit';
    assert.equal(opaque.snapshot().extensions[id].state.label,'North');
    await migrated.restore(opaque.snapshot());
    assert.deepEqual(migrated.snapshot().extensions[id],{version:2,required:false,state:{caption:'North'},vendor:'opaque'});
    const required=source.snapshot();
    required.extensions[id].required=true;
    required.objects=[];
    await failing.mutate('keep original',()=>failing.commands.spawn('cup',{id:'untouched',position:[1,2,0]}));
    for (const [target,expected] of [[opaque,{code:'SCENE_EXTENSION_UNSUPPORTED'}],[failing,/MIGRATION_FAILED/]]) {
      const before=target.snapshot(), revision=target.revision;
      await assert.rejects(target.restore(required),expected);
      assert.deepEqual(target.snapshot(),before,'failed required restore must not change existing world');
      assert.equal(target.revision,revision);
    }
    await migrated.restore(required);
    assert.deepEqual(migrated.snapshot().extensions[id],{version:2,required:true,state:{caption:'North'},vendor:'opaque'});
    const invalid=source.snapshot();invalid.extensions[id].state={notALabel:true};invalid.objects=[];
    const before=source.snapshot(),revision=source.revision;
    await assert.rejects(source.restore(invalid),/LABEL_REQUIRED/);
    assert.deepEqual(source.snapshot(),before);
    assert.equal(source.revision,revision);
  } finally { for (const world of worlds) world.dispose(); }
}
