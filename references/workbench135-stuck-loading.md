# 1.31.5–1.31.12 记录：子图卡住、9/12 图、导入名、阴影、比例与分组隔离

## 现象

切换活动子图后，某些未完成的子图一直显示“正在绘制…”，只有再切一次或刷新才恢复。

## 根因

- 子图卡片重绘时，未变化的非活动卡片会直接复用旧的画布和位图，不再重画（避免每次刷新整块重绘）。
- 切换活动子图会取消所有进行中的绘制；被取消的那张卡片在取消前已经把状态写成“正在绘制…”。
- 下一次重绘时它“配置没变”，于是被当成已完成卡片复用，状态再也没有人清掉。

即复用的判断条件漏了“这张卡片上一次绘制是否已经完成”。

## 修改

`assets/report/plotboard.js`：只有 `data-board-status="ready"` 的卡片才允许复用；仍处于 loading 的卡片重新建行并重新绘制。这样被取消的绘制最多只影响它自己那一次，下一次重绘一定会补齐，不会再永久停在“正在绘制…”。

`assets/report/plotboard.js` 的 `setStatus` 语义未改动，`role="status"`、`aria-live="polite"` 和 `aria-busy` 仍按原状态更新。

## 验证

- 新增契约 `board.repaints-inactive-panel-left-in-loading`：初始渲染后把一张非活动卡片标记成 loading（等价于“绘制中途被切换取消”），再触发一次重绘，断言该卡片回到 ready 且状态文字隐藏。
- 该契约在旧代码上失败（初次等待就超时：卡片永远回不到 ready），在新代码上通过，确认复现的就是用户截图里的路径。
- `test_html_contract15.py` + `test_html_shell.py`：37 passed（含 12 图布局契约）。
- 真实 Chromium：在 1.31.4 构建里把一张非活动卡片置为 loading 后切换面板，卡片保持“正在绘制…”；同一操作在 1.31.5 构建里立即恢复 ready。

## 导入名去掉末尾编号（1.31.7）

- FCS 确认框新增默认勾选的“删除样品名末尾的 _001、_002 等编号”。名称仍在 staging 阶段生成，勾选状态只影响 `row.sample.name` 与分组默认名，不改文件、SHA256、事件数据或去重判定。
- 去掉的是扩展名前的最后一个 `_数字`：`001_HEK cell line_2_002.fcs` → `001_HEK cell line_2.fcs`；`001_` 前缀和文件名中间的 `_2` 保留。
- 同一批导入的前缀在勾选切换时保持稳定，不会因为重新计算而整体后移；若去掉后与已有样本重名，仍按原来的递增前缀避让。
- 新增契约 `blank.import-strips-trailing-name-index-by-default`：对话框有该勾选框且默认选中，预览显示去尾号后的名称；取消勾选恢复原名；重新勾选后提交，`meta.samples[0].name` 为去尾号的名称。

## 补偿“应用至当前组”位置（1.31.8）

- 按钮从底部 `.dialog-actions` 移到“应用影响”的 `.comp-preview-actions` 行末，与“全部通道对 / 重新适配预览范围”同行、右对齐；底部只保留“取消”。
- 仍是表单提交按钮，`form.addEventListener('submit', apply)` 未改动；浏览器实测按钮右边缘与操作行右边缘对齐（1204px），底部操作区只剩“取消”。

## 圈门阴影覆盖所有布局（1.31.9）

- 阴影（门内 6% 透明填充）原先由 `isMainGateMode()` 限定在 single 布局：`fillVisibleGates()` 直接返回，`contextualGates()` 的填充分支也被同一判断挡住，board 子图渲染也不传 `selectionFill`。
- 现在去掉这两处模式判断，并在 `renderBoardPlot()` 调 `contextualGates(..., {selectionFill:true})`。活动子图仍由主画布 overlay 填充，非活动子图在各自画布上填充，颜色和强度沿用同一 `gateShadeStrength()`。
- 浏览器实测（可见矩形门 A，X 50k–200k / Y 20k–150k）：single 主图 overlay 有 6758 个低 alpha 填充像素；切到 4 图后，非活动子图 P1 画布内检测到 1199 个门内浅色填充像素和门线像素，说明阴影已随子图绘制。

## 1.31.10 三项

- 分群比例：批量检查缩略图改用 `contextualGates(...,{labels:true,labelFont:11})`；组图 figure 默认 `showPercent !== false`，通过 `layoutGateLabelOptions()` 传 `labels`/字号/颜色给画布和 SVG 叠加层。组图元素设置新增“显示分群比例 / 比例字号 / 比例颜色”，保存后归一化保留在 `figure.showPercent` 与 `style.percentSize/percentColor`。
- 删光样品复位：`deleteSamples` 在 `result.empty` 时调用 `resetBlankWorkspace()`，把容器空白组方案/视图清空、layouts 清空、plotBoard 复位为 single 空面板、drawer 回圈门树、搜索与选择清空，并清掉派生 UMAP/子集状态；内置来源与撤销快照保留。同时让 `treeRows`/`renderFullGateTree`/`renderBlankPanel` 在无条目时不再渲染旧树或显示旧图区，`paintEmptyWorkspace()` 与 `renderEmptyWorkspace()` 共用空态绘制。
- 重复导入名称：重新挂接已注册来源时按勾选状态生成 `row.entryName`；取消勾选可把新条目恢复成原始文件名，勾选则沿用已注册名称。`commitStaged` 用 `entryName` 写条目名，不改 meta 中的来源名。
- 验证：新增 `batch.thumbnails-show-population-percent`、`blank.deleting-every-sample-restores-empty-workspace`、`blank.re-import-after-deleting-all-keeps-unchecked-name`；四套 pytest 共 41 passed。真实 Chromium：批量缩略图显示“0%”，组图根视图 figure 内绘制门线与“0%”标签；删光两样品后与全新空白页一致（无组、无树、无组图、board=single，统计与抽屉为空）。

## 派生坐标视图独立命名（1.31.10）

- 以前“门名 · 坐标视图”在门树和群体列表里仍显示原名；现在派生展示单独命名：`Gate 1-2`、`Gate 1-3`…（根群体为 `全部事件-2`）。
- 名称存储在 `populationViews.items[].name`，经 `PV.read/normalize/project` 保留；创建时由 `autoDisplayName()` 生成，避开现有门名和其它展示名。名称生成后不随门改名而变化。
- 旧存档中已有的派生展示没有名称，首次投影时按同群体展示顺序补 `-2/-3`，并写回模型，后续稳定；已有自定义名称优先。
- 门树卡片、右侧群体列表、门树 PNG 导出都使用该名称；轴信息仍显示在卡片副行/列表轴标签中。

## 1.31.11 四项

- 1.31.16：多图→单图不再把活动面板与第一格交换。`visibleActive()` 在单图时只校验 id；`render()` 单图直接渲染 `activePanelId` 指向的面板，面板数组顺序不变，切回多图恢复原排列。
- 主图工具栏（高亮/复位同一行）最右新增“清空圈门”，与“复位”留 16px 间距并加红框，避免误触；组图工具栏不提供该按钮。它删除当前分组的全部门、对应统计/视图/追踪/表格列和组图元素，一次 `commit` 可撤销。
- 删除门时不再给组图元素打 `missingGate` 占位，而是从 `state.layouts` 中删掉引用该门（及被删子门）的 figure，并级联删除贴附在它上面的 stat。撤销恢复门时元素一起恢复。
- 分组隔离：面板样本候选只来自当前组；`repairState()` 会清掉配置属于其他组的面板；从样本行切换分组时把面板板式重置为 single+当前组视图、抽屉回圈门树、清空面板历史/搜索/选择，并清掉 `activeViewId`。模板中移除“合并分析”标签，旧存档的 `drawer:'merged'` 归一化为圈门树，合并模块不再有入口。
- 撤销/重做按“分组 + 模式”分栈：`histories[groupId:normal|layout]` 各自 push/undo/redo；切抽屉时同步按钮状态。组图里的移动/样式/清空只能撤销组图操作，圈门树/主图里的操作也不会被组图撤销弹走；切到另一个分组后不会撤销上一个分组的历史。

验证：新增 `layout.clear-gates-drops-figures-and-undo-restores`、`layout.deleted-gate-drops-its-figure`、`groups.switching-resets-the-board-and-drawer`、`panel.foreign-group-panels-are-dropped`、`panel.sample-choices-stay-in-active-group`。真实 Chromium：清空圈门后 A 消失、status 提示可 Ctrl+Z、撤销恢复 A；组图撤回按钮在圈门树下变灰、切回组图恢复可用；复制样本得到新组后做 quad 双面板，点回原组样本时板式回到 single、无跨组图，标签页只剩 圈门树/批量检查/统计表/组图。

## 1.31.12 合并分析与分组选项排查

- 恢复“合并分析”标签页；合并输入改为 `getEntries:groupSamples()`、`getGroups:[当前组]`，因此只能合并当前分组内的不同样品。单一分组时合并面板不再渲染“分组”下拉，旧 `needsReview` 记录仍可选择当前组/群体后审阅。
- 子图头部删除独立的分组下拉（`board-panel-group-select`）及其 change 处理；只保留本组样本下拉，选项显示样品名，不再带组前缀。
- 排查后同步收紧：补偿“已有对照组”只列当前组；UMAP/高级分析 `getGroups()` 也只返回当前组；批量检查、统计表、组图本来就用 `groupSamples()`。
- 仍保留的分组入口属于样本/数据管理而非分析合并：样本设置里的“所属组”（移动样本）、新增/重命名/删除分组、复制样本到新组、全工作区方案的导入导出。
- 浏览器验证：标签页恢复为 圈门树/批量检查/统计表/合并分析/组图；4 图子图头只剩“样本”下拉；合并分析面板无“分组”下拉且能算出同组 2 行；补偿对照组下拉只有当前组。

## 样品拖动排序（1.31.11）

- `sampleListDropTarget` 对样品拖动不再只返回目标分组：指针落在某一行上时按行中点决定 `beforeId`（上半部插在该行前，下半部插到下一行前），落在分组标题/空白处则追加到该组末尾。指针停在被拖动的行上时不给目标，避免误追加。
- 新增 `moveSamplesOrdered(ids,targetGroupId,beforeId)`：先按目标组调用 `WS.moveEntry` 保留已有跨组方案/视图切换逻辑，再重写共享 `entries` 数组把样品插到 `beforeId` 前；同组拖动只改顺序，不做无变化提交。多选拖动保持原有相对顺序，撤销恢复原顺序。
- 拖动时复用列表的插入标记线，样品行之间显示将要插入的位置；拖动预览和点击选中的既有行为不变。
- 契约 `samples.row-drag-reorders-inside-the-group`：把 s3 拖到 s1 下半部得到 s1,s3,s2，DOM 顺序跟随，撤销恢复。

## 20 图与隐藏布局（1.31.12）

- `sixteen`（4×4）替换为 `twenty`（5 列 × 4 行，20 图）：`plotboard.js` 面板容量 16→20（`MAX_SLOTS` 19，`panels` 固定 20，索引上限 19），`layout-picker.js` 与 `template.html` 选项/图标同步；旧存档的 `sixteen` 由 `layoutSpec`/`normalizeBoard` 读成 `twenty`。
- 栅格：桌面容器保持 `repeat(5, …)`，容器窄于 620px 才降为 2 列；1280×720 实测 20 张卡片、5 列 4 行，无 loading 卡片。
- “双图”“主图 + 两小图”仍在 `layouts`、`layoutSpec`、模板 option 和保存/恢复逻辑中，只加 `hidden` 从菜单收起；旧存档仍按原布局打开，选项对象 `hidden=true`。

## 1.31.14 群体行拖拽

- 群体列表行改为指针拖拽（`setupPopulationRowDrag`）：按下移动超过 8px 生成预览，松手时若在 `.layout-canvas` 上就用同一个 `application/x-facs-population` 载荷派发 `dragover/drop`。行不再依赖原生 HTML5 拖拽（`draggable=false`），避免删除门后列表重渲染导致原生拖拽失效；未移动仍按点击选中/进入。
- 浏览器实测：删除 A 门后，根群体行拖入组图画布仍能新增图（已有 1 图 → 2 图，提示“添加群体图”）。
- 新增契约 `population.pointer-drag-reaches-the-layout-canvas`。

## 36 图布局（1.31.13）

- 新增 `thirty-six`：6 列 × 6 行，`count:36, slots:35`；布局菜单顺序为 single/dual/focus/quad/nine/twelve/twenty/thirty-six（前两项仍 hidden）。
- 面板容量同步扩到 36：`MAX_SLOTS=35`，`normalizeBoard` 固定生成 36 个面板，索引上限 35；20 图的旧存档会补出空面板但布局仍是 twenty。
- 36 图卡片头部用更紧凑的字号/内边距（10px、23px 高），标题省略，窗口窄于 620px 时降为 3 列，其余保持 6 列。
- 真实 Chromium 1280×720：36 张卡片、6 列 6 行、无 loading；下拉图标 36 格。

## 1.31.17 组图页面开关

- “页面”设置把原来的背景下拉改成两个复选框：“白色背景”（关闭即 `page.background='transparent'`，屏幕与 PNG 导出都透明）和“显示 gate 名字”（布局选项 `options.showGateNames`，默认 true）。
- gate 名字只控制图上方 HTML 门名标签；门轮廓、门内阴影和分群比例仍按原逻辑绘制。
- 浏览器实测：关闭门名后 `.layout-gate-badge` 数量 1→0，门线像素仍为 280；关闭白色背景后 `.layout-content`/`.layout-page` 背景为 `rgba(0,0,0,0)`，画布显示工作区底纹。
- 布局模型新增默认值与归一化契约 `layout.background-and-gate-name-options`。

## 1.31.18 图周围白底

- 用户指的“白色底边”是每张图自身画布的白底，不是页面白底。新增布局选项 `options.figureBackground`（默认 true）与“图周围白底”复选框：关闭时 `.layout-item-figure` 内联透明，`layoutPlotOptions()` 给 Plot 传 `background:'transparent'`，Plot.draw 用 `o.background || 默认白色`，画布角落 alpha 变为 0；页面白底、gate 名字两个开关保留。
- 浏览器验证时发现 `layoutPlotOptions()` 在 app.js 里误用了 layout-editor 的 `currentLayout()`，导致组图 figure 渲染成 “currentLayout is not defined” 占位；改为从 `state.layouts` 按 item id 反查所属 layout。
- 实测：初始画布角落 [255,255,255,255]、CSS 白色；关闭“图周围白底”后角落 [0,0,0,0]、CSS rgba(0,0,0,0)，页面仍为白色。
- 布局模型契约增加 `figureBackground` 默认值与归一化断言。

## 1.31.19 坐标轴标签拖动与比例样式

- 组图模板模式可直接拖坐标轴标题：`layoutRenderFigure` 把 `Plot.draw().axisLabels` 存进 `layoutAxisBoxes`，通过 `axisArea(item,entry)` 暴露给编辑器；指针命中标签区域时进入 `kind:'axis'` 拖动，X 轴按纵向位移、Y 轴按横向位移实时预览，松手一次提交 `style.xLabelOffset/yLabelOffset`，可撤销。悬停光标为 ns-/ew-resize。
- 元素设置里的比例样式改名为“圈门比例字号/圈门比例颜色”，仍写入 `style.percentSize/percentColor`，与“显示分群比例”一起控制门内百分比标签。
- 浏览器实测：X 标签拖上 30px 后 `轴标题垂直偏移=-30`、画布内 `axisLabels.x.center[1]` 由 241 变 211；Y 标签悬停显示 ew-resize。
- 注意：布局画布不在 harness 覆盖范围，此项以真实 Chromium 验收为准。

## 导入通道选择、补偿基线与矩阵零（1.31.14）

- 导入确认框新增通道复选框（来自本批文件的 PnN 并集，默认全选）。`applyChannelSelection` 按选择裁剪 `sample.channels` 与原始列，重算表示哈希/来源 ID 并重新打包；若 plan 的门、统计、面板仍依赖被去掉的通道则 `validateCompatibility` 拒绝导入并显示原因。批次原始列超过 64 MiB 时不保留逐通道数据，改为全通道导入并提示。
- 补偿预览：`schedulePreview` 左栏固定使用 `compensation:'none'` 的方案（不再显示组里当前已应用的补偿），标签由“当前”改为“未补偿”；候选仍按草稿矩阵计算。
- 矩阵输入：`percentText(0)` 返回 `0`；非零仍保留两位小数。
- 多文件时先对全部行完成通道裁剪，再用裁剪后的行互相校验，避免“先裁剪的行 vs 尚未裁剪的兄弟行”被误判为 physical panel 不一致；实测两文件同去 Y 后都导入为 X+Z。
- 契约：`blank.import-lets-you-drop-channels`（默认全选，取消 Y 后导入来源只剩 X/Z）、`compensation.matrix-zero-shows-plain-zero`。

## 群体列表折叠（1.31.15）

- 右侧“群体”列表的每一行若在显示层级里有下级（`parentDisplayId` 指向它），左侧出现 `▾/▸` 折叠按钮，`aria-expanded` 同步；点击只隐藏列表中的后代行，不改变门、统计、选择或图位。
- 折叠状态存在 `state.ui.populationCollapsed`，键为 `groupId:展示id`，因此不同分组同名 Gate 1 互不影响；刷新/保存后保留。
- 没有采用 `details/summary` 的相邻手风琴结构（层级列表不适合），只采用其可访问性要点：原生按钮、`aria-expanded` 状态、不加方向键/roving tabindex。
- 契约 `population.collapse-hides-descendants-and-remembers`：折叠 Gate A 后 Gate B 行消失、按钮 aria-expanded=false、状态被记录；再次点击恢复。

## 补偿预览文字清晰度（1.31.15 补丁）

- `comp-overview` 的瓦片与放大图原来按固定 244×116 / 760×300 位图绘制，文字 11px 直接写在位图上；Windows 125%/150% 缩放时浏览器放大小位图，`未补偿 / 候选` 就发虚。
- 现在 `sizeCanvas()` 按 `devicePixelRatio` 放大画布后备存储并设置 CSS 尺寸，`drawTile()` 用 `setTransform(dpr,…)` 以 CSS 像素坐标绘制；瓦片 CSS 244×116 与后备 366×174（DPR 1.5 实测）对应，放大图保持响应式宽度。
- 契约/快照：contract 41/41、shell 20/20、dialog 80/80。

## 产物

- 版本 1.31.5
- 工作台：`out/workbench_13115_final4.html`（digest `85718179f5af369724308e3a16f05b69a65ed80002a0c55e00b9f88ccdf62b05`）
- 两样品验证页：`out/demo_1316_final.html`

## 9 / 12 图布局

- 1.31.5 曾把 9 图替换为 3 行 4 列的 12 图；1.31.6 按用户要求把 9 图（3×3）加回来，9 图与 12 图并存。`plotboard.js` 的 `layouts`、`layout-picker.js` 的选项与图标、`template.html` 的静态选项、`report.css` 的 4 列栅格同步修改；4 列密度与 16 图一致，620px 以下容器才降为 2 列。
- 旧存档中的 `nine` 继续按 9 图读取，不再改写。
- 浏览器 1280×720 实测：下拉同时有“9 图”“12 图”，图标分别 9 格、12 格；9 图为 9 张卡片、3 列 3 行，12 图为 12 张卡片、4 列 3 行，均无卡片停在 loading。
