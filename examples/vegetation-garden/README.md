# 风渡花园 · 可选植被世界插件

在 AgentScape 开发服务打开 [/examples/vegetation-garden/](/examples/vegetation-garden/)，或从示例目录进入 Studio。
独立预览可对比干燥、雨后和强风，关闭植被释放 GPU 实例，或暂存当前世界后重开。Studio 的「世界动态交互」中也能操作「花园植被显示 / set_display」。

植被是 Code Project 的可选表现层，不添加新依赖、引擎或碰撞体。宿主提供同一份 Three.js、世界 timeline 和 fixed tick；不用植被的世界不会导入此模块。花园的停用状态、种子与天气通过现有 Code Project 存档恢复。固定种子配合地块 ID 和数量可复现布局；每三步最多一次重复更新，远地块降低叶片细节和可见密度，不建立单株物体。打开时默认使用 AgentScape 的自动渲染后端，预览可以在 URL 加 `?renderer=webgpu`、`?renderer=webgl2` 或 `?renderer=webgl-legacy` 对照。

复用时，给 `createVegetation(THREE, scene, {seed, patches, groundHeight, readPlanter})` 传站点数据；使用现有世界固定步更新 `update({tick, dt, weather, camera})`，在关闭或场景释放时调用 `dispose()`。地块形式为 `{id,style,center:[x,z],width,depth,count,maturity}`，样式为 `meadow`、`reed`、`iris`，不是上游物种库。若宿主已有 `mountScenePlanters`，可由只读的 `readPlanter(id)` 返回该种植床 `read().beds` 的记录；有效测量优先使用真实的 `growth` 和 `waterL/capacityL`。没有种植床时，湿润度只是由湿度/降水推导出的颜色，成熟度按模拟时间变化，不是农业、土壤含水或水量模拟。

移植范围是 [WeedsJS 固定提交的叶片带拓扑](https://github.com/maxliebscher/WeedsJS/blob/67726edff2b001a8e9339b94774af5aaf0f39a2b/src/blades.js)，MIT 声明随植被源码与 Code Project 导出一同保留。没有导入整个 WeedsJS 包、物种库、着色器、网络资源或独立 Three.js。
