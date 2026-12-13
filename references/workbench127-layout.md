# 1.27.0 版面（自由拼图）验证记录

构建：`assets/workbench.html` 1,587,808 字节，`asset_digest 0fe6c1c7d5b1f6d359f7507effcc47ddca0a5e92b71cbd5efb0f43dc76bbd9ee`。

## 功能

- 下方抽屉新增第 5 个标签“版面”。左侧为页面画布，右侧为版面选项；右上群体栏保持原样作为拖入来源。
- 从群体栏把群体拖进画布生成一张图；从右侧统计行（Median/Mean/CV/分位数等）拖入生成统计量。未导入样品时不接受群体拖放并给出提示。
- 图支持移动、八向缩放、层级（置顶/上移/下移/置底）、锁定、隐藏、删除；多选后对齐（左/右/居中/上/下/垂直居中）、等距分布、统一尺寸；方向键微调（Shift 每次 10 px）。
- 图样式：图标题、是否显示门、轴标题字号与颜色、刻度字号与颜色、轴标题水平/垂直偏移（`xLabelOffset`/`yLabelOffset`，可为负）。
- 统计量：门、指标（% 父群体、% 全部、% 对照、事件数、Median、Mean、Geo.mean、CV、Robust CV、SD、P01–P99）、通道、小数位、字号、颜色；可独立放置，也可贴附到某张图并随图移动（拖动即脱离贴附）。
- 文字元素与“面板字母 A/B/C”：按阅读顺序（先上后下、先左后右，40 px 行容差）生成。
- 父子连线：父图与子图同时在画布上时，从父图中该门的区域连到子图标题，按门颜色绘制，可选曲线/折线、线宽、箭头、总开关。
- 页面：A4/A3/Letter/方形/自定义，界面以 mm 显示、内部以 CSS px（96 dpi）保存；边距、网格吸附、智能参考线（对齐其他元素边与中心）、白/透明背景。
- 多版面：每个分组可有多份命名版面；模板按门名称匹配，可另存并套用到其他分组，未匹配的门显示占位与提示。
- 应用到分组：一张画布、每个样品一块，按页面比例自动网格排开；块内布局锁定，块整体可移动、缩放、调层级；重新应用保留块位置，只为新样品追加块。
- 保存与恢复：版面随 `state.layouts` 存入草稿和另存的 HTML；删除分组（含删空）时清理该组版面。所有编辑走现有撤销/重做，一次拖动或缩放只记一步。
- 导出：SVG（页面尺寸的 `<svg>`，坐标轴/刻度/文字/门/统计/字母/连线为矢量，密度图与点图为内嵌 PNG 图层）与 PNG（1×/2×/3×，按页面尺寸重绘，不是截屏）。不做 PDF。

## 数据结构

```
state.layouts = {version:1, items:[{id,name,groupId,page,options,items:[...],applied}]}
state.layoutTemplates = {version:1, items:[template]}
```

- 元素通用字段：`kind`（figure/stat/text/letter）、`x/y/w/h`、`z`、`locked`、`hidden`。
- figure 的 `plot` 与 plotBoard v2 面板同构（kind/gate/x/y/type/space/ranges/palette…），另有 `sample`（`current` 或固定 entry id）、`title`、`showGate`、`style`。
- `applied.blocks` 以页面面积的 0–1 比例记录每个样品块的位置与大小，因此改页面尺寸后仍保持相对排布。
- 校验：`FacsLayoutModel.normalizeLayouts` 在启动时逐项校验，未知版本整体丢弃，非法版面单独丢弃保留其余；固定样品或块引用的条目被删除时回退为“当前样品”或移除。

## 代码

- `assets/report/layout-model.js`：纯函数（无 DOM）。校验/规范化、增删元素、层级、对齐/分布/统一尺寸、吸附与参考线、阅读顺序与面板字母、样品块网格、连线路径、模板保存与实例化、版面清理。
- `assets/report/layout-editor.js`：`FacsLayoutEditor.create({...})`，参数与 `FacsMergeAnalysis.create` 一致。负责画布视口（`stage` 尺寸=页面×缩放，`content` 只做 `scale()` 变换）、选中框与手柄、键盘、参考线、右侧选项面板、拖放、SVG/PNG 导出。
- `assets/report/plot.js`：`axes()` 新增 `tickFontSize`、`tickColor`、`axisLabelColor`、`xLabelOffset`、`yLabelOffset`；canvas 与 SVG 两种 painter 共用，未传时不改变原有输出。
- `assets/report/app.js`：新增 `layoutRenderFigure`/`layoutFigureSvg`/`layoutStatValue`（复用 worker 的 `view` 与 `summary`）；`renderDrawer` 增加 `layout` 分支；群体行与统计行设置 `application/x-facs-population`、`application/x-facs-stat` 拖拽数据；`repairState` 校验版面与模板；删除样品/分组时清理版面。
- `assets/report/template.html`、`report.css`、`scripts/html_report.py`：第 5 个标签、画布与选项面板样式、两个新资源。

## 验证

- `node tests/check_layout_model.cjs`：9/9。覆盖校验与版本丢弃、层级、吸附与参考线、对齐/分布/统一尺寸、阅读顺序与字母、样品块网格、连线路径、模板按门名匹配、块与条目清理。
- `node tests/check_html_shell.cjs assets/report --import-fcs=<synthetic.fcs>`：13/13。新增“版面随保存/重开保留（含贴附统计与图样式）”和“删空分组时清理版面”两项。
- 全量 `pytest tests`：342 passed、1 skipped、1 failed（既有 `right-list.multi-click-statistics-only`）。
- 真实 Chrome（无头 + CDP）：
  - 拖入群体建图、拖入统计行建统计、加文字、加面板字母均成功；统计文本形如“全部事件 Median 956.1”。
  - 画一个矩形门后，把 root 与子门分别拖到画布，连线按门颜色出现；截图中连线从父图门区域弯到子图标题。
  - 应用到分组（12 个 HEK 样品）生成 12 个样品块，按页面比例 3 列排开。
  - 导出 SVG 为 41–70 KB，含 `<text>` 与内嵌图层，门为独立 PNG 叠加层；导出 PNG 约 150 KB。
- 未验证：真实鼠标拖动/缩放手柄的连续手感（用 CDP 合成事件验证了拖放、门创建、按钮与导出，未逐像素验证 resize 手柄拖动）；SVG 在 Illustrator 中的再编辑效果。

## 已知取舍

- SVG 中密度图与点图沿用既有做法以内嵌 PNG 呈现；门轮廓另用一张 2× 透明 PNG 叠加，以便与画布完全一致。坐标轴、刻度、文字、统计标注、面板字母与连线均为矢量。
- 面板字母不随图自动重排；调整图的位置后需再点一次“面板字母 A/B/C”。
- 一个统计量只能贴附一张图；贴附后仍可单独拖动，拖动即解除贴附。
