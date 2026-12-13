# 1.31.27 群体列表拖拽修复验证记录

## 问题

从右侧“群体”列表把门/视图拖到图区：图区既不高亮（粉色虚线框消失），松手也放不进去。

## 原因

1.31.14 把群体行从原生 HTML5 拖拽改成指针手势（因为单击行要选中群体），但手势的落点只写了组图画布 `.layout-canvas`：松手时只向组图画布派发 `dragover`/`drop`。图位（单图主图与多图子图）既没有合成事件，也没有任何高亮——而高亮本来就是由原生 `dragstart` 时给 `#comparison-board` 加 `plot-drop-active` 触发的，指针手势从不触发它。

## 改动

`app.js` 的 `setupPopulationRowDrag()`：

- 拖动过程中按指针位置标记落点：
  - 指针在 `.board-panel-body` 上时给 `#comparison-board` 加 `plot-drop-active`（CSS 会让每个图区显示淡粉色虚线框），指针所在图区再加深为 `plot-drop-hover`；
  - 指针在 `.layout-editor` 上时给编辑器与 `.layout-canvas` 加 `is-drop-active`（原来组图画布也不高亮）。
- 松手时按落点分派：
  - 图位 → 合成 `application/x-facs-plot+json` 的 `dragover` + `drop`，走面板既有的 `dropPanel` 路径（与从圈门树拖卡片完全一致）；
  - 组图画布 → 保持原来的 `application/x-facs-population` 事件。
- 移出图区、松手、`pointercancel` 都会清掉三类高亮类。

## 验证

Chromium 实测（2 样本、root → cells → singlets / gfp_pos）：

- 单图布局：拖动 `cells` 行经过图区时 `plot-drop-active` 出现、1 个 `.plot-drop-hover`；松手后高亮清除，面包屑变为 `全部事件 / cells`。
- 四图布局：4 个 `.board-panel-body` 全部进入虚线高亮，指针所在格加深；松手后仍为 4 个面板，目标面板切到 `cells / singlets`。
- 行仍保持 `draggable="false"`（单击选中不受影响），拖动阈值 8px、松手后 350ms 内抑制点击的既有行为未变。

## 版本

1.31.27；内置空白工作台同步重建。
