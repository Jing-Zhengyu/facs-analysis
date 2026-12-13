# 1.32.0 工作台统计绘图与组间比较验证

## 需求

离线工作台需要在不依赖 Python、网络或 CDN 的前提下，跨工作区分组汇总一个群体/指标，并完成常见的组间比较。用户明确要求“离线工作台可以独立工作”，因此本版把描述统计、检验、p 值、BH 校正和图表全部放在浏览器端。

## 输入事实（实现前核对）

- `assets/report/engine.js` 的 `summary()` 已按 gate/channel 返回 `counts` 与 `statistics`；`app.js` 的 `call('summary', …)` 可直接复用。
- `workspace.js` 的 `WS.entries(state, meta, groupId)`、`activeGroup`，以及 `app.js` 的 `planForEntry`、`statSpace`、`tableSourceScope` 可复用。
- 工作台原先没有柱/饼图代码，也没有组间检验；`scipy` 只在 Python 侧。
- 现有 `statistics.csv` / `workspace-analyze` 全事件路径保持不变。

## 实现

新增 `assets/report/stats.js`（纯函数，无 DOM/网络）：

- Mann-Whitney U：无并列且每组 ≤20 用精确 DP；否则带并列校正的正态近似（含连续性校正）。
- Wilcoxon 符号秩：无并列且非零差值 ≤25 用精确 DP；否则带并列校正的正态近似（与 scipy 默认 `correction=False` 一致）。
- Welch t、配对 t：t 分布，正则化不完全 beta。
- Kruskal-Wallis：卡方近似，带并列校正；ε² 效应量。
- BH：Benjamini-Hochberg 校正。
- `describe`：n、mean、median、SD、SEM、P25/P75、IQR、min/max。
- `model`：条件聚合、同源副本去重、跨条件冲突排除、配对校验、n<3、门定义/强度空间/抽样提示、检验选择与 BH。
- `svg`：柱+个体点或点图、中位数/均值、IQR/SD/SEM 误差条、两组显著性括号、可访问 `<title>/<desc>` 与转义。

新增 `统计绘图` 抽屉标签：

- `assets/report/template.html`：新增 `data-tab="stats"` 与 `facs-stats` 脚本块。
- `assets/report/app.js`：
  - `state.ui.statsOptions` / `state.ui.statsDesign` 默认值；随草稿和另存 HTML 保存。
  - `statsRows()` 遍历全部分组，使用各条目的普通组/逐样本方案调用 `summary`，带缓存与 `yieldUI`。
  - `renderStats()` / `paintStats()`：工具栏、SVG 图、条件汇总、检验结果、逐样本表；条件/配对/排除可编辑并支持撤销。
  - `exportStatsValuesCsv()`、`exportStatsTestsCsv()`、`exportStatsFigure()`。
  - `renderDrawer()` 增加 stats 分支，并在任何 tab 分支之前同步 ARIA 选中态。
- `assets/report/report.css`：统计绘图工具栏、图表、可聚焦滚动表格、粘性表头、窄屏容器查询；tab 栏改为单行横向滚动。
- `scripts/html_report.py`：`ASSET_FILES` 增加 `STATS`；`SHELL_SCHEMA` 2→3；空白 shell 写入默认统计选项。
- `tests/facs15_contract_harness.cjs`：资源映射增加 `STATS`。
- `tests/test_html_packing.py`：脚本顺序增加 `facs-stats`。

## 验证

### 数值对拍

`tests/test_html_stats.py` 在 Node 中运行真实 `stats.js`，用 `scipy.stats` 生成期望值：

- Mann-Whitney 精确/并列/不等 n/随机 6 组；
- Wilcoxon 精确/并列/含 0 差值/随机 4 组；
- Kruskal-Wallis 3/4 组与并列；
- Welch t、配对 t；
- BH 与 `scipy.stats.false_discovery_control`；
- 模型去重、跨条件冲突、n<3、SVG 可访问性与转义。

结果：`tests/test_html_stats.py` **10 passed**。

### 工作台契约

`tests/check_html_stats.cjs` 使用真实 app、worker、stats 模块与内存 DOM：

- 统计绘图标签渲染图/条件汇总/检验/逐样本表；
- 条件编辑持久化并重组条件；
- 排除后 n<3 抑制检验；
- 同源副本去重、跨条件同源冲突排除；
- 配对完整时显示 Wilcoxon；
- 数据 CSV、检验 CSV、SVG 导出；
- 条件/选项随另存 HTML 保存；
- 旧报告缺少统计 UI 状态时使用默认值。

结果：`FACS stats contracts: 12/12 passed`；其中包含“统计绘图/合并绘图”标签文案、点击后 `is-data-view` 接管主区域、离开后恢复正常面板、默认当前组样本、分组输入合并重复和 x 轴分组，以及多指标分图/同图切换。

### 完整回归

```
./.venv/Scripts/python.exe -I -B -m pytest tests -q \
  --basetemp=<task>/tmp/pytest-full2 -o cache_dir=<task>/tmp/cache-full2
```

结果：**405 passed, 1 skipped in 162.25 s**（skip 为既有的 Windows 符号链接权限限制）。基线 394 passed、1 skipped，本版新增 11 项（统计 10 项 + 分组标签 1 项）。

`check_html_contract15.cjs` 单独运行仍为 59/60；唯一失败是既有的 `import.saved-html-retains-new-source-and-event-block`，需要 pytest wrapper 提供 `--import-fcs`，完整 pytest 中通过。

### 构建与视觉核对

- `facs.py shell --rebuild` 重建 `assets/workbench.html` 与 `assets/workbench.json`；本版最终 `asset_digest` 为 `f3ab7768c79bac178c77bb22ea29df1dfff3b2fc541ac024fd068d5b8b2ecfe5`。
- 用合成 6 样本/2 分组预览在 Chrome 核对：
  - 桌面 2560 CSS px：统计绘图使用与合并绘图相同的白色卡片、边框和内边距；宽屏为左大图、右参数，条件汇总与组间检验在下方并排，逐样本表整行在底部；Median 柱+点图、p=0.7、表格与编辑均正常。
  - 图表不再嵌套第二层边框，白色卡片内只保留坐标轴和图表本身。
  - 默认范围“当前组样本”：x 轴为活动分组内的样本；底部“分组”列给重复样本填相同名称后，x 轴按该名称合并为一个柱/点组，未填分组的样本各自成柱；本范围不做组间检验。
  - 图型切换：柱+点、点图、箱线图（Q1–Q3/1.5×IQR/中位线）和小提琴图（核密度/中位线）均可用；箱线图和小提琴图隐藏中心/误差控件。
  - 多指标：勾选两个指标后默认“分图”显示两张独立图；切换“同图”后柱/点按指标分组，百分比+强度混合量纲按各指标 0–100 归一化并写明；箱线图/小提琴图自动保持分图。
  - 全为正的数据纵轴从 0 开始，不再出现负刻度；含负值时才保留跨 0 范围。
  - `%父门` 轴固定 0–100%；切换到点图后不画柱；标题不再为比例指标附带通道名。
  - 移动端 390×844 仿真：工具栏两列换行、tab 单行横向滚动、表格可横向滚动，图仍可读。
  - 合并绘图：点击标签后同样接管主区域；“高级与详细结果”“数据范围与兼容性说明”改为常展开静态区域，与上方比例区有分隔线/额外间距；输入列与结果列列间距加大、输入列收窄。
  - 无外部网络请求、无 CDN。

## 已知边界

- 检验在浏览器内完成，只代表报告内嵌事件；`max-events` 抽样时页面标 `*` 并提示为抽样估计。需要原始全事件确认仍用 `workspace-analyze`。
- 条件默认取分组名；分组若代表不同门策略，页面会因门定义签名不一致给出警告，但不会自动阻止。
- 同源副本去重与跨条件冲突排除是保护性规则；用户仍应确认实验设计。
- 精确分支仅在无并列且样本量较小时启用；其余显示 `渐近（并列校正）` 或 `卡方近似`，不把近似写成精确。
- BH 只校正当前一次两两集合；反复换指标/群体属于探索性分析。
- 本版不做多群体小多图/热图、饼图、UMAP/subset 分支比较、Friedman、混合模型或正态性检验。
- 不修改 `engine.js`/`worker.js`，现有门/统计数值不变。

## 版本

1.32.0；`scripts/facs_version.py`、`SKILL.md`、`README.md`、`references/html-workbench.md` 同步；内置空白工作台已重建。
