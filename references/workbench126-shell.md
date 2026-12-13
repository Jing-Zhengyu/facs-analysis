# 内置空白工作台 1.26.0

## 1. 目的与入口

用户说“打开工作台”、没有给 FCS 时，不现场拼 HTML，也不让用户等一批数据：把 skill 里预置的空白工作台复制成新文件。

```powershell
& $py -I -B "$skill/scripts/facs.py" shell --out '<任务目录>/facs-workbench.html'
```

`shell` 是 `workbench` 的别名。产物是同一套离线应用（CSS/JS/umap-js 全部内联），但没有样本、没有事件块、没有网络请求，约 1.47 MB，双击即可打开。

`facs.py shell` 只依赖标准库：`facs_core`/`workspace_batch` 在 `main()` 解析参数后按命令延迟导入，`html_report` 的 `numpy`/`facs_core` 延迟到 `export_html`/`pack_columns`，版本号由只含标准库的 `scripts/facs_version.py` 提供，依赖版本用 `importlib.metadata` 读取。因此刚安装、还没建 `.venv` 时，`python -I -B scripts/facs.py shell ...` 也能直接复制空白工作台；`html`/`analyze`/`wsp-*` 仍需要完整环境。

## 2. 内置副本与摘要

- `assets/workbench.html`：预置的空白工作台，作为每次复制的源文件；复制过程不修改它。
- `assets/workbench.json`：`{asset_digest, title, bytes}`，用于判断内置副本是否仍与当前 assets 一致。
- `asset_digest` 是 `template.html`、`report.css`、全部 `*.js`、`vendor/*` 与许可文本的 SHA256（按键名排序后逐段喂入），并混入 `SHELL_SCHEMA` 常量；任意前端文件改动都会让摘要变化，改动空白页的 meta/state 或打包逻辑时需递增 `SHELL_SCHEMA`。
- `shell` 运行时先比对摘要：一致则读取内置副本（`source: "bundled"`）；不一致或缺失则按当前 assets 重建、写回内置副本并同时写出（`source: "rebuilt+bundled"`）。`--rebuild` 强制走重建分支，仅维护时使用。
- 输出路径存在时拒绝覆盖（`Refusing to overwrite output`），与 `html` 一致。

当前构建：`1,587,818` 字节，`asset_digest 0fe6c1c7d5b1f6d359f7507effcc47ddca0a5e92b71cbd5efb0f43dc76bbd9ee`。

## 3. 副本行为：普通工作台

复制出的文件**不是只读页**。它和 `html` 导出的报告使用同一套控制器，只是 `meta.samples` 为空：

- **每次复制写入新的 `report_id`**：只替换文档里的 `facs-meta` 块（同时更新 `created_utc` 和标题），其余字节沿用内置副本。因此同一浏览器打开多份副本时，`facs-draft-<report_id>` 草稿键不会互相覆盖。
- **草稿正常**：`persist()` 与普通报告一样写 `localStorage`；重新打开副本可恢复自己的草稿。
- **保存正常**：任何“保存 / 导出”都照常工作；没有数据时另存得到的仍是空白工作台，有数据时得到带事件的新文件。
- **空白页引导**：`installBlankWorkspaceHints()` 在没有内嵌来源时把空工作区文案改为“点击左侧‘导入 FCS’，或把 FCS 文件/文件夹拖入页面”，并隐藏没有意义的“恢复内嵌样本”按钮。有样本的报告不受影响。
- **不显示预置空分组**：`workspace.init()` 在没有任何来源时创建的内部组带 `blank: true`；`renderSamples()` 跳过它，顶部“分组 / 样本”标签留空。第一次导入或手动“新增分组”时 `addGroup()` 认领这个占位组：清除 `blank`、写入分组名与 plan，因此不会残留一个空组，也不会出现两个组。带样本的报告没有该标记，行为不变。
- **浏览器导入**：页面里“导入 FCS”或拖入文件，解析、校验、注册都走原有控制器，导入后另存会带上新增事件块。

## 4. 实际验证

- `pytest tests/test_html_shell.py`：**7 passed**（5.2 s，本机 Python 3.13 / pytest 9.2）。覆盖：构建产物无 `@@TOKEN@@`/无 `events-`/无只读标记、内置副本摘要与 assets 一致、两次复制都走 `bundled` 且 `report_id` 不同、只替换 meta 块使正文与内置副本一致、覆盖拒绝、自定义标题不写回内置副本、Node 契约、`-I -S`（无 site-packages，numpy 不可导入）下仍能导出空白工作台。
- `node tests/check_html_shell.cjs assets/report`：**6/6 passed**。覆盖：无数据启动与导入引导、无数据另存可得空白副本并重新打开、带数据另存保留事件块、真实控制器导入 FCS → 确认 → 另存后新文件含事件块且能重新打开。
- 旧完整回归（只读版本）：644 collected，**635 passed、8 failed、1 skipped**，657.17 s；该记录仅作历史基线。失败集合与 1.25.0 记录的 8 项完全相同（多图统计单击、features_ui、integration16 群体导航、integration19 两项、panel110/111、workspace_remove_group），无新增失败。把只读逻辑去掉后，改动只剩空白页文案和 meta 复制，未再跑全量；`tests/test_html_contract15.py` 定向为 21 passed、1 failed（既有 `right-list.multi-click-statistics-only`）。
- 空白页提示只在 `meta.samples` 为空时生效；带样本报告的渲染路径不变。
- 当前精简后集合（11 个 Python 模块）：344 collected；最终运行 342 passed、1 failed、1 skipped（90.2 s）；唯一失败为既有 `right-list.multi-click-statistics-only`。
- 拖入导入修复：`collectDrop` 在第一个 await 之前同步取出全部 `webkitGetAsEntry()`/`getAsFile()`（浏览器在 drop 处理函数返回后会使 DataTransferItem 失效，原先只保留第一个文件）；删除“悬停超过 1.5 s 的拖放视为过期”的判断；目标高亮由 `elementFromPoint` 判定。用真实 Chrome（无头，CDP `Input.dispatchDragEvent` 携带真实文件路径）验证：2 个文件悬停 3 s、3 个文件悬停 2 s、1 个文件悬停 8 s 均导入成功，前缀 `001_`/`002_`/`003_`；旧构建复现“只留 1 个”和“悬停 3 s 无弹窗”。

## 5. 边界

- 未做真实浏览器 `file://` 双击、拖拽导入与下载往返实测；Node 契约只证明控制器行为与保存字符串，不证明浏览器文件打开或布局。
- 复制是字节级复制加 meta 重写，不校验用户后续用系统工具修改过的内置副本；摘要只比较 assets 与清单。
- `shell` 不能替代带数据的 `html` 报告，空白副本也不能当作已经完成的分析。

- 拖入补充修复：①带空格的真实文件名（如 `HEK CRISPR A_AH_001.fcs`）经 `entry.file()` 会在 Chrome 报 `EncodingError`（“A URI supplied to the API was malformed…”），现对普通文件直接用同步 `getAsFile()`，仅文件夹才走 entry 遍历；②分析条目被全部移除后原数据仍保留，再拖入同一文件原先按“重复来源”静默跳过，现重新挂回为新条目，仍有条目引用的才算重复。真实 Chrome 原生拖放验证：三份 HEK FCS 导入为 `001_`~`003_`；删除一个条目后重新拖入同批文件，仅被删的一份挂回，另两份提示跳过。
- 清空工作台时的分组：删除某分组的全部样品会连同分组一起删除；删到工作台完全为空时保留的那一个分组标记为隐藏占位（`blank`），侧栏不再显示空分组，下次导入或“新增分组”直接复用。
- 1.26.2 批量缩略图：`.tile-caption` 只放完整样品名（单行省略仅在极窄时生效），分组与门在批量页右上角 `.batch-scope` 只显示一次，`.tile-count` 在左下角显示 `N=…`；非 root 门会附带百分比。`collectDrop` 在 `getAsFile()` 返回的 File 大小不可靠时回退到 `entry.file()`。
- 1.26.3 拖动提示：`createController` 在复制型拖放开始（`data-plot-source` → `PLOT_MIME`）时给 `#comparison-board` 加 `plot-drop-active`，`dragover` 时给指针所在 `.board-panel-body` 加 `plot-drop-hover`；CSS 用 `::after` 在画布上方叠加淡粉色半透明底与虚线描边，`pointer-events:none` 不影响放。放下、`dragend`、离开面板时清除。
- 1.26.3 范围门：一维门的显示高度改由 `state.ui.rangeRails[gateId]` 决定（默认贴近顶部），选中或在拖动时画两条贯穿上下的虚线；拖动同时更新 X 范围与标记高度。
- 生成报告时 `html_ui.autoFillSubplots` 从 meta 与方案里剥离：旧方案固定为 false 会把新报告的“自动填充子图”压成关闭。应用内该开关默认开，状态存于 `state.ui`，在各种布局之间与保存/草稿中保留。
- 多图局部重绘：`render()` 只在面板配置、序号、活动标记或全局 `paintVersion` 变化时重建并重绘该面板；其余面板保留原画布与其位图。`boardPaintVersion` 在 `commit()`、撤销/重做、主题或配色变化时自增，保证门、数据、主题变化仍整板重绘。切换活动图、上一个/下一个样品、返回上一级时其余图不再闪烁。
- Delete 快捷键：`dispatchDelete` 按最近一次 `pointerdown` 的目标判断（焦点在 body 时用记录的指针目标），顺序为样本列表 → 门树缩略图 `[data-node]` → 门树行/浮层 → UMAP → 子图；点缩略图或群体层级删除对应门，点子图清空该子图，均可撤销。输入框、下拉框与打开的对话框内不触发。
- 圈门树缩略图单击：`.tree-preview-button` 同时是 `draggable` 时，鼠标按下后移动约 5–8 px 就会启动原生拖放，浏览器随后不再派发 click，表现为“第一下点不到、第二下才行”。已去掉缩略图的 `draggable`（标题行与右侧群体行仍可拖到图位），并把拖动后抑制点击的指针阈值从 6 px 提到 16 px。
- 批量缩略图去掉 `N=…` 角标（会压住坐标轴标签），计数仍以门列表形式显示。
- 图位拖放高亮再调淡：未悬停格仅极浅粉虚线，悬停格用较深粉实线，明暗差清楚。
- 组图画布（`.layout-canvas`）在拖入群体/统计时加极淡青绿色底与青绿虚线，`dragend` 或离开时清除。
- 组图画布高亮改为随拖放开始：`document` 捕获 `dragstart` 且类型为群体/统计时即给 `.layout-canvas` 加 `is-drop-active`，不再要求指针悬停；`dragend`/放下清除。
- 圈门树默认排列改为从左到右（`normalizeTreeOrientation` 缺省）。相机新增 `centerY`，左到右模式下内容短于视口时垂直居中；`wheelZoom:false` 关闭圈门树滚轮缩放（滚轮回归普通滚动）。
- 生成报告时同时剥离 `html_ui.treeOrientation`：旧方案里固定 `top-down` 会把新报告压回从上到下；现在按应用默认（从左到右）打开。
- 多图面板的圈门百分比：`renderBoardPlot` 现在对每张面板画布传 `labels:true`（字号随面板宽度 10–15px），非活动面板也显示门上的百分比，不再只有活动图有。
- 组图拖入修复：①高亮改在 `dragstart` 的冒泡阶段读取 `dataTransfer.types`（捕获阶段源还没写入数据，之前因此不亮），并延迟一拍复查；②拖放监听从 `.layout-canvas` 扩到整块 `.layout-editor`，落在画布边缘或右侧选项区也能放下；③接受 `application/x-facs-plot+json`（门树缩略图/标题拖动）。原生 CDP 拖放验证：不悬停即亮，落下后生成“添加群体图”。
- 组图拖放范围扩到整块 `.layout-editor`（画布、右侧选项区、工具栏旁空白都算），不再只认 `.layout-canvas`；`dragover` 同样按编辑面板判断。原生拖放验证：落在画布和落在右侧选项区都能生成“添加群体图”。
- 组图拖放只在画布范围内生效（`.layout-canvas`），右侧选项区不接受拖入；高亮仍从拖动开始就显示在画布上。
- 圈门树移除“展开”按钮及其处理器（保留单节点折叠）；`.tree-viewport` 改为 `overflow:auto;scrollbar-gutter:stable`，放大到内容超出视口时出现与组图画布一致的滚动条，可拖动/滚轮滚动。
- 删除群体后：引用该群体的比较面板在绘制失败时自动清空（等同对该格按 Delete），不再停在“此图已失效”；仅匹配缺门错误，瞬时加载错误仍保留并等待刷新。
- 空白图位激活时保留门工具按钮可用；`clearPanels` 新增批量清空 API。
- 切换图位返回时不再恢复上次选中的门（回到该图的群体层级）；点击图内坐标区外的空白处即可取消门的选中。
- 空白处取消选中改为清除到“无选中”（`state.ui.selected=null`），不再回落到父群体；任何工具下都生效。空白图位激活时选择工具只记录当前工具，不再被忽略，工具因此在子图之间保持。
- 样品拖到图位：同组时复刻当前活动子图的视角换样本；跨组时用该组 `group.view` 记录的最近群体/坐标（`panelSampleConfig`）。拖动经过图位时 `.sample-panel-drop` 高亮。
- 坐标轴/图形类型变化后调用 `rememberPopulationView()`：把当前视图写回 `state.ui.views`、`gateViews` 与 `populationViews` 主视图，并重绘门树缩略图；各已放置子图保持自己的坐标轴不变。跨组下拉也优先进入该组最近群体。
- 群体视图固化：`populationViewLocked` 判定该群体已有下级（子门/附件）时，改坐标轴不再改写其既有展示，而是经 `PV.ensure` 新建一个派生展示并设为当前；`pruneTransientDisplays` 删除既非主展示、也未被任何子图（`panel.ui.activeViewId`）或子级引用的派生展示，相当于自动删除。

- 派生展示的创建顺序修正：改坐标轴时 `PV.ensure` 新建的展示尚未被任何子图引用，之前的整理会把它当成“无窗口”的派生展示在同一次调用里删掉，`state.ui.activeViewId` 还会指向一个不存在的展示——门树里因此始终看不到新门。现在先登记 `activeViewId`、把新展示作为保留项再整理；真实 Chrome 验证：有下级的 GateA 改 X 轴后门树出现“GateA · 坐标视图”，原 GateA 卡片坐标不变，再改一次只替换这一张。
- 派生展示的清理时机扩到图位：`clear-panel`/`clear-panels`/`swap-panels`/`drop-panel`/换样品后延迟整理一次，只保留主展示、被子图 `ui.activeViewId` 引用、被下级引用或正被主视图显示的展示；主视图判定改用 `currentView()` 轴签名，空白图位不再算“正在显示”。真实 Chrome 验证：四宫格把派生视图放入 P2 后清空 P1 仍在，清空 P2 后门树里消失。
- 根群体的派生展示：`PV.project` 之前只输出被子级引用的非主 root 展示，改坐标轴生成的新 root 展示在门树里不可见；现在同样输出，`全部事件` 处于固化状态时改轴会得到“全部事件 · 坐标视图”。

- 派生展示与“群体”列表联动：列表用 `state.ui.statViewId` 决定高亮哪一行，新建派生展示时同时写入 `statViewId` 并调用 `treeRows()`，列表立刻多出“门名 · 坐标轴”一行且选中状态切过去；清理时若 `statViewId` 指向已删除的展示则清空，`prunePopulationDisplays()` 的调用点（图位清空/替换/换样品、进入/返回群体、列表选门）都会重绘列表，不再需要先切到别的子图才更新。
- 进入/返回群体与列表选门前先 `syncPanel()` 再整理：单图模式下主面板的 `ui.activeViewId` 要到 `persist()` 里的 `syncPanel` 才更新，先整理会因这个旧引用把刚离开的派生展示留下来。
