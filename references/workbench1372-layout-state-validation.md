# 1.37.2 验证记录：组图在切换分组/样本与结果标签后保留调好的样品排列

## 原因

- `isolateGroupUi()` 在切换分组/样本（跨组）时执行 `state.ui.drawer='strategy'; state.ui.layoutViewMode='template'`：正在看的「组图」标签被退回圈门树，再次进入时被强制回到「模板」视图，调好行距/列距的「全部样品」网格看不到了。
- `state.ui.layoutId` 只有一个全局值：切到另一分组并挂载其组图后会被改成那个分组的组图；回到原分组时匹配不到，退回该分组的第一个组图（如果调好的不是第一个，就显示成另一个没有调过间距的组图）。
- `applyToGroup()`（点击「全部样品」/重新进入时调用）每次用页面比例重新计算 `rows/cols` 并写回 `applied.grid`，覆盖用户调好的行×列（块位置虽保留，网格参数已经变了）。
- `updateToolbar()` 用 `toggleAttribute('aria-pressed', …)` 切换模板/全部样品按钮：初始属性是 `aria-pressed="true"/"false"`，`toggleAttribute(name, true)` 保留旧值，重挂工具栏后「模板」按钮仍高亮、「全部样品」按钮保持 `false`，看起来像不在调好的视图里。

## 改动

- `assets/report/layout-editor.js`
  - 选中组图按分组记忆：`ui.layoutByGroup[groupId]`（同时保留 `ui.layoutId` 兼容旧文件/测试）；`selectedLayoutId()` / `rememberSelectedLayout()` 用于 `currentLayout()`、`ensureLayoutForActiveGroup()`、新建/删除/套用模板/下拉切换。
  - 模板/全部样品视图按分组记忆：`ui.layoutViewByGroup[groupId]`，`viewMode()` 读取本组记录，缺失时回退 `ui.layoutViewMode`；`setViewMode()` 与 `clearApplied()` 同时写入两处。
  - `applyToGroup()`：已有 `applied.grid` 与样品块时沿用已保存的 `rows/cols`（新增样品时按原列数补行）和行距/列距，不再自动覆盖；仅从未应用过的组图才自动推断行列。
  - `updateToolbar()` 改用 `setAttribute('aria-pressed', String(...))`，重建后 模板/全部样品 按钮高亮正确。
- `assets/report/app.js`
  - `isolateGroupUi()`：当 `state.ui.drawer==='layout'` 时保留「组图」标签（其余标签仍按原约定回到圈门树），并且不再重置 `layoutViewMode`。
  - `repairState()` 清理 `ui.layoutByGroup`/`ui.layoutViewByGroup` 中已不存在分组、组图或非法值；`resetBlankWorkspace()` 一并删除这两个键。
- 版本与打包：`scripts/facs_version.py` → 1.37.2，重建 `assets/workbench.html`、`assets/workbench-1.37.2.html` 与 `assets/workbench.json`。

## 回归契约

`tests/check_html_shell.cjs` 新增：

1. `workbench.layout-keeps-tuned-grid-across-group-and-tab-switch`：6 个样品 → 全部样品 → 3 行 2 列 + 行距 -50/列距 -40；切到另一分组样本再回来：仍停留在「组图」标签、6 个样品块位置不变、`applied.grid` 仍为 `3×2/-40/-50`、全部样品按钮 `aria-pressed="true"`、模板按钮 `false`；再次点击「全部样品」行列与间距不被自动覆盖、块位置不变；切走并回到「组图」标签后仍为样品网格。
2. `workbench.layout-remembers-selected-layout-per-group`：第一组有 组图 1 / 组图 2 且选中 组图 2；切到另一分组的样本（该组自动建立自己的组图）再切回，`ui.layoutId` 恢复为 `layout-two`，组图选择器仍挂载。

修复前用 HEAD 版本 assets 运行以上两项均失败（第一项：切组后 `drawer` 变成 `strategy`；第二项：其他分组选中自己的组图时全局 `layoutId` 被写坏）；修复后两项通过。

## 验证

- 全量 `pytest tests`：414 passed（exit 0，222.58 s）。
- `node tests/check_layout_model.cjs assets/report`：18/18 passed；`check_html_shell.cjs` 41/47（其余 6 项导入契约由 pytest 合成 FCS 包装）；`check_workbench_controls.cjs` 通过；`check_html_dialogs.cjs` 80/80 passed。
- `tests/test_html_shell.py` + `tests/test_html_draft.py`：8 passed（含重建后的 1.37.2 打包一致性）。
- `tests/test_html_contract15.py` + `tests/test_workbench_controls.py`：62 passed（含 `groups.switching-resets-the-board-and-drawer`：非组图标签仍按原约定回到圈门树）。
- 真实 Chromium（file://，隔离上下文）在 4 样本报告上复现并核对：全部样品 → 列 2、行距 -120、列距 -80 → 复制样本切到新分组 → 切回第一组：标签仍是「组图」，选择器仍选中 `layout-1`，4 个样品块位置不变（行顶边 129/337 px），输入框仍为 `2×2 / -120 / -80`，全部样品按钮 `aria-pressed="true"`；再次点「全部样品」与切到圈门树再回组图后结果相同；同组切换样本同样保留；新建第二个组图后切换分组再回来仍选中新组图，再选回 `layout-1` 时样品网格与行距恢复显示。
