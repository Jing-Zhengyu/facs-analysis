# 1.31.53 验证记录：四图（quad）头部排版

日期：2026-11-20

## 问题

四图模式下每个图位的头部：标题被压成只剩 `P1`（样本名被切掉），样本下拉被拉满整行（约 750 px），翻页、返回上级、抓柄、菜单被挤到右侧，整条看起来像被拉长。

## 原因

四图有一条容器查询规则（`@container analysis (width >= 640px)`）：

```css
#comparison-board[data-board-layout="quad"] .board-slot-title { flex: 0 0 24px }
#comparison-board[data-board-layout="quad"] .board-panel-samples { flex: 1 1 0 }
#comparison-board[data-board-layout="quad"] .board-panel-samples select { flex: 1 1 0; inline-size: 0; max-inline-size: none }
```

标题被固定成 24 px、下拉获得全部剩余宽度并允许无限伸展，所以四图头部变成了“P1 + 巨型下拉”。

## 修复

保留四图“单行头部”的结构，改为自然宽度：

- 标题 `flex:1 1 auto`，样本名在四图里左对齐（紧跟 P 编号）；
- 样本控件组 `flex:0 0 auto`，不再占满整行；
- 样本下拉固定 150 px（`flex:0 0 150px; inline-size:150px; max-inline-size:150px`）；
- 单图模式的样本下拉同样固定 150 px，避免短名时过窄。

## 验证（真实 Chrome，file:// 合成报告，1.31.53）

| 布局 | 头部高度 | 标题宽 | 样本控件组 | 下拉宽 | 菜单位置 |
| --- | --- | --- | --- | --- | --- |
| 四图（卡宽 974） | 44 px（一行） | 631 px（P1 + 001_synth） | 278 px | 150 px | 卡内右下 1211 |
| 单图（宽 1961） | 47 px（一行） | 73 px | 286 px | 150 px | 卡内 2191 |

截图确认：`P1 001_synth` 在左，`‹ 1/7 › [001_synth] ↑ ⠿ ⋯` 紧凑排在右侧，空图位 `P2 空面板` 同样单行。

全量 pytest：见下方结果。

全量 pytest（`python -I -B -m pytest tests -q`，任务目录 basetemp）：**372 passed、1 skipped、0 failed，119.31 s，exit 0**（win32 / Python 3.13.2）。

## 未覆盖

- 9/12/20/36 图布局仍使用两行头部（标题一行、样本控件一行），本版只调整四图；窄屏四图（卡宽 <640）走另一套两行规则。
