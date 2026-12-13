# 1.31.50 验证记录：删除群体后的撤销

日期：2026-11-20

## 问题

在群体列表删除一个门（及其子门）后按撤销，状态栏显示“已撤销”，但门没有回来；redo 也一直是灰的，撤销按钮可以无限点。

## 复现

用合成 FCS（3 个矩形门）生成 1.31.49 的报告，在真实 Chrome 中：

1. 点 `Gate 3` 行 → 删除：列表只剩 Gate 1/2，undo 可用。
2. 点撤销：状态栏“已撤销”，列表仍是 Gate 1/2，redo 不可用。
3. 再点撤销：仍然不动，undo 始终可用。

## 原因

`deleteGate` 的 `commit(before)` 先写入删除前的快照；120 ms 后 `pruneInvalidBoardPanels` 发现图位仍在显示已删除的 Gate 3，调用 `boardController.clearPanels([...])`。图位板的 `setBoard` 处理器对 `clear-panels` 这个 reason 会再 `pushUndo(before)`，把“删除后的状态”压到栈顶，并清空 redo。

于是撤销弹出的是这份删除后的快照（空操作）；`history()` 内部的 `pruneInvalidBoardPanels()` 又会再次触发同样的清空与压栈，形成“撤销永远无效、redo 永远为空”。

## 修复

`pruneInvalidBoardPanels` 不再走图位板的清空 API：直接把失效 panel 的 `config` 置空，调用 `boardController.render()` 刷新界面，再 `persist()` 保存，不写撤销快照。删除门本身的那份快照仍包含图位配置，所以撤销会同时恢复门与图位。

## 验证（真实 Chrome，file:// 报告）

| 操作 | 结果 |
| --- | --- |
| 删除 Gate 3 → 撤销 | Gate 3 恢复，undo 变为不可用、redo 可用 |
| 再 redo | Gate 3 再次删除 |
| 再 undo | Gate 3 再次恢复，redo 仍可用 |

新增回归用例 `gates.delete-undo-survives-invalid-panel-pruning`：删除门 → 手动触发失效图位清理 → 撤销，门必须恢复且 redo 仍可用。把清理逻辑临时改回 `clearPanels` 时该用例失败（已实际验证），修复后通过。

全量 pytest（`python -I -B -m pytest tests -q`，任务目录 basetemp）：**372 passed、1 skipped、0 failed，136.90 s，exit 0**（win32 / Python 3.13.2）。

## 未覆盖

- 真实页面上的“删除子图 → 撤销显示空白”仍无法稳定复现；1.31.49 的撤销后补重绘保留，作为时序兜底。
