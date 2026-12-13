# 1.31.36 组图工具栏单行与“清除样品排列”验证记录

## 需求

1. 组图顶部工具栏只要一行，不要出现“状态提示单独占上面一行、按钮在下面一行”。
2. 去掉工具栏的“群体栏”开关。
3. 说明/澄清“清除样品块”的含义。

## 实现

- `layout-editor.js` 工具栏 DOM 顺序改为：按钮组（`.layout-toolbar-body`）在前，状态文字（`.layout-toolbar-status`）与收起按钮（`.layout-toolbar-collapse`）在后，全部在同一行。
- `report.css`：
  - `.layout-toolbar{flex-wrap:nowrap;overflow:clip}`，`.layout-toolbar-body{flex:1 1 auto;flex-wrap:nowrap}`，工具栏内的 `.layout-toolbar-group` 不换行；状态文字 `flex:0 1 auto;min-inline-size:0`，空间不足时省略，视口 ≤1180px 时隐藏状态文字。
  - 删除工具栏里的 “空格拖动画布 · 滚轮缩放” 重复提示（状态文字已包含“空格拖动画布”）。
- 移除 `.layout-rail-toggle` 按钮、绑定与 `aria-pressed` 更新；普通视图不再切换 `.workbench.layout-rail-collapsed`，群体栏始终显示。全屏里栏内的 `‹ / ›` 折叠仍保留。
- “清除样品块”更名为“清除样品排列”，并加悬停说明：删除“应用到分组”生成的样品排列、回到模板视图，模板元素不受影响；“应用到分组”也补了生成网格状样品块的说明。

## 验证

- Chromium 实测（12 样本 HEK，file:// 打开 1.31.36）：
  - 工具栏高度 44px，所有按钮 `top` 相同（1 行）；无 `.layout-rail-toggle`、无重复 hint；状态文字仍在右侧同一行。
  - 视口 1000px 时工具栏 778×44，一行且无裁切；760px 时 558×44，仍是一行。
  - 收起/展开工具栏：38px ↔ 44px，按钮组正常隐藏与恢复。
  - 输出选项卡：`应用到分组`、`清除样品排列`（含说明 title）；点“应用到分组”后按钮变“重新应用（保留位置）”，“全部样品”可用；点“清除样品排列”后恢复“应用到分组”，“全部样品”重新置灰，状态回到“模板编辑”。
  - 右侧选项卡仍为 `组图 / 对齐 / 排列 / 输出`。
- 完整回归 `pytest tests -q`：361 passed、1 skipped（124.1 s，exit 0）。

## 版本

1.31.36；内置空白工作台、HEK demo、脾脏 demo 同步重建（HEK 12×10000 事件，脾脏 2×100000 事件）。
