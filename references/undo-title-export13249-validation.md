# 1.31.49 验证记录：删除后的撤销、图位标题与导出按钮

日期：2026-11-20

## 1. 群体处删除门后无法撤销

**可靠原因**：撤销/重做栈的键是「分组 + 底部抽屉标签」
（`historyStacks()` 用 `WS.activeGroup(state).id + historyMode()`，其中
`historyMode()` 把 `drawer==='layout'` 单独分成 `layout` 栈）。在群体列表删除门时，
如果当时停在“组图”标签，快照进入 layout 栈；头部撤销按钮和 Ctrl+Z 始终走 `history('undo')`，
按**当前**标签取栈。切回“圈门树/统计表”后 strategy 栈是空的：

- 按钮仍显示可用（`syncHistoryButtons` 在删除时按 layout 栈启用，切标签不会重新计算），
  但点击/Ctrl+Z 什么也不做——表现为“删除门之后无法撤销”；
- 反过来在 strategy 删除后切到 layout 撤销，会跳过这次删除，直接恢复更早的 layout 快照。

复现（Node harness）：`drawer='layout'` 删除 Gate 2 → 切到 `drawer='strategy'` → `history('undo')`
后 Gate 2 仍不存在。

**修复**：撤销/重做栈只按分组建键，不再按抽屉标签拆分；`historyMode()` 删除。
这样无论停在哪个标签，撤销都是该分组最近一次操作（删门、组图编辑等按时间顺序统一）。

## 2. 图位标题重复门名

图位标题原来显示“样本 / 门”，而标题下方的徽标已经写着同一个门名与计数。现在标题只保留
`P 编号 + 样本名`（样本名居中、低饱和蓝），门名不再重复；标题的 `title`/`aria-label`
仍保留完整“样本 / 门”文本。plotboard 在 `parts.gate` 为空时也不画分隔符。

## 3. “保存 / 导出”按钮

模板里该按钮尾部的 `<span aria-hidden="true">▾</span>` 已移除，按钮只保留文字。

## 验证

| 检查 | 结果 |
| --- | --- |
| 新增 `history.undo-spans-drawer-tabs` | 通过：layout 删除 → 切 strategy → 撤销恢复门 |
| `board.title-centres-the-sample-and-keeps-the-p-index` | 通过：标题只有 P 编号与样本名，无门名、无分隔符、无“·” |
| `board.header-count-does-not-repeat-the-population-name` | 通过（1.31.48 的顶部计数修复保持） |
| 全量 pytest | 见下方结果 |

全量 pytest（`python -I -B -m pytest tests -q`，basetemp 放本机 temp 目录避免 Windows 临时目录锁）：**371 passed、1 skipped、0 failed，exit 0**（136.41 s，win32 / Python 3.13.2）。

## 未覆盖

- 真实浏览器下点击头部撤销按钮、切换标签与文字选择的交互未重跑；harness 直接调用同一处理器。
- 撤销栈改为按分组统一后，组图编辑与圈门编辑共用一条时间线；这是有意的行为变化。
