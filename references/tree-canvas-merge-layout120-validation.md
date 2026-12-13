# 门树拓展画布与合并分析紧凑布局 1.20.0

## 门树“拓展画布”

仅上下走向（`top-down`）显示`#tree-canvas`。判断依据是当前缩放下的完整树高度：

```text
needed = ceil(layout.height * scale + 2)
```

`needed > viewport.clientHeight`时按钮启用，并提示目标像素；点击把`tree-viewport`的内联CSS高度设为`needed`，整棵树（含布局上下24px留白）一次显示，内部纵向`scrollHeight == clientHeight`。再点“收起画布”移除内联高度，恢复CSS `clamp(...)`高度。展开时保持当前`scale`和顶部/左侧滚动位置；缩放变化后重算高度，缩小到低于原视口高度时自动撤销内联高度。

状态为可选全局`state.ui.treeCanvasExpanded`；缺失按`false`，随草稿与完整HTML保存。`left-right`隐藏按钮且不设内联高度。按钮带`aria-controls="tree-viewport"`、动态`aria-pressed`和禁用原因提示。不改树布局、相机`fit/focus`、0.1–2.5缩放范围、事件坐标、门几何、计数、统计、显示视图ID或门树PNG导出。

两个交互约束：

- 展开时在`body`加`tree-canvas-expanded`，`.plot-toolbar`由`position:sticky`改为`static`。长画布滚动时圈门/选择工具条随页面移出，不再冻结在门树卡片上方。收起、切到`left-right`或卸载树时移除类。
- 展开后视口高度等于整树高度，纵向没有内部滚动余量；此时空白处按住拖动或方向键按页面滚动处理（`window.scrollTo/scrollBy`），横向仍有溢出时同时平移相机。未展开时保持原相机平移。`viewport.dataset.canvasExpanded`只在展开时为`true`。

当整树在当前缩放下本已放进视口时按钮禁用；此时点击没有可拓展的纵向范围，提示“当前画布已覆盖全部纵向范围”。因此需先放大（滑杆/`+`/滚轮），再拓展画布。

## 合并分析紧凑图与三栏布局

- 图表`.merge-analysis-chart`保持1:1，宽高封顶为`--merge-plot-size: clamp(360px, 46vh, 520px)`并水平居中；画布与overlay仍绝对铺满图表区域，DPR分辨率按`getBoundingClientRect`重算。导出尺寸仍由`FacsMergeFigure.exportSize`单独决定（默认1200px），不受屏幕尺寸影响。
- `.merge-workspace`使用命名区域`figure/sidebar/results`：
  - `<760px`：单栏，图表 → 输入/显示/导出 → 结果；
  - `≥760px`：两栏`figure | sidebar`，结果整行在下方；
  - `≥1180px`：三栏`figure(320–520px) | sidebar(300–360px) | results(1fr)`。
- `figure`含门工具、图和图例；`sidebar`含共享输入与行、显示、所选局部门、导出；新增`.merge-results`含逐样本比例、高级与详细结果、数据范围/兼容性说明。
- 仅DOM容器与CSS变化；`FacsMergeAnalysis`快照、局部门、比例、CSV、PNG/SVG导出、指针命中和undo行为不变。

## 验证

- Node专项：`check_html_tree_orientation119.cjs` 9/9（新增上下走向拓展/收起、左右走向隐藏、HTML重开标志保持）；`check_html_merge_controller114.cjs` 15/15（新增三栏区域归属与紧凑图CSS变量断言）；`check_html_merge_analysis.cjs` 51项、`check_html_merge_figure114.cjs` 23项、`check_html_merge_quadrant115.cjs` 12项保持通过。
- 浏览器实测（1280×720，8门上下走向示例）：10%适应时按钮禁用；滑杆到100%后启用；点击后视口高度2792px、`scrollHeight`2790、`clientHeight`2790（无内部纵向滚动），页面总高3656px，按钮变为“收起画布”、`aria-pressed=true`。合并示例在1920×1080下计算样式为三栏，图表约520px；1280×720下为单栏、图表360px。
- 浏览器复核交互修正（1280×900）：展开后`body.tree-canvas-expanded`存在，`.plot-toolbar`计算样式`position:static`，滚动到门树中部时工具条不再覆盖卡片；在画布空白处向上拖动200px，`window.scrollY`由895.5变为1095.5，页面随拖动滚动；点“收起画布”后内联高度、状态类和`data-canvas-expanded`均清除，按钮恢复“拓展画布”。
- 定向pytest：`test_html_tree_orientation119`、`test_html_tree_camera113`、`test_html_merge_analysis`、`test_html_merge_controller114`、`test_html_merge_figure114`、`test_html_merge_quadrant115`、`test_html_groups_ui`共7项通过（13.9 s）。
- 完整回归：616 passed、8 failed、1 skipped（578.36 s）。失败集合在拓展画布初版与工具栏/拖动修正后两次运行中完全相同：`test_html_contract15[right-list.multi-click-statistics-only]`、`test_html_features_ui`、`test_html_integration16[population.tree-list-drag-and-history-route-display]`、`test_html_integration19[parent.multi-stat-selection-never-reassigns-active-display]`、`test_html_integration19[highlight.subset-toggles-do-not-leak-to-ordinary-panel]`、`test_html_panel110`、`test_html_panel111`、`test_html_workspace_remove_group`。这些集中在1.19.9既有的多图单击/面板事务/分组删除路径；用去掉本次门树改动的报告副本复跑，`integration16`多图单击与两条`integration19`仍失败。本次未修改这些路径。

## 示例

- `out/tree_canvas_demo.html`（任务目录内）：8个门的上下走向长链，打开圈门树后把缩放调到100%，点“拓展画布”。
- `out/merge_layout_demo.html`：4个样本的合并分析，直接显示紧凑图与分栏布局。
- `out/HEK_report.html`：原常用 HEK 示例重建（12来源、120,419全量内嵌事件、补偿none、无测试门）。
- `out/immune_report.html`：原常用脾脏示例重建（2来源、各固定抽取100,000、共200,000内嵌／5,000,000原始、补偿none、无测试门）。
- 旧HTML须重新生成才包含1.20.2资源。
