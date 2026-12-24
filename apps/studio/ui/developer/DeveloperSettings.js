import { RESOURCE_BUDGET } from '../../../../modules/asset/model/resourceBudget.js';
import '../../react/developer/DeveloperSettings.css';
import { readCapabilityHealth, readCapabilityStatus, unavailableCapabilityStatus } from '../../config/capabilityEntry.js';

export class DeveloperSettings {
  constructor({ dialog, world, tools, gateway, initialCapabilityStatus = unavailableCapabilityStatus(), log = () => {}, onCapabilityStatusChange = () => {} }) {
    this.dialog = dialog;
    this.world = world;
    this.tools = tools;
    this.gateway = gateway;
    this.capabilityStatus = initialCapabilityStatus;
    this.log = log;
    this.onCapabilityStatusChange = onCapabilityStatusChange;
    const q = (selector) => dialog.querySelector(selector);
    this.capabilityRows = {
      agent: q('#capability-agent-status'),
      assetCompile: q('#capability-compile-status')
    };
    this.capabilityHelp = q('#capability-status-help');
    this.refreshCapabilitiesButton = q('#refresh-capabilities');
    this.rendererReport = q('#renderer-report');
    this.engineReport = q('#engine-report');
    this.compilerReport = q('#compiler-report');
    this.assetQuery = q('#asset-query');
    this.assetResults = q('#asset-results');
    this.lastValidation = null;
    this.interactionSource = null;
    this.interactionVersion = 0;
    this.listeners = new AbortController();
    this.disposed = false;
    this.focusFrame = 0;
  }

  init() {
    const { signal } = this.listeners;
    this.renderCapabilityStatus(this.capabilityStatus);
    this.renderRendererStatus();
    this.refreshCapabilitiesButton.addEventListener('click', () => { this.refreshCapabilityStatus(); }, { signal });
    this.dialog.querySelector('#validate-world').addEventListener('click', () => { this.validate(); }, { signal });
    this.dialog.querySelector('#repair-world').addEventListener('click', () => { this.repair(); }, { signal });
    this.dialog.querySelector('#verify-trace').addEventListener('click', () => { this.verifyTrace(); }, { signal });
    this.dialog.querySelector('#compile-url-button').addEventListener('click', () => {
      const url = this.dialog.querySelector('#compiler-url').value.trim();
      if (url) this.compileAndRegister({ url });
    }, { signal });
    this.dialog.querySelector('#compile-file-button').addEventListener('click', async () => {
      const file = this.dialog.querySelector('#compiler-file').files?.[0];
      if (!file) return;
      if (file.size > RESOURCE_BUDGET.maxInputBytes) {
        this.compilerReport.textContent = `文件过大：${Math.ceil(file.size / 1024 / 1024)} MiB；上限 ${Math.ceil(RESOURCE_BUDGET.maxInputBytes / 1024 / 1024)} MiB。`;
        return;
      }
      await this.compileAndRegister({ bytes: new Uint8Array(await file.arrayBuffer()), sourceName: file.name });
    }, { signal });
    this.dialog.querySelector('#asset-search-button').addEventListener('click', () => this.searchAssets(), { signal });
    this.dialog.querySelector('#prepare-interaction-button')?.addEventListener('click', () => { this.prepareInteraction(); }, { signal });
    this.dialog.querySelector('#register-interaction-button')?.addEventListener('click', () => { this.registerInteraction(); }, { signal });
    for(const selector of ['#compiler-file','#interaction-urdf']) this.dialog.querySelector(selector)?.addEventListener('change',()=>{
      this.interactionVersion++;this.interactionSource=null;
      const review=this.dialog.querySelector('#interaction-review');if(review)review.hidden=true;
      const report=this.dialog.querySelector('#interaction-proposal');if(report)report.textContent='文件已变化，请重新分析候选。';
    }, { signal });
    this.assetQuery.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); this.searchAssets(); }
    }, { signal });
    this.renderAssetResults(this.world.assetModule.catalog.list().slice(0, 5));
    return this;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.listeners?.abort();
    globalThis.cancelAnimationFrame?.(this.focusFrame);
  }

  open() {
    if (this.disposed) return;
    if (typeof this.dialog.showModal === 'function') this.dialog.showModal();
    else this.dialog.setAttribute('open', '');
    this.renderRendererStatus();
    cancelAnimationFrame(this.focusFrame);
    this.focusFrame = requestAnimationFrame(() => {
      if (!this.disposed) this.refreshCapabilitiesButton.focus();
    });
  }

  renderRendererStatus() {
    const info = this.world.rendering?.diagnostics?.() || {};
    const backend = info.backend === 'webgpu' ? 'WebGPU' : info.backend === 'webgl2' ? 'WebGL2' : String(info.backend || 'unknown');
    const mode = info.requestedMode || 'auto';
    const health = info.health || 'ready';
    const gpuTime = Number.isFinite(info.gpuTimeMs) ? `${info.gpuTimeMs.toFixed(3)} ms` : '—';
    const timing = info.gpuTiming ? `启用 · ${gpuTime} · ${info.gpuTimingState??'pending'}` : '关闭';
    const compatibility = info.compatibilityMode === true ? 'compatibility' : info.compatibilityMode === false ? 'core' : '—';
    const features = rendererFeatureSummary(info.features);
    const limits = rendererLimitSummary(info.limits);
    const generatedVisual = rendererGeneratedVisualSummary(info.generatedVisual);
    const milliseconds=value=>Number.isFinite(value)?`${value.toFixed(2)} ms`:'—';
    const tracked=info.trackedMemory?.totalBytes;
    const memoryText=Number.isFinite(tracked)?(tracked/1048576).toFixed(1)+' MiB':'—';
    const performanceSummary=`GPU 渲染 P95 ${milliseconds(info.gpuRenderMs?.p95)} · 渲染器记账内存 ${memoryText}（非设备显存） · 帧间隔 P50/P95 ${milliseconds(info.frameIntervalMs?.p50)} / ${milliseconds(info.frameIntervalMs?.p95)} · 渲染提交 CPU P95 ${milliseconds(info.renderCpuMs?.p95)} · Draw calls ${info.workload?.drawCalls ?? '—'} · 三角形 ${info.workload?.triangles ?? '—'}`;
    renderTechnicalReport(
      this.rendererReport,
      `${backend} · ${health}`,
      `模式 ${mode} · fallback ${info.fallback ? '是' : '否'} · GPU timing ${timing} · ${performanceSummary} · WebGPU ${compatibility} · ${features} · ${limits} · ${generatedVisual}`
    );
  }

  async refreshCapabilityStatus() {
    if (this.disposed) return;
    this.refreshCapabilitiesButton.disabled = true;
    this.refreshCapabilitiesButton.textContent = '检查中…';
    try {
      const [status, health] = await Promise.all([readCapabilityStatus(), readCapabilityHealth()]);
      if (this.disposed) return;
      this.capabilityHealth = health;
      this.capabilityStatus = status;
      this.renderCapabilityStatus(status);
      this.onCapabilityStatusChange(status);
    } catch (error) {
      if (!this.disposed) this.log(`能力状态刷新失败：${error.message}`, 'error');
    } finally {
      if (!this.disposed) {
        this.refreshCapabilitiesButton.disabled = false;
        this.refreshCapabilitiesButton.textContent = '刷新';
      }
    }
  }

  renderCapabilityStatus(status) {
    for (const key of ['agent', 'assetCompile']) {
      const configured = Boolean(status?.[key]?.available);
      const row = this.capabilityRows[key];
      const health = this.capabilityHealth?.[key];
      row.textContent = !configured ? '未配置' : ({ ok:'正常', slow:'响应缓慢', down:'无法连接' }[health] || '已配置');
      row.dataset.available = configured ? 'true' : 'false';
    }
    this.capabilityHelp.textContent = status?.hostMode === 'standalone'
      ? '独立运行模式 · 本机世界可正常使用，外部服务按需连接。'
      : status?.source === 'server'
      ? '能力由部署适配器提供；健康状态仅反映适配器检查，不保证上游服务可用。'
      : `无法读取能力状态：${status?.reason || '未知错误'}`;
  }

  async validate() {
    try {
      this.lastValidation = await this.tools.call('validateWorld', {});
      const report = this.lastValidation;
      renderTechnicalReport(this.engineReport, report.ok ? '通过' : '失败', `严重问题 ${report.counts.hard} · 建议项 ${report.counts.advisory} · ${report.coverage.objects} 个对象 · ${report.coverage.relations} 条关系`);
      this.log(`验证 · 严重问题 ${report.counts.hard} · 建议项 ${report.counts.advisory}`, report.ok ? 'result' : 'error');
    } catch (error) {
      this.engineReport.textContent = `验证失败：${error.message}`;
      this.log(`验证错误：${error.message}`, 'error');
    }
  }

  async repair() {
    try {
      const result = await this.tools.call('repairWorld', { report: this.lastValidation || undefined });
      this.lastValidation = await this.tools.call('validateWorld', {});
      const report = this.lastValidation;
      renderTechnicalReport(this.engineReport, report.ok ? '通过' : '失败', `严重问题 ${report.counts.hard} · 建议项 ${report.counts.advisory}`);
      this.log(`修复 · ${result.accepted ? '已接受' : '已拒绝'} · ${result.applied?.length || 0} 项变更`, result.accepted ? 'result' : 'error');
    } catch (error) {
      this.log(`修复错误：${error.message}`, 'error');
    }
  }

  async verifyTrace() {
    try {
      const result = await this.tools.call('verifyTrace', {});
      this.engineReport.textContent = `追踪链 ${result.ok ? '通过' : '失败'} · ${result.entries ?? 0} 个事件 · ${result.lastHash || '无哈希'}`;
    } catch (error) {
      this.log(`追踪链错误：${error.message}`, 'error');
    }
  }

  async compileAndRegister({bytes:fileBytes,...input}) {
    try {
      this.compilerReport.textContent = '编译中…';
      const response = await this.world.skills.invoke('compileAsset', input, { profile: 'builder', actor: 'human', fileBytes });
      if (!response.success) throw new Error(response.error.message);
      const result = response.result;
      const manifest = result.manifest;
      const inspection = result.inspection.stats;
      renderTechnicalReport(this.compilerReport, manifest.id, `${result.quality.status} · ${manifest.type} · ${inspection.nodes} 个节点 · ${inspection.meshes} 个网格 · 碰撞体 ${manifest.compiler.collisionStrategy}`);
      this.log(`资产已编译：${manifest.id}`, 'result');
      this.renderAssetResults(this.world.assetModule.catalog.list().slice(0, 8));
    } catch (error) {
      this.compilerReport.textContent = `编译失败：${error.message}`;
      this.log(`编译错误：${error.message}`, 'error');
    }
  }

  async prepareInteraction() {
    const report=this.dialog.querySelector('#interaction-proposal'),button=this.dialog.querySelector('#prepare-interaction-button');
    const panel=this.dialog.querySelector('#interaction-review');
    const version=++this.interactionVersion;
    this.interactionSource=null;panel.hidden=true;button.disabled=true;
    try {
      const file=this.dialog.querySelector('#compiler-file').files?.[0],urdf=this.dialog.querySelector('#interaction-urdf').files?.[0];
      if(!file)throw new Error('请先选择 GLB 文件。');
      if(file.size>32*1024*1024 || (urdf && urdf.size>1024*1024))throw new Error('GLB 上限 32 MiB，URDF 上限 1 MiB。');
      report.textContent='正在分析几何和机械结构候选…';
      const source={bytes:new Uint8Array(await file.arrayBuffer()),name:file.name,...(urdf?{urdfBytes:new Uint8Array(await urdf.arrayBuffer())}:{})};
      const proposal=await this.world.assetModule.prepareInteraction(source);
      if(version!==this.interactionVersion)return;
      this.interactionSource=source;
      const review={proposalId:proposal.proposalId,confirmed:true,physics:{body:proposal.parts.length?'fixed':'dynamic',mass:null,friction:null},
        parts:proposal.parts.map(part=>({id:part.id,node:part.node,parent:part.parent || '$root',physics:{body:'dynamic',mass:null,friction:null},joint:{
          type:part.joint.type,axis:part.joint.axis || null,parentAnchor:part.joint.parentAnchor || null,childAnchor:part.joint.childAnchor || null,limits:part.joint.limits || null
        }}))};
      this.dialog.querySelector('#interaction-review-json').value=JSON.stringify(review,null,2);
      this.dialog.querySelector('#interaction-review-confirmed').checked=false;
      const targets=proposal.bindingTargets;
      const bindingHint=targets?.reason==='NO_SEPARATE_GEOMETRY'?'未找到独立部件。可按整件审核；要单独开门或抽屉，请先在建模工具中拆出并命名部件。':
        targets?.reason==='NO_UNIQUE_PART_NAMES'?'未找到可按唯一名称绑定的部件。请在源模型中分别命名，再导入。':
        targets?.nodes.length?'可在审核 JSON 中指定节点（不代表能活动）：'+targets.nodes.join('、'):'';
      report.textContent=`候选 ${proposal.parts.length} 个部件；操作：${proposal.operations.map(operation=>operation.action).join('、')}。均未验证、不可执行。\n`+
        proposal.parts.map(part=>`${part.node} · ${part.joint.type} · 置信度 ${part.confidence ?? '未知'} · 缺失 ${part.missing.join('、')}`).join('\n')+
        `\n${bindingHint}\n碰撞代理（请检查）：${JSON.stringify(proposal.physics.colliders)}\n证据：${JSON.stringify(proposal.evidence)}`;
      panel.hidden=false;
    } catch(error) {if(version===this.interactionVersion)report.textContent=`分析失败：${error.message}`;}
    finally {button.disabled=false;}
  }

  async registerInteraction() {
    const report=this.dialog.querySelector('#interaction-proposal'),button=this.dialog.querySelector('#register-interaction-button');
    const version=this.interactionVersion;
    button.disabled=true;
    try {
      if(!this.interactionSource)throw new Error('请重新分析 GLB 候选。');
      if(!this.dialog.querySelector('#interaction-review-confirmed').checked)throw new Error('请先检查并确认物理参数。');
      const review=JSON.parse(this.dialog.querySelector('#interaction-review-json').value);
      report.textContent='正在编译审核参数并进行隔离物理验证…';
      const imported=await this.world.assetModule.importGLB({...this.interactionSource,review,level:'physical'});
      if(version!==this.interactionVersion)return;
      const verification=imported.manifest.verification.articulation;
      report.textContent=`已注册 ${imported.manifest.label}；物理验证通过，关节 ${verification.tested} 个；整体准入 ${imported.admission.status}。`;
      this.renderAssetResults(this.world.assetModule.catalog.list().slice(-8));
      this.log(`审核资产已注册：${imported.manifest.id}`,'result');
    } catch(error) {if(version===this.interactionVersion)report.textContent=`注册失败：${error.code || error.message}；未启用此候选。`;}
    finally {button.disabled=false;}
  }

  searchAssets() {
    this.renderAssetResults(this.world.assetModule.catalog.search(this.assetQuery.value, { limit: 8 }));
  }

  renderAssetResults(assets) {
    if (this.disposed) return;
    this.assetResults.replaceChildren();
    for (const asset of assets) {
      const row = document.createElement('div');
      row.className = 'asset-result';
      const meta = document.createElement('div');
      const title = document.createElement('strong');
      const detail = document.createElement('small');
      title.textContent = assetDisplayLabel(asset);
      detail.textContent = `${asset.id} · ${asset.source}`;
      meta.append(title, detail);
      const spawn = document.createElement('button');
      spawn.type = 'button';
      spawn.textContent = '加入世界';
      spawn.addEventListener('click', async () => {
        try {
          const id = await this.tools.call('spawnAsset', { assetId: asset.id, position: [1.5, 0, 1.2] });
          if (!this.disposed) this.log(`已加入世界：${id}`, 'result');
        } catch (error) {
          if (!this.disposed) this.log(`错误：${error.message}`, 'error');
        }
      }, { signal: this.listeners.signal });
      row.append(meta, spawn);
      this.assetResults.append(row);
    }
    if (!assets.length) {
      const empty = document.createElement('span');
      empty.className = 'muted-copy';
      empty.textContent = '没有找到可复用资产。';
      this.assetResults.append(empty);
    }
  }
}

function assetDisplayLabel(asset) {
  const byId = { agent: '智能体', chair: '椅子', cup: '杯子', table: '桌子', cabinet: '柜子' };
  return byId[asset?.id] || asset?.label || asset?.id || '未命名资产';
}

function renderTechnicalReport(container, heading, detail) {
  const strong = document.createElement('strong');
  strong.textContent = String(heading ?? '');
  container.replaceChildren(strong, document.createTextNode(` · ${String(detail ?? '')}`));
}

function rendererGeneratedVisualSummary(visual = {}) {
  const status = visual.status || 'none';
  if (status === 'none') return 'Generated visual none';
  const format = String(visual.format || 'unknown').toUpperCase();
  const count = Number.isFinite(visual.splatCount) ? visual.splatCount.toLocaleString() : '?';
  return status === 'ready'
    ? `Generated visual ${format} ready · ${count} splats`
    : `Generated visual ${format} ${status}`;
}

function rendererFeatureSummary(features = []) {
  const set = new Set(features || []);
  const important = ['timestamp-query', 'shader-f16', 'subgroups', 'texture-compression-bc'].filter((name) => set.has(name));
  return important.length ? `features ${important.join(', ')}` : 'features —';
}

function rendererLimitSummary(limits = {}) {
  if (!limits || !Object.keys(limits).length) return 'limits —';
  const storage = formatBytes(limits.maxStorageBufferBindingSize);
  const invocations = Number.isFinite(limits.maxComputeInvocationsPerWorkgroup) ? limits.maxComputeInvocationsPerWorkgroup : '—';
  const group = [limits.maxComputeWorkgroupSizeX, limits.maxComputeWorkgroupSizeY, limits.maxComputeWorkgroupSizeZ]
    .map((value) => Number.isFinite(value) ? value : '—')
    .join('×');
  const bindGroups = Number.isFinite(limits.maxBindGroups) ? limits.maxBindGroups : '—';
  return `storage ${storage} · compute ${group} / ${invocations} invocations · bind groups ${bindGroups}`;
}

function formatBytes(value) {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GiB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(0)} MiB`;
  if (value >= 1024) return `${(value / 1024).toFixed(0)} KiB`;
  return `${value} B`;
}
