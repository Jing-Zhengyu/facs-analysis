# 1.34.9 多图操作不整板闪烁验证

日期：2026-12-18。范围：`assets/report/app.js`、`assets/report/plotboard.js`；版本号同步 `SKILL.md`、`README.md`、`scripts/facs_version.py`；`assets/workbench.html`、`assets/workbench-1.34.9.html`、`assets/workbench.json` 重建。

## 问题与根因

1. **移动门百分比标签导致所有图闪烁**：`pointerup` 的 label 分支调用 `commit(d.before, '已移动门百分比标签')`。`commit()` 会递增 `boardPaintVersion` 并执行整板 `refresh()`，触发全部可见图位重建卡片/画布并重新请求 Worker；实际上只是 `state.ui.gateLabelPos` 显示位置变化，分群、门几何与统计都未改变。
2. **操作一个图（如调整门边界）时其他图位闪一下**：`commit()` 同样递增 `boardPaintVersion`；`FacsPlotBoard.render()` 在 `paintKey`（含 paintVersion）变化时对非活动图位调用 `makeRow()` 重建整张卡片和新 canvas，旧位图立即消失并显示“正在绘制…”，Worker 返回后重画，造成全板闪烁，即使上级/无关面板内容不会变化。

## 改动

- `app.js`：label 拖拽结束改为只做 `pushUndo(d.before, '移动门百分比标签')`、`persist()` 与状态栏提示，不再 `commit()`、不递增 `boardPaintVersion`、不调用 `refresh()`/`boardController.render()`；撤销仍可恢复旧标签位置。
- `plotboard.js`：当前控制器 `render()` 为每个图位记录 `baseKey`（config/ui/index/active/布局数量）与 `paintKey`（含全局 paintVersion）。当 `baseKey` 相同、状态为 ready 时复用原卡片与画布；若只是 `paintVersion` 变化，标记 `row.quietRepaint` 并加入绘制队列原地重绘。
- `plotboard.js` 的 `paint()`：`quietRepaint` 时不写“正在绘制…”文字、不显示加载遮罩（仅设置 `data-board-status=loading` 维持状态机与取消安全），旧位图保留到新图在同一任务内完成绘制；完成后恢复 ready，出错仍按原逻辑标记 invalid。仍在 loading 的卡片继续触发重建（保留 stuck-loading 修复）。

## 验证

- 新增契约 `panel.moving-gate-label-does-not-repaint-the-board`：真实指针序列拖动门百分比标签后，`state.ui.gateLabelPos.B` 更新，包装 `boardController.render` 计数为 0；`view` 请求数不增加。通过（1/1）。
- 新增契约 `board.plan-repaint-reuses-inactive-card-and-canvas-in-place`：3 面板布局、调用真实 `renameGate`（提交并递增 paintVersion）后，非活动卡片 DOM 节点与 canvas 节点保持同一实例，最终状态 ready。通过（1/1）。
- 既有 `board.repaints-inactive-panel-left-in-loading` 保持通过（1/1，loading 卡片仍重建）。
- `pytest tests/test_html_contract15.py -q`：60 passed（两个新用例已加入 CASES）；`pytest tests/test_html_shell.py -q`：7 passed。
- 重建摘要：`d80519c9c4d9ec2d17eab76e539053a32b4fd09a780b52f14ade8367369c7a4d`。
