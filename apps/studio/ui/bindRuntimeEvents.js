export function bindRuntimeEvents({ world, editor, inspector, taskPanel, ui, autosave = null, reload = () => location.reload() }) {
  const disposers = [];
  const listen = (type, handler) => {
    const dispose = world.events.on(type,handler);
    if (typeof dispose === 'function') disposers.push(dispose);
  };
  const log = (text,kind)=>taskPanel.log(text,kind);

  listen('renderer.device-lost',async ({ api, reason, message })=>{
    let saved=false;
    try {
      const result=autosave?.flush?.();
      saved=Boolean(result?.then ? await result : result);
    } catch (error) {
      log(`渲染中断后的自动保存失败：${error.message}`,'error');
    }
    const backend=api || 'GPU';
    ui.setRuntimeStatus('error','渲染已中断 · 点击恢复');
    ui.setRuntimeRecoveryAction?.(reload,'渲染已中断 · 点击恢复');
    log(`渲染设备丢失：${backend} · ${reason || 'unknown'} · ${message || 'unknown'}${saved ? ' · 场景已保存' : ''}`,'error');
  });
  for(const event of ['world.session.ready','world.session.reset','world.session.changed'])
    listen(event,()=>ui.setRuntimeStatus('ready','就绪'));
  listen('renderer.error',({ type, message })=>log(`渲染错误：${type || 'GPUError'} · ${message || 'unknown'}`,'error'));
  listen('renderer.generated-visual-ready',({ format, splatCount })=>{
    const count=Number.isFinite(splatCount) ? splatCount.toLocaleString() : '?';
    log(`生成视觉已就绪：${String(format || 'unknown').toUpperCase()} · ${count} splats`,'result');
  });
  listen('renderer.generated-visual-error',({ format, message })=>{
    log(`生成视觉加载失败：${String(format || 'unknown').toUpperCase()} · ${message || 'unknown'}`,'error');
  });
  listen('tool.called',(event)=>{
    taskPanel.observeAgentTool?.(event);
    log(`工具：${event.name} ${JSON.stringify(event.args)}`,'tool');
  });
  listen('agent.sequence',(event)=>taskPanel.observeAgentSequence?.(event));
  listen('interaction',(event)=>log(`动作：${event.action} ${event.id}`,'tool'));
  listen('locomotion.started',({ id, waypoints, pathCost })=>log(`行走：${id} · ${waypoints} 个路径点 · ${pathCost ?? '?'} 米`,'tool'));
  listen('locomotion.arrived',({ id, elapsed })=>log(`已到达：${id} · ${elapsed} 秒`,'result'));
  listen('locomotion.blocked',({ id, reason })=>log(`受阻：${id} · ${reason}`,'error'));
  listen('editor.selection',({ id })=>{
    inspector.render(id);

  });
  listen('editor.transform',({ id })=>inspector.render(id));
  listen('object.removed',({ id,replacing })=>{
    if(replacing){
      if(editor.selectedId===id)editor.suspendSelectionBinding();
      return;
    }
    if(editor.selection?.ids?.includes(id))editor.selectMany(editor.selectedIds.filter(value=>value!==id));
    else if (editor.selectedId === id) editor.select(null);
    log(`已删除：${id}`,'tool');
  });
  listen('object.spawned',({id})=>{
    if(editor.selectedId===id)editor.rebindSelection();
  });
  listen('scene.restored',()=>{
    if(editor.selectedId && editor.organization && editor.interactionMode==='edit'){
      editor.selectMany(editor.selectedIds);
      editor.rebindSelection();
    }else if(editor.selectedId){
      if(world.queries.hasObject(editor.selectedId))editor.rebindSelection();
      else editor.select(null);
    }
  });
  listen('object.duplicated',({ sourceId, id })=>log(`已复制：${sourceId} → ${id}`,'tool'));
  listen('history.recorded',({ label })=>log(`历史记录：${label}`,'history'));
  listen('history.applied',({ direction, label })=>log(`${direction === 'undo' ? '撤销' : direction === 'redo' ? '重做' : direction}：${label}`,'history'));
  listen('history.skipped',({id})=>log('已跳过失效对象的历史记录：'+id+'；未修改其他对象，原编辑覆盖仍保留。','history'));
  listen('sceneGraph.updated',({ edges })=>{
    log(`场景图 · ${edges} 条关系`,'graph');
    if (editor.selectedId && world.queries.hasObject(editor.selectedId)) inspector.render(editor.selectedId);
  });
  listen('scene.autosave.forked',({name})=>log('另一标签页已保存主存档，当前编辑已转入 '+name,'result'));
  listen('scene.autosaved',({ objects })=>log(`已自动保存 · ${objects} 个对象`,'autosave'));
  listen('scene.autosave.failed',({ code, stage, message })=>{
    if(code==='PROJECT_STORAGE_CONFLICT'){log(message,'error');return;}
    const reason=code==='AUTOSAVE_QUOTA_EXCEEDED' ? '浏览器存储空间不足' : stage==='serialize' ? '场景序列化失败' : '浏览器保存失败';
    log(`自动保存失败：${reason} · 当前修改尚未持久化，请导出场景备份`,'error');
  });
  listen('scene.autosave.retry-exhausted',({ attempts })=>{
    log(`自动保存重试 ${attempts} 次后仍失败 · 请立即导出场景备份`,'error');
  });

  return {
    dispose() {
      while (disposers.length) disposers.pop()?.();
    }
  };
}
