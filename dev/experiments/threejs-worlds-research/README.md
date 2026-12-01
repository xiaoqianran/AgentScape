# Three.js 世界研究与浏览器验收

独立研究目录，非 AgentScape 主项目代码。候选仓库、固定提交及许可证信息见 candidates.tsv 与 reports/source-manifest.json。第三方源码、资产、缓存及截图保留在 CNB，不纳入本仓库。

## 复现首批验收

1. 根据 source-manifest.json 获取对应仓库和提交到 sources/；Astra、Sandbox World 和 Sketchbook 需要其预构建文件及相关资产。
2. 执行 sh validation/prepare.sh。
3. 执行 docker pull mcr.microsoft.com/playwright:v1.56.1-noble。
4. 执行 sh validation/run-smoke.sh。默认 bridge 网络、允许外部请求；可指定 WORLD_QA_NETWORK=none 离线运行。
5. 可使用 WORLD_QA_SCENES=sketchbook 仅测试单个场景。

测试 JSON 和日志保留在 reports/runtime-results-online 与 logs 中。首批历史离线 JSON 在 reports/runtime-results。最新报告为 reports/RUNTIME-VALIDATION.md。

安全边界：容器使用非 root 用户、无附加能力、不挂载宿主机目录或 Docker socket，限制 CPU、内存和进程数；浏览器使用 SwiftShader 软件渲染，不代表 GPU 性能。仅初始渲染验收，尚未验证完整交互、碰撞、寻路或其余九个仓库。
