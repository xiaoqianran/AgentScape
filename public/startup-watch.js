// Independent of the module graph so a failed import can still be reported.
(() => {
  const panel = document.getElementById('startup-progress');
  if (!panel) return;
  const message = panel.querySelector('span');
  function stop() {
    clearTimeout(timer);
    window.removeEventListener('error', failed, true);
    window.removeEventListener('agentscape-ready', stop);
  }
  function failed(event) {
    if (event.target !== window && event.target?.tagName !== 'SCRIPT') return;
    stop();
    panel.setAttribute('role', 'alert');
    const path = event.target?.src ? new URL(event.target.src).pathname : '';
    message.textContent = '启动失败，请检查浏览器控制台。' + path;
  }
  const timer = setTimeout(() => {
    const stage = window.__agentScapeStartup?.at(-1)?.stage;
    message.textContent = '启动时间较长，可继续等待或重新加载。' +
      (stage ? '最近完成阶段：' + stage : '正在等待页面模块。');
  }, 15000);
  window.addEventListener('error', failed, true);
  window.addEventListener('agentscape-ready', stop, { once:true });
})();
