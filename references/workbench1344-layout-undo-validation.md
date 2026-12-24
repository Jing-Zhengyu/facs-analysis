# 1.34.4 删除组图后可撤销恢复验证

日期：2026-12-18。范围：`assets/report/layout-editor.js`；版本号同步 `SKILL.md`、`README.md`、`scripts/facs_version.py`；`assets/workbench.html`、`assets/workbench-1.34.4.html`、`assets/workbench.json` 重建（`workbench-1.34.3.html` 保留为上一版本快照）。

## 问题

删除组图（尤其是删光当前分组最后一个组图）后点撤销/Ctrl+Z 没有反应，组图不回来。

根因在 `commitLayouts(next, text, before)`：

```js
function commitLayouts(next, text, before) {
  options.setLayouts(next);
  options.commit(before || options.snapshot(), text);
}
```

`removeLayout`（以及改文字/字号、统计显示、组图选项、层级、对齐、分布、网格、清除样品排列、重命名等未显式传入 `before` 的调用）没有传 `before`。函数先把新布局写入 `state.layouts`，再调用 `snapshot()`，得到的“撤销前状态”已经是被删除/修改后的状态；`pushUndo` 推入的撤销记录与当前状态相同，撤销成了空操作。

## 改动

- `commitLayouts` 先取快照再套用新布局：

```js
const prior = before || options.snapshot();
options.setLayouts(next);
options.commit(prior, text);
```

- `removeLayout` 未改逻辑：撤销记录现在包含删除前的组图（含图元内容）和原来的 `ui.layoutId`，撤销后 `resyncView` 重绘恢复的组图。

## 验证

- 新增契约 `workbench.deleting-all-layouts-can-be-undone`（`tests/check_html_shell.cjs`）：只创建一个含 `PBMC` 文字的组图，点击「删除」后 `layouts.items.length === 0`、撤销栈 +1；调用 `history('undo')` 后组图 id、内部文字 `PBMC`、`ui.layoutId` 与渲染出的 `.layout-item` 全部恢复。该用例通过（1/1）。
- `node tests/check_layout_model.cjs`：17/17。
- `pytest tests/test_html_shell.py -q`：7 passed（含 bundled shell 摘要与当前 assets 一致性检查）。
- `pytest tests/test_html_contract15.py -q`：58 passed。
- 真实 Chrome（`out/report.html`，v1.34.4）：在组图里加文字后点「删除」→ 画布显示空组图提示、组图下拉 0 项；点撤销 → 组图下拉恢复 1 项、画布重新出现 `双击这里改文字`，状态栏显示“已撤销”。
- 重建摘要：`ea9c09b89f10b15469c51e49035267922df508afd10bc3eb7f3d7ddc99da12d3`。
