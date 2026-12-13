# 1.31.37 组图折叠按钮、自动应用与样品网格验证记录

## 需求

1. 全屏时在群体栏右上角（截图黑圈处）提供折叠群体栏的按钮；工具栏右上角的收起按钮（红圈）删除。
2. 去掉“应用到分组 / 清除样品排列”两个按钮；“全部样品”始终可用，点击即自动把当前模板样子套用到全部样品并切换。
3. 全部样品视图的“排列”里增加行/列选择：只输入行或列，另一个按样品数实时计算；点“应用”按该行×列重新铺满全部样品块。

## 实现

- `layout-editor.js`
  - 工具栏删除 `.layout-toolbar-collapse` 与 `.layout-toolbar-compact`；`panes().toolbar` 恒为 `false`，`applyPaneState()` 不再切换工具栏折叠状态。CSS 中对应的 `is-collapsed` / 收起按钮规则删除。
  - 全屏群体栏的折叠按钮 `.layout-rail-collapse` 改为每次 `ensureFullscreenHost()` 时确保存在并重新绑定，`exitFullscreen()` 不再清空栏内容；按钮贴群体栏右上角（`inset-block-start/end:6px`）。
  - `z-index` 提到 20：群体栏是 flex item 且自身 `z-index:8`，原来的 5 会被栏头盖住、点不到。
  - “全部样品”按钮不再禁用；点击时 `await applyToGroup(layout)` 后 `setViewMode('samples')`，已有块保留位置，新增样品补块。
  - 输出选项卡只保留图片导出，删除“样品”组与对应绑定。
  - 排列选项卡在全部样品视图下新增“样品网格”：行/列两个数字输入 + 应用 + “N 个样品”。任一输入触发 `input` 时按 `ceil(样品数 / 输入值)` 实时更新另一个。
  - 新增 `gridGeometry()`（保持每块页面宽高比、整体居中）、`gridFor()`（优先读 `applied.grid`，其次按块位置推断，最后按页宽高比给默认值）和 `applyGrid()`（按样品顺序重排全部块，写入 `applied.grid`）。
  - `applyToGroup()` 也写入 `applied.grid`，并复用同一套网格几何。
- `report.css`：新增数字输入宽度（64px）、`.layout-grid-count`；折叠按钮加边框/底色/阴影。

## 验证

- Node 契约：新增 `workbench.sample-grid-derives-the-other-axis`（7 个样品：2 行→4 列、3 列→3 行，应用后 3×3 铺满并写入 `applied.grid`）；“全部样品”用例改为点击即自动应用并切换。布局相关用例全部通过；仅有需要 `--import-fcs` 的导入用例在直接运行 node 时跳过（pytest 包装下通过）。
- Chromium 实测（12 样本 HEK，file:// 打开 1.31.37）：
  - 工具栏无收起按钮；“全部样品”可用；点击后画布出现 12 个样品块并切到全部样品。
  - 排列选项卡显示“样品网格 行 3 列 4 / 应用 / 12 个样品”；把行改成 2，列立即变 6；点应用后画布为 2 行 × 6 列（12 块），输入保持 2/6。
  - 全屏：群体栏右上角出现 26×26 的 `‹`；点击后栏宽 300→28、按钮变 `›`，再点恢复 300/`‹`；退出全屏再进入，按钮仍在。
- 完整回归 `pytest tests -q`：361 passed、1 skipped（见下）。

## 版本

1.31.37；空白工作台、HEK demo（12×10000 事件）、脾脏 demo（2×100000 事件）同步重建。
