# 1.31.56 验证记录：活动子图样本名跟随主题色

日期：2026-11-20

## 问题

在设置里切换“主题色”后，活动子图的样本名颜色不变，仍停在打开文件时的颜色。

## 原因

活动图位的卡片在重绘时会走“复用旧卡片 + 只换标题栏”的路径（`canKeep`）。`--gate-theme-color` 只在 `makeRow` 新建卡片时写入；复用旧卡片时新卡被丢弃，变量仍留在旧卡片上，所以主题色变化后活动卡片读到的还是旧值。

## 修复

在活动行复用分支里补一次变量更新：`oldActive.card.insertBefore(header, oldActive.body); row.card=oldActive.card;` 之后重新读取 `opts.activeAccent()` 并 `setProperty('--gate-theme-color', …)`。非活动卡片仍按 `makeRow` 新建（无变量 → 原来的低饱和蓝）。

## 验证（真实 Chrome，1.31.56 合成报告）

依次切换 `#gate-palette` 并读取活动卡片 `.board-title-sample` 的计算颜色：

| 主题色 | 样本名颜色 |
| --- | --- |
| auto（网站蓝） | `rgb(0, 116, 166)` |
| 青绿 teal | `rgb(8, 127, 120)` |
| 柔紫 violet | `rgb(113, 85, 168)` |
| 玫瑰 rose | `rgb(173, 76, 114)` |
| 切回 auto | `rgb(0, 116, 166)` |

颜色随每次切换立即更新，切回 auto 也恢复。

全量 pytest：见下方结果。

全量 pytest（`python -I -B -m pytest tests -q`，任务目录 basetemp）：**372 passed、1 skipped、0 failed，130.28 s，exit 0**（win32 / Python 3.13.2）。

## 未覆盖

- 深浅模式切换走同一条 `setTheme → boardController.render()` 路径，本次未单独截图；变量更新逻辑相同。
- 只有活动图位的样本名使用主题色，非活动图位保持低饱和蓝，这是 1.31.54 以来的约定。
