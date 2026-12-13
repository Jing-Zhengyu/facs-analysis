# 1.31.32 补偿预览范围与矩阵角落名称验证记录

## 需求

1. 矩阵左上角原来写「行：串色来源 / 列：扣除串色的目标」，改成「行名 / 列名」并显示当前所选行的通道名与列的通道名。
2. 「全部通道对」由按钮改为复选框。
3. 新增「全部样品」复选框。
4. 两个复选框默认都不勾选；只显示一个样品时，提供下拉框选择样品。

## 实现

- `matrix-editor.js`：角落单元格改为 `行名：<span data-corner="row">` / `列名：<span data-corner="col">`，下方保留行/列含义与“多通道联立求解”的说明。`select()` 在每次聚焦/点击单元格时把 `sourcePnN` / `targetPnN` 写入这两个 span，因此切换格子即更新。
- `compensation.js`：
  - 「全部通道对」改为复选框（`#comp-all-pairs`），勾选 = `viewMode:'all'`，取消 = `'focus'`；`controls()` 用 `checked` 反映状态。
  - 新增「全部样品」复选框（`#comp-all-samples`），勾上后预览网格显示整组逻辑条目，取消时只显示一个。
  - 新增「预览样品」下拉（`#comp-preview-sample`），选项为当前组逻辑条目名；未勾「全部样品」且条目 ≥2 时才显示。默认选中当前活动样品。
  - `update()` 按 `previewAllSamples` / `previewSampleId` 过滤传给预览网格的 entries；两个复选框默认为 `false`，会话内保持，不写入方案。
- 提示文字同步：默认只预览当前样品与当前行/列，需要时再勾选。
- 样式：`.comp-preview-toggle`、`.comp-preview-sample`；角落里的名称 span 用 `display:inline`，避免被原有的 `span{display:block}` 拆行。

## 验证

Chromium 实测（12 样本 HEK，8 个检测器）：

- 打开补偿：两个复选框均未勾选；角落显示 `行名：GFP-A`、`列名：PE-Texas Red-A`；网格只有 1 行（当前样品）；下拉可见，默认当前样品。
- 勾「全部样品」：行数变为整组条目，下拉隐藏。
- 勾「全部通道对」：列数变为 28（8 个检测器的两两组合），首列仍是聚焦的 GFP×PE-Texas。
- 取消「全部样品」后在下拉里选 `003_HEK293T_2-1.fcs`：网格行切换为该样品。
- 完整回归 `pytest tests -q`：361 passed、1 skipped（127.47 s，exit 0）。

## 版本

1.31.32；内置空白工作台同步重建。
