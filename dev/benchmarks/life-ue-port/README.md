# Life UE 5.9 静态场景对照基准

不下载引擎、不安装组件、不启动云资源。只在隔离工作树生成 `.tmp/life-ue-project` 和 `.tmp/life-ue-results`。不会编辑用户现有 Unreal 工程。模板包括原生 GameMode/Camera 和 ULocalPlayer，不移植 AgentScape 的 JS 运行时。

## 可复现步骤 (PowerShell)

```powershell
$manifest = "<共享目录>/scene.json"
& ./dev/benchmarks/life-ue-port/prepare.ps1 -Manifest $manifest
node ./dev/benchmarks/life-ue-port/verify_import.mjs $manifest .tmp/life-ue-results/import-receipt.json
& ./dev/benchmarks/life-ue-port/compile.ps1
# 以下仅在其他引擎空闲且获准实际 GPU 测试时执行（自动先截图）。
& ./dev/benchmarks/life-ue-port/benchmark.ps1 -Manifest $manifest -RunName trial-a
# 可选：只截图，不计时：加 -CaptureOnly
```

默认引擎路径 PC2 UE_5.9，其他路径用 `-EngineRoot` 覆盖；UE_5.3 残留目录无 executable，未参与测试。5.9 实际安装 5.9.0 CL61469031，已有 Interchange、PythonScriptPlugin 与 EditorScriptingUtilities。Build 工具是本机 MSVC/Windows SDK，不用额外下载。

## 传输和对照契约
- 原 GLB hash 必须符合 manifest；不修改原文件。派生文件只为原材料指定 `KHR_materials_unlit` 和确定性名字，保留原节点矩阵、primitive、accessor 和二进制 chunk；Unreal Interchange 原生 `import_scene` 保留节点变换并将实际场景写入 `/Game/LifePort`。不使用替代模型、碰撞包围盒或手工重绘。
- 依据 UE 自带 GLTFCore 坐标转换，RH Y-up metres -> UE LH Z-up cm 为 `(x,z,y)*100`。相机 look-at 按关键帧线性插值，固定 1280×720，横向 FOV = 2 atan(tan(60°/2)×16/9) = 91.4928445°；5cm 引擎近裁剪，10000cm 视锥远裁剪。背景通过原生 `FSceneViewInitOptions.BackgroundColor`，没有额外假天空网格。禁用后处理、AA、阴影、自动曝光、Lumen、Nanite 和 VSync，不限制 FPS。
- Native C++ 记录 warmup5s 后 measure10s 的连续 game tick **wall interval**，不是 GPU kernel timestamp，不冒充纯 GPU 时延。输出 `ue-frames.csv` / `ue-result.json`，实际 viewport 必须和 manifest 一致；先完成 shader/asset 编译；截图在 warmup 之前单独完成，绝不纳入测量。GPU 实测前必须对照截图确认正确场景和画质；报告注明 standalone Editor Development `-game` 模式，不是 Shipping 打包版。
- 仅静态街区和实际静态家具；没有角色、骨骼、物理、AI、碰撞等价性测试。不能据此比较完整引擎性能。

## 已核验的 CPU 预检 (2026-12-25 PC2)
- 源 `9961e0bcda13efc66bc897a324087f3088a2ad869f00fce4f19a5725bf952065`，unlit 派生 `8017069f733fb77aa4ee7a57fbfbca70428a756c4b0205706365f342e81f3d64`；二进制 chunk `1af2dfd9e3b6d05304f52473d1a384de5fb45761f5d021ff4538ed5dbf84bb7a`。
- UnrealEditor-Cmd `-NullRHI -run=pythonscript` 原生导入成功，49 个独立 StaticMeshComponent / 720 triangles / 77 uasset；原GLB与49个原生组件的位置逐项比较，最大偏差 5.69e-14 cm。原生地图及材质保存成功。这一预检本身没有实体GPU或帧率。随后独立实际 GPU 轮次见下。

官方参考：[Interchange import](https://dev.epicgames.com/documentation/en-us/unreal-engine/importing-assets-using-interchange-in-unreal-engine)、[ImportSceneAsync](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/InterchangeEngine/UInterchangeManager/ImportSceneAsync)、[CSV Profiler](https://dev.epicgames.com/documentation/en-us/unreal-engine/csv-profiler)。实际接口以本机 5.9 的公开头文件和引擎运行结果为准。

## 实际 GPU 轮次 (PC2, 2026-12-25)

- UE 原生 C++ 模块两次本机 UBT 编译成功；首次 182.85s、增量 64.73s，其中 local executor 分别 57.79s / 5.35s。
- 真实 RTX 4060 D3D12 adapter 0，1280×720；日志 VSync=0、MaxFPS=0，先截图后 warmup5s / measure10s。5320帧 / 9.999207s，532.042 FPS，P50 1.818ms/P95 2.531ms/P99 3.075ms，whole run启动+退出107.75s。
- 测量窗 GPU 38样本，卡利用率均值43.92%/峰47%；全卡显存峰1444MiB（开始1058/退出1057）；CPU 19样本，UE进程5.36逻辑核/12核44.69%，RSS峰2405.41MiB。无专属GPU时钟测量。
- 对照 Three t=0 截图，4px步长共57,600采样，前景6906/6906一致、IoU 1.000；重叠RGB通道平均绝对差1.178/255，角落(231,238,229)接近目标(232,238,230)，不是空白或减少场景。27/27实际导入材质资产包含原生MI_Unlit_Opaque及MSM_Unlit引用。
- 本次 UE 与 nvidia-smi 采集进程均退出、显存回到启动前，未人工中断其他进程。
- 原始结果保存于 .tmp/life-ue-results/ue-rtx4060-a/；可复算：

```powershell
& ./dev/benchmarks/life-ue-port/summarize.ps1 -RunDir .tmp/life-ue-results/ue-rtx4060-a -ReferencePng "<共享目录>/three-result.png"
```

见 reference-pc2-ue-20261225.json 精确数值和原始证据哈希。单轮对照，不能代表多次重复统计或完整 AgentScape Life 迁移。
