# 1.31.39 画布网格线开关验证记录

## 需求

画布设置里的开关区增加一个“网格线”选项，默认关闭。

## 实现

- `layout-model.js`：`page.gridLines` 布尔值，创建与读入时都按 `=== true` 处理，默认 `false`；随组图保存。
- `layout-editor.js`：
  - 画布开关区新增“网格线”复选框（`.layout-page-grid-lines`），默认不勾选，悬停说明“只影响编辑视图，不导出”。
  - `applyZoom()` 按 `page.gridLines` 给 `.layout-stage` 加/去 `is-grid-lines`；点状网格与网格线共用同一套间距（`网格 px × zoom`，小于 14px 时按整数倍放大）和 `background-position`，所以缩放、平移、吸附网格完全对齐。
- `report.css`：`.layout-stage.is-grid-lines` 用两组 `linear-gradient` 画横竖 1px 线，颜色为 `line-strong` 42% 透明；不勾选时保持原来的点状网格。

## 验证

- Node 契约：画布开关数为 5；“网格线”默认未勾选；勾选后 `layouts[0].page.gridLines === true`，`.layout-stage` 带 `is-grid-lines`。
- Chromium 实测（HEK 1.31.39，网格 px = 10、缩放 2×）：
  - 画布开关区显示 5 个选项，“网格线”默认未勾选，背景仍是点状网格。
  - 勾选后 `.layout-stage` 变为 `is-grid-lines`，背景改为两组 1px 线性渐变，`background-size: 20px 20px`（10 × 2），`background-position` 与相机偏移一致；画面显示横竖网格线，随缩放/平移保持与吸附网格对齐。
  - 取消勾选恢复点状网格。

## 版本

1.31.39。
