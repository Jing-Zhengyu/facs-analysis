# 1.31.52 验证记录：单图模式顶部信息条排版

日期：2026-11-20

## 问题

单图（主图）模式下，图位顶部信息条错位：`P1` 在最左，样本名被推到整条宽度的中间，右侧的翻页、样本下拉、返回上级和菜单被挤成两行（返回上级单独掉到第二行）。

## 原因

1.31.47 的标题两列网格（编号在左、名称居中）对所有布局生效。多图模式下卡片窄，居中看起来正常；单图模式卡片接近整页宽，`board-title-name{justify-self:center}` 把样本名放到整条中间，标题又用 `flex:1` 占满剩余宽度，把右侧控件挤到最小宽度并触发 `.board-panel-samples` 内部折行。

## 修复

只针对 `data-board-layout=single` 增加覆盖：

```css
.comparison-board[data-board-layout=single] .board-slot-title{flex:0 1 auto;max-inline-size:60%}
.comparison-board[data-board-layout=single] .board-title-name{justify-self:start;text-align:left}
.comparison-board[data-board-layout=single] .board-panel-samples{flex:0 0 auto;flex-wrap:nowrap;margin-inline-start:auto}
```

- `P1` 与样本名靠左连续排列；
- 翻页、样本下拉、返回上级、菜单用 `margin-inline-start:auto` 保持在同一行右侧，不再折行；
- 多图模式（20/36 等）仍保持 1.31.47 的居中样式。

## 验证（真实 Chrome，1.31.51 工作台）

在用户当前页面注入上述规则后测量：

| 指标 | 修复前 | 修复后 |
| --- | --- | --- |
| 顶部条高度 | 77 px（两行） | 47 px（一行） |
| 标题宽度 | 1656 px | 56 px（P1 + 样本名自然宽度） |
| 返回上级按钮位置 | 第二行左起 | 与翻页/下拉同一行右侧 |

截图确认：`P1 001_2x` 在左，`‹ 1/7 › [001_2x] ↑ ⋯` 在右，单行显示。验证后已移除注入样式并把页面布局还原。

全量 pytest：见下方结果。

全量 pytest（`python -I -B -m pytest tests -q`，任务目录 basetemp）：**372 passed、1 skipped、0 failed，128.27 s，exit 0**（win32 / Python 3.13.2）。

## 未覆盖

- 窄屏（<1000px）单图模式未重新截图；CSS 仅调整标题与控件的 flex 分配，仍由现有换行规则兜底。
