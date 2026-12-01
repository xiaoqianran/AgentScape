---
name: Celestial Editorial
colors:
  surface: '#101117'
  surface-dim: '#101117'
  surface-bright: '#373a46'
  surface-container-lowest: '#0b0c12'
  surface-container-low: '#151720'
  surface-container: '#1a1d27'
  surface-container-high: '#242734'
  surface-container-highest: '#303440'
  on-surface: '#f0ede7'
  on-surface-variant: '#cbc9d1'
  inverse-surface: '#f0ede7'
  inverse-on-surface: '#29283b'
  outline: '#8e909b'
  outline-variant: '#484b59'
  surface-tint: '#d8d3f5'
  primary: '#d8d3f5'
  on-primary: '#242036'
  primary-container: '#b8b0e2'
  on-primary-container: '#34304d'
  inverse-primary: '#625787'
  secondary: '#d8c7a6'
  on-secondary: '#3a3020'
  secondary-container: '#413a30'
  on-secondary-container: '#e3d3b2'
  tertiary: '#a8d38b'
  on-tertiary: '#153802'
  tertiary-container: '#8cb671'
  on-tertiary-container: '#24470f'
  error: '#ffb4ab'
  on-error: '#690005'
  error-container: '#93000a'
  on-error-container: '#ffdad6'
  primary-fixed: '#efebff'
  primary-fixed-dim: '#d8d3f5'
  on-primary-fixed: '#242036'
  on-primary-fixed-variant: '#453e60'
  secondary-fixed: '#f2e6cf'
  secondary-fixed-dim: '#d8c7a6'
  on-secondary-fixed: '#2b241a'
  on-secondary-fixed-variant: '#6a5d47'
  tertiary-fixed: '#c3efa4'
  tertiary-fixed-dim: '#a8d38b'
  on-tertiary-fixed: '#092100'
  on-tertiary-fixed-variant: '#2c4f16'
  background: '#101117'
  on-background: '#f0ede7'
  surface-variant: '#303440'
typography:
  headline-xl:
    fontFamily: Inter
    fontSize: 40px
    fontWeight: '700'
    lineHeight: 48px
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Inter
    fontSize: 32px
    fontWeight: '600'
    lineHeight: 40px
    letterSpacing: -0.01em
  headline-md:
    fontFamily: Inter
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
  body-lg:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: '400'
    lineHeight: 28px
  body-md:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: '400'
    lineHeight: 24px
  body-sm:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: '400'
    lineHeight: 20px
  label-md:
    fontFamily: JetBrains Mono
    fontSize: 14px
    fontWeight: '500'
    lineHeight: 20px
  label-sm:
    fontFamily: JetBrains Mono
    fontSize: 12px
    fontWeight: '500'
    lineHeight: 16px
rounded:
  sm: 0.25rem
  DEFAULT: 0.5rem
  md: 0.75rem
  lg: 1rem
  xl: 1.5rem
  full: 9999px
spacing:
  base: 8px
  margin-mobile: 16px
  margin-desktop: 32px
  gutter: 24px
  container-max: 1200px
---

## 品牌与风格

本设计系统采用深空墨黑、暖白文字、星尘薰衣草与淡金编辑色，追求电影美术与专业工作台之间的平衡。目标受众包括开发者、创意专业人士与习惯夜间工作的重度用户，他们重视长时间专注与高度视觉精致度。

风格是 **Celestial Editorial（宇宙编辑美学）**：以图像、留白、清晰的层级与细分隔线构成界面。运行中的世界保持真实像素，不叠加装饰滤镜、额外渲染器或全屏模糊。期望带来的情绪反应是平静、精确与数字舒适。

## 颜色

首页、Studio 与 Observatory 共享设计令牌；概念艺术色彩可以独立于功能 UI。

- **主色（Primary，星尘薰衣草）：** 用于主要操作与激活态。
- **辅助色（Secondary，暖金）：** 用于辅助 UI 元素与装饰性高亮。
- **表面（Surface，Crust）：** 用于凹陷容器与背景层。
- **文字与次文字：** 通过从高可读性的 Text 到柔和 Subtext 的过渡建立层级。

## 字体排印

字体排印在系统化的 **Inter**（用于所有功能性 UI 与正文）与 **JetBrains Mono**（用于技术标识符、数据点、代码片段）之间拆分。

英文编辑标题可以采用 Georgia 衬线体；中文与功能 UI 保持系统无衬线。标题使用紧凑的字距，保持现代、"锁定"的外观。正文在暗色背景上保持宽松的行高以确保可读性。移动端 `headline-xl` 应缩放至 32px，`headline-lg` 至 28px。

## 布局与间距

布局遵循 **流体网格（fluid grid）** 模型，以 8px 为基础节奏，确保跨组件对齐一致。

- **桌面：** 12 列网格，32px margin，24px gutter。
- **平板：** 8 列网格，24px margin，16px gutter。
- **移动：** 4 列网格，16px margin，16px gutter。

大容器使用主背景色，内部模块使用 Surface（Crust）色，形成清晰的"雕刻"视觉层级。

## 层级与纵深

纵深通过 **色调图层（Tonal Layers）** 营造，而非沉重阴影。

- **一级（Base）：** #303440（Base）。
- **二级（凹陷）：** #151720（Crust）。
- **三级（抬升）：** 轻量浮动阴影，保留给操作菜单与模态框；不在实时视口上使用背景模糊。
- **边框：** 用 1px 实线边框代替阴影，使用 Subtext 色 10% 不透明度柔和界定边缘。

## 形状

设计系统采用 **圆角（Rounded）** 形状语言，强化"温和"的品牌个性。

- **标准按钮与输入框：** 8px 圆角。
- **小组件（Chip/Badge）：** 完全胶囊形。
- **大容器（卡片/模态框）：** 10–16px 圆角，形成柔和友好的结构。

## 组件

### 按钮

- **主按钮（Primary）：** 填充主色（星尘薰衣草），文字用 Base（#303440）以获得最高对比。
- **次按钮（Secondary）：** 以辅助色（暖金）40% 不透明度描边，文字用辅助色。
- **幽灵按钮（Ghost）：** 无背景，文字用 Subtext。悬停时应用 10% 主色色调背景。

### 输入框

- **字段（Field）：** 背景用 Surface（Crust），16px 圆角，1px 边框使用 Subtext 20% 不透明度。
- **聚焦态：** 2px 边框使用主色（星尘薰衣草），并带微妙外发光（4px 模糊，同色）。

### 卡片

- **样式：** 背景色 #151720（Crust）。
- **交互态：** 悬停时亮度提高 5%，若卡片浮动则加 12px 背景模糊。

### Chip 与 Badge

- **状态：** 使用 Accent（成功）、Warning、Error 色 15% 不透明度作背景，同色满饱和度文字作标签。标签应使用高可读等宽字体。

### 列表

- 用 Crust 色 1px 细分隔线分隔列表项。激活项在左缘使用 4px 竖"胶囊"指示条，用主色。

## 语言与本地化

- Studio 与 Observatory 中所有可见产品 UI 文案默认使用 **简体中文**。
- 当翻译会降低精度时，规范技术标识符可保留原拼写，包括 API/函数名、后端/运行时名、对象 ID、文件格式、协议名与快捷键。
- 当技术术语需要解释时，优先使用中文标签并在括号中给出规范标识符，例如 `获取边界（getBounds）`。

## 图像与运行时边界

- 概念插画明确标注非运行截图，与真实世界封面分离。首张原创矢量概念图位于 `public/media/concepts/cosmic-solitude.svg`。
- 真实世界封面沿用已有 WebP / IndexedDB 链路；保持图像比例与清晰的加载、失败及空态语义。
- 首页首屏优先加载主视觉，图鉴中的其他图片保持延迟加载。不新增 WebGL/WebGPU 渲染器。
- 所有导航、焦点、移动端布局及减少动态效果设置必须可用。

灵感宇宙中「宇宙孤独」的卡片与详情使用原创电影概念图 public/media/concepts/salt-observatory.webp，以暮色盐原和废弃观测站呈现尺度感。首页沿用矢量主视觉。

### Studio 场景编辑效率

- 场景树以 Runtime、环境交互点及 Authoring 三种真实身份分组，保留原始选择键。Authoring 真实父子关系可折叠；搜索临时展开匹配分支并显示祖先节点，不修改原折叠状态。
- 场景搜索固定在滚动区域顶部，支持方向键、Home/End 和 Enter 导航。定位选中对象会清除筛选、展开对应层级并聚焦，不改变实际选择。
- 对象属性优先于独立世界工具；Prefab、传送门和关键帧功能沿用原命令边界。
