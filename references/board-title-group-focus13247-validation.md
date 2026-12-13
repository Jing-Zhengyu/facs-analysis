# 1.31.47 验证记录：图位标题排版与切换分组后的活动子图

日期：2026-11-20

## 变更

1. **图位标题排版（`plotboard.js` + `report.css`）。**
   - 标题固定为「P 编号 + 居中名称」两列网格：`P1` 留在左侧，不再显示编号后的中点“·”。
   - 名称区由样本名与门名组成，中间保留“/”分隔；样本名用低饱和蓝、门名用低饱和紫（`light-dark()` 随主题切换），与正文颜色区分但不抢眼。
   - 标题的 `title`/`aria-label` 仍保留完整纯文本（如 “P1 001_HEK / Gate 1”），方便悬停与读屏。
   - 名称过长时在名称列内省略，不挤压 P 编号与右侧按钮。
2. **切换分组后把第一个子图设为活动子图（`app.js`）。**
   - `refresh()` 记录上一次的活动分组；分组变化时（点击其他分组样本、把样本拖入其他分组、复制到新分组、撤销到其他分组等）把 `plotBoard.activePanelId` 指向第一个面板。
   - 点击其他分组的样本仍按原有约定把面板重置为单图；拖放/复制等保留组图布局的路径现在会把焦点交给 P1。

## 验证

| 检查 | 结果 |
| --- | --- |
| 新增 `board.title-centres-sample-and-gate-with-a-fixed-p-index` | 通过：`P1` 编号、样本/门/分隔 span 文本正确，无“·”，aria-label 为 “P1 …” |
| 新增 `groups.switch-keeps-layout-and-focuses-first-subplot` | 通过：二十图布局在分组切换后保留，活动面板由 P4 变为 P1 |
| 既有 `groups.switching-resets-the-board-and-drawer` | 通过（点击样本切换分组仍重置为单图） |
| 既有 `board.*`、`panel.*` 契约 | 通过 |

全量 pytest（`python -I -B -m pytest tests -q`，任务目录 basetemp）：**369 passed、1 skipped、0 failed，exit 0**（win32 / Python 3.13.2）。

## 未覆盖

- 真实浏览器里标题两列网格的像素居中、超长名称省略与深浅色对比度未做截图检查；harness 只验证 DOM 结构与文本。
- 颜色取值为低饱和蓝/紫，实际观感（尤其 36 图布局的 11px 字号）建议在浏览器里再看一眼。
