# 1.31.49 验证记录：置顶工具条可划选、撤销后重绘

日期：2026-11-20

## 变更

1. **恢复置顶工具条的文字选择。**
   - 撤销 1.31.48 的 `#toolbar-dock{user-select:none}`。
   - 新增滚动锁定：在工具条内按下主指针时记录 `scrollX/scrollY`，指针按住期间若页面因选区自动滚动而位移，立即恢复到记录位置；`pointerup` / `pointercancel` 解除。
   - 效果：可以正常拖选、复制工具条里的群体路径与计数，但选区不再把整页向上拖走（工具条吸附在视口顶部时最容易触发）。
2. **撤销/重做后补一次重绘。**
   - `history()` 在 `refresh()` 之后调用 `scheduleActiveRepaint()`：两次 `requestAnimationFrame` 后提升 `boardPaintVersion`、重画主图并重渲染图位板。
   - 处理“删除子图后恢复，面板只有坐标轴、没有事件，切换布局才恢复”的时序问题（恢复时的容器尺寸/缓存状态导致首次绘制被跳过）。

## 验证

| 检查 | 结果 |
| --- | --- |
| 既有 `panel.undo-redo-restores-active-context` | 通过 |
| 既有 `panel.empty-refresh-keeps-the-panel-empty`、`board.*` | 通过 |
| 全量 pytest | 见下方结果 |

全量 pytest（`python -I -B -m pytest tests -q`，任务目录 basetemp）：**371 passed、1 skipped、0 failed，136.07 s，exit 0**（win32 / Python 3.13.2）。

## 说明与未覆盖

- 在用户实际页面（1.31.45）上验证过“清除图位 → 撤销”能恢复画面；harness 中撤销也会重绘该面板，因此空白更可能是恢复瞬间容器尺寸/缓存导致的时序问题。本版的 rAF 重绘是兜底，需在真实浏览器里再确认。
- 滚动锁定会暂时阻止用户在按住指针时用滚轮/触控板滚动页面（只在工具条内按下期间），松开即恢复。
- 真实鼠标拖选无法在 harness 中合成，划选手感需浏览器实测。
