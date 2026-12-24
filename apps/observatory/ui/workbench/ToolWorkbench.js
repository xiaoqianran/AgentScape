import { escapeHtml } from '../escapeHtml.js';
const toolArgumentTemplate = (schema = {}) => {
  const properties = schema.properties || {};
  const keys = schema.required?.length ? schema.required : Object.keys(properties).slice(0, 4);
  return Object.fromEntries(keys.map((key) => [key, toolArgumentValue(key, properties[key] || {})]));
};

const toolArgumentValue = (key, schema) => {
  if (schema.default !== undefined) return schema.default;
  if (schema.examples?.length) return schema.examples[0];
  if (schema.enum?.length) return schema.enum[0];
  if (key === "id" || key.endsWith("Id")) return "table";
  if (key === "origin") return [0, 2, 0];
  if (key === "direction") return [0, -1, 0];
  if (key === "position" || key === "point") return [0, 0, 0];
  if (schema.type === "array") return [];
  if (schema.type === "number" || schema.type === "integer") return 0;
  if (schema.type === "boolean") return false;
  if (schema.type === "object") return {};
  return "";
};


export class ToolWorkbenchController {
  constructor(shell) {
    this.root = shell.root;
    this.refs = shell.refs;
    this.setRightTab = (tab) => shell.setRightTab(tab);
    this.toolDefinitions = [];
    this.toolHistory = [];
    this.activeToolName = null;
    this.onToolInvoke = null;
    this.context = null;
    this.invocation = null;
  }
  invalidateToolContext() {
    this.onToolInvoke = null;
    this.context = null;
    this.invocation = null;
    this.refs["tool-outcome"].textContent = "等待调用";
    delete this.refs["tool-outcome"].dataset.tone;
    this.refs["tool-result"].textContent = "选择工具并发起调用，结果会显示在这里。";
    this.refs["tool-error"].hidden = true;
    this.updateInvokeButton();
  }

  configureToolWorkbench(definitions = [], onInvoke = null, preferredToolName = null, context = null) {
    this.invalidateToolContext();
    this.toolDefinitions = [...definitions].sort((a, b) => a.name.localeCompare(b.name));
    this.onToolInvoke = onInvoke;
    this.context = context;
    const visible = this.toolDefinitions.length > 0;
    this.refs["tools-tab"].hidden = !visible;
    this.root.classList.toggle("obs-has-tool-workbench", visible);
    if (!visible) {
      this.activeToolName = null;
      this.updateInvokeButton();
      if (this.root.querySelector('[data-right-tab="tools"]')?.classList.contains("is-active")) this.setRightTab("run");
      return;
    }
    const preferred = this.toolDefinitions.some((item) => item.name === preferredToolName) ? preferredToolName : null;
    const selected = preferred || (this.toolDefinitions.some((item) => item.name === this.activeToolName)
      ? this.activeToolName
      : this.toolDefinitions[0].name);
    this.selectTool(selected);
  }

  renderToolList() {
    const query = this.refs["tool-search"].value.trim().toLowerCase();
    const filtered = this.toolDefinitions.filter((definition) => `${definition.name} ${definition.description || ""}`.toLowerCase().includes(query));
    this.refs["tool-list"].replaceChildren(...filtered.map((definition) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = `obs-tool-item${definition.name === this.activeToolName ? " is-active" : ""}`;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", String(definition.name === this.activeToolName));
      const required = definition.parameters?.required?.length || 0;
      button.innerHTML = `<span>${escapeHtml(definition.name)}</span><small>${required ? `${required} 必填` : "无必填"}</small>`;
      button.addEventListener("click", () => this.selectTool(definition.name));
      return button;
    }));
    if (!filtered.length) this.refs["tool-list"].innerHTML = `<div class="obs-empty">没有匹配的工具</div>`;
  }

  selectTool(name) {
    const definition = this.toolDefinitions.find((item) => item.name === name);
    if (!definition) return;
    this.activeToolName = name;
    this.refs["tool-name"].textContent = definition.name;
    this.refs["tool-description"].textContent = definition.description || "该工具没有提供说明。";
    const required = definition.parameters?.required || [];
    this.refs["tool-required"].textContent = required.length ? `必填：${required.join(" · ")}` : "无必填参数";
    this.refs["tool-args"].value = JSON.stringify(toolArgumentTemplate(definition.parameters), null, 2);
    this.refs["tool-error"].hidden = true;
    this.updateInvokeButton();
    this.renderToolList();
  }

  updateInvokeButton() {
    const button = this.refs["tool-invoke"];
    const running = Boolean(this.invocation);
    button.disabled = running || !this.activeToolName || !this.onToolInvoke;
    button.classList.toggle("is-running", running);
    button.querySelector("span").textContent = running ? "正在调用…" : "调用工具";
  }

  async invokeSelectedTool() {
    if (!this.activeToolName || !this.onToolInvoke || this.invocation) return;
    let args;
    try {
      args = JSON.parse(this.refs["tool-args"].value || "{}");
      if (!args || Array.isArray(args) || typeof args !== "object") throw new Error("参数必须是 JSON 对象");
    } catch (error) {
      this.refs["tool-error"].textContent = `参数格式错误：${error.message}`;
      this.refs["tool-error"].hidden = false;
      return;
    }
    const name = this.activeToolName;
    const invoke = this.onToolInvoke;
    const invocation = { name, args, context: this.context };
    this.invocation = invocation;
    this.refs["tool-error"].hidden = true;
    this.updateInvokeButton();

    const startedAt = performance.now();
    let entry;
    try {
      const payload = await invoke(name, args);
      const elapsedMs = Number.isFinite(payload?.elapsedMs) ? payload.elapsedMs : performance.now() - startedAt;
      const policy = payload?.policy?.outcome;
      const outcome = policy?.state || "accepted";
      const tone = ["failed", "error", "blocked"].includes(outcome) ? "fail" : policy?.verified === true ? "pass" : "warn";
      entry = { ...invocation, result: payload?.result, outcome, elapsedMs, tone };
    } catch (error) {
      entry = { ...invocation, error: error?.message || String(error), code: error?.code || null, outcome: error?.code || "error", elapsedMs: performance.now() - startedAt, tone: "fail" };
    }
    entry.time = new Date();
    this.toolHistory = [entry, ...this.toolHistory].slice(0, 12);
    this.renderToolHistory();
    if (this.invocation !== invocation) return;
    this.refs["tool-outcome"].textContent = `${entry.name} · ${entry.outcome} · ${entry.elapsedMs.toFixed(1)} ms`;
    this.refs["tool-outcome"].dataset.tone = entry.tone;
    const result = entry.error !== undefined ? { error: entry.error, code: entry.code } : entry.result ?? null;
    try {
      this.refs["tool-result"].textContent = JSON.stringify(result, null, 2);
    } finally {
      this.invocation = null;
      this.updateInvokeButton();
    }
  }

  renderToolHistory() {
    if (!this.toolHistory.length) {
      this.refs["tool-history"].innerHTML = `<div class="obs-empty">暂无手动调用</div>`;
      return;
    }
    this.refs["tool-history"].innerHTML = this.toolHistory.map((entry) => `<article class="obs-tool-history-item is-${entry.tone}">
      <i></i><div><strong>${escapeHtml(entry.name)}</strong><small>${escapeHtml(entry.outcome)} · ${entry.elapsedMs.toFixed(1)} ms · ${entry.time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</small>
      ${entry.context ? `<small>${escapeHtml(entry.context.labId)} / ${escapeHtml(entry.context.scenarioId)}</small>` : ""}</div>
    </article>`).join("");
  }
}
