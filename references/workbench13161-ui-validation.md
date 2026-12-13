# 1.31.61 工作台界面与逐样品门方案验证

日期：2026-11-26。范围：离线工作台 `assets/report/*` 与 `assets/workbench.html` 重建，Python 侧只改 `scripts/facs_version.py`。

## 一、六项改动

1. **多图/组图图位的样本下拉**
   - 取消 150 px 死宽：`.board-sample-controls .board-panel-sample-select` 改为 `flex:0 1 auto;inline-size:auto;max-inline-size:min(100%,30em)`，原生 select 的自动宽度等于最宽选项，因此头部有剩余空间时显示完整文件名，空间不足时仍按 `flex-shrink` 回收并回到省略号。
   - quad / focus / 九图 / 十二图头部改为固定两行：标题（含居中样本名）独占第一行，样本控件独占第二行，两者不再重叠。容器查询里原来强制 `flex-wrap:nowrap` 的规则用同特异性的 ID 选择器覆盖；居中样本名改为相对标题单元格定位，因此仍居中于整块图位。
   - 单图保持 150 px 固定下拉与一行头部（1.31.52–1.31.55 的既定样式不变），20 / 36 图保持单行紧凑头。
2. **「显示门信息」**：多图工具栏「同步切换」右侧新增复选框，默认勾选，控制图内门统计条（`.population-badge`）。状态存 `state.ui.showPopulationBadge`（默认 true），随保存、草稿、撤销/重做保存；取消勾选时给 `<body>` 加 `hide-population-badge`，只隐藏 `.population-badge`，不动批量检查的 `.batch-population-count`/`.batch-gate-counts`。
3. **组图右侧栏收起箭头**：`.layout-inspector-collapse` 的 chevron 由 `M10 3.5 5.5 8l4.5 4.5`（←）改为 `M6 3.5 10.5 8 6 12.5`（→）。全屏与常规组图共用 `updateInspector()`，一处修改两处生效；面板始终位于网格右列，向右表示收起。
4. **设置里的栏位开关**：设置对话框新增「显示样本栏」「显示群体栏」（默认勾选），存 `state.ui.showSampleRail/showPopulationRail`，通过 `.workbench` 上的 `rails-samples-off`/`rails-populations-off` 类隐藏左右栏，并按 1200 / 1000 / 760 / 650 断点与 `:has(.layout-editor)` 组合改写 `grid-template-columns`，让空出的宽度交给中间画布。选择器一律以 `.workbench` 为前提；全屏组图覆盖层 `.layout-fullscreen` 挂在 `body` 下，进入全屏时群体栏节点被移入 `.layout-fullscreen-rail`，因此不受设置影响。
5. **逐样品门方案 + 「分群应用到所有样品」**（多图工具栏最左，默认勾选）
   - 数据模型：`workspace.entries[].plan` 为可选覆盖；`state.ui.gatesApplyToAll === false` 时为逐样品模式。`WS.bind/activate` 按条目解析方案并在首次使用时从分组方案克隆，`WS.saveActive` 把当前方案写回活动条目（逐样品模式）或分组（统一模式），`isolate()` 同时隔离分组与条目方案的引用，`duplicateEntry` 复制条目方案，`checkWorkspace` 校验 `entry.plan`。
   - 解析点：`boardContext`、`layoutPlanFor`、`renderBatch` 的逐样本循环都改为按条目取方案，其它使用 `analysisPlan()`（活动条目方案）的路径自动跟随。
   - 重新勾选：先用 `snapshot()` 记录撤销点，再把当前活动条目的方案写入分组方案并清掉该组所有条目方案；取消勾选：为活动条目克隆一份自己的方案，避免后续编辑泄漏回分组。
   - 保存：随 `state` 进入另存 HTML 与 localStorage 草稿，撤销/重做恢复条目方案与开关本身。workspace bundle（Python 全量复算）仍只导出分组方案，逐样品方案不进入该格式。
6. **工具栏文字**：「图形：」「配色：」「纵轴：」「布局：」补冒号；图形/配色/纵轴改用 `appearance:none` + 同一枚遮罩 chevron（`::after`，距文字 3 px），布局的 `::picker-icon` 用同一枚遮罩图形替换 UA 三角，四个下拉箭头样式与间距一致。

## 二、浏览器实测（Chrome，1440×900，合成 3 份 FCS，每份 4000 事件）

- 版本徽标 `v1.31.61`；quad 头部高 93 px（两行），样本下拉 263 px 显示完整 `001_Specimen_001_CC_control_rep1`，`scrollWidth == clientWidth`，标题与下拉框矩形不相交；单图头部下拉回到 150 px。
- 「显示门信息」：多图时出现（`#multi-view-options` 可见），取消后 `.population-badge` 计算值 `display:none`、`body` 有 `hide-population-badge`，重新勾选恢复 `flex`。
- 组图右栏：常规与全屏下 `.layout-inspector-collapse` 的 path 均为 `M6 3.5 10.5 8 6 12.5`。
- 设置栏位：两项取消后常规工作台 `.samples-pane`/`.populations-pane` 计算值 `none`、网格变单列；进入全屏后 `.layout-fullscreen-rail` 仍为 `flex`、宽 300 px、群体栏在其中、右栏 inspector 可见。退出全屏并恢复勾选后两栏回到 `240px / 1fr / 294px`。
- 逐样品门：取消「分群应用到所有样品」后在样本 1 建 `GateA`、样本 2 建 `GateB`；切换后样本 1 只见 GateA、样本 2 只见 GateB、样本 3 无门。重新勾选（活动为样本 1）后样本 2 变为 GateA；撤销一次后开关回到未勾选，样本 1/2/3 分别恢复 GateA / GateB / 无门。刷新页面并「恢复草稿」后三者与开关状态一致。
- 工具栏：三项标签带冒号，`#plot-type`/`#colormap` 为 `appearance:none` + 15 px 右内边距，`#plot-layout::picker-icon` 为 9×6 遮罩 chevron（`content:""`、`background: currentColor`）。

## 三、自动化

- `node --check assets/report/app.js`、`node --check assets/report/workspace.js`、`node --check assets/report/layout-editor.js` 通过；`report.css` 大括号 1537/1537 配平。
- `assets/workbench.html` 已用 `facs.py shell --rebuild` 重建（1 832 066 字节，`asset_digest 7419c1c1…`）。
- `pytest tests -q`（本机 Windows 10.0.26200 / Python 3.13.2 / pytest 9.2.0）：**378 passed、1 skipped，exit 0，145.86 s**；唯一跳过仍是 `test_workspace_batch.py` 的 Windows 符号链接权限限制。

## 四、边界

- 逐样品方案只覆盖门/统计口径（plan），不覆盖分组视图、配色、UMAP 运行等；UMAP 与 workspace 导出仍按分组方案。
- 单图头部仍是 1.31.52 起的一行布局，居中样本名与右侧控件在极长文件名下可能相贴（1.31.60 同样如此），本次未改动该布局。
- 「显示门信息」「分栏」是显示偏好，保存在 state.ui；只改偏好也会写入草稿，与主题、门填充强度等一致。

## 五、1.31.62 补充

1.31.61 里新增的两个设置复选框沿用了 `#settings-dialog` 通用输入框的块级布局（`input` 计算宽度等于整列 209 px），复选框被拉宽、文字换到下一行，两行文字与方框对不齐。1.31.62 用
`#settings-dialog .settings-grid label:has(>input[type="checkbox"])` 改为一行 flex（`gap:7px;min-block-size:32px`），并让其中的 `input` 回到 `inline-size:auto;flex:none`。实测对话框：标签高 32 px、复选框 13×13 px 垂直居中（中心偏差 <3 px），「显示样本栏」「显示群体栏」并排一行、方框在文字之前。仅样式改动，设置值、保存和全屏组图行为不变。

## 六、1.31.63 修正：非活动图位按分组方案渲染

- 根因：`planForEntry` / `layoutPlanFor` 收到的 `entry` 来自 `allSamples()`/`groupSamples()`，那是 `WS.entries()` 派生的样本记录（`{...source,id,sourceId,name,groupId,groupName,isCopy}`），**不含 `plan`**。逐样品模式下这两个函数因此永远判定 `!entry?.plan`，回落到分组方案；只有点进图位、走活动面板的 `state.plan` 时才正确。同一问题也影响批量检查与组图缩略图。
- 修法：按 `sample.id` 回查 `state.workspace.entries.find(...)?.plan`，找不到再回落分组方案；`state.ui.gatesApplyToAll !== false` 时仍直接返回分组方案。活动条目仍以 `state.plan` 为权威（`saveActive` 负责写回）。
- 实测（合成 3 份 4000 事件 FCS，四图布局，关掉“分群应用到所有样品”）：三个样品的 G1 阈值分别设为 (150000,150000)/(30000,30000)/(200000,200000)；活动面板停在 001 时，P2（002）画在左下、P3（003）画在右上，与各自方案一致；修复前同样的检查中三个图位的 `boardContext().plan` 全部返回分组方案（空门）。
- 该缺陷是 1.31.61 引入逐样品方案时的取值错误，与 1.31.59–1.31.62 的其它改动无关。
