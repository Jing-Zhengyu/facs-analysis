# 1.37.1 验证记录：组图样品网格负间距与独立「应用」

- 改动：`assets/report/layout-editor.js` 中「全部样品 → 排列」的样品网格，行距/列距输入允许负值（`min="-4000"`），负值让相邻行、列样品块重叠；`gridGeometry()` 允许负间距并按块尺寸封底（最多到完全叠放，不反转行列顺序）。间距组新增独立的「应用」按钮（`.layout-grid-gap-apply`），点击只按当前行×列重排现有样品块位置、不改变行列数和块尺寸；行×列的「应用」仍按当前间距一起重排。`gridGaps()`、`applyGrid()` 与 `layout-model.js` 归一化不再把间距夹到 ≥0。
- 契约：`tests/check_html_shell.cjs` 新增 `workbench.sample-grid-gap-apply-supports-negative-overlap`：行距 -200、列距 -100 点间距「应用」后保存 `applied.grid.gapX=-100`、`gapY=-200`，行/列数与块尺寸不变，下一行顶边落在上一行块内部（重叠）；`tests/check_layout_model.cjs` 新增 `layout.normalize-keeps-negative-sample-grid-gaps`：负间距经 `normalizeLayouts` 原样保留。
- 回归：`tests/test_html_shell.py`（含 `check_html_shell.cjs`，45 项中的 6 项导入契约由 pytest 包装提供合成 FCS）与 `tests/test_html_draft.py`：8 passed；`tests/test_html_contract15.py` 与 `tests/test_workbench_controls.py`：62 passed。
- 打包：`facs.py shell --rebuild` 重新生成 `assets/workbench.html`、`assets/workbench-1.37.1.html` 与 `assets/workbench.json`（`rebuilt+bundled`）。
