# 1.31.66 样本编号唯一性与编号标签验证

日期：2026-11-27。范围：`assets/report/fcs-import.js`（编号起点）、`assets/report/app.js`（编号标签渲染）、`assets/report/plotboard.js`（图位标题接受标记）、`assets/report/report.css`（标签样式）、`assets/workbench.html` 重建；版本号三处同步。事件、门、统计、保存格式不变。

## 一、自动编号不再重复

**原因**：`stage.prefixStart` 在导入流程里默认写死为 `1`（`fcs-import.js`），只有整条文件名与已有条目完全相同时才顺延。于是第二批导入的第一个文件会拿 `001_`，与已有的 `001_旧文件` 只差后半段，形成两个 001。把样本移到新分组后编号不变，再往这个分组导入同样从 001 起，一样会撞号。

**改动**：新增 `nextPrefixStart(meta, state)`，取 `meta.samples` 与 `workspace.entries` 里所有 `^\d{3,}_` 前缀的最大值 +1，作为本批导入的起点；显式传入 `options.prefixStart` 时仍以调用方为准。

**实测**（Chrome，本地 1.31.66 报告，3 个样本 001–003）
- 再导入第 4 份 FCS：导入确认框列出 **`004_Specimen_004_OE2.fcs`**（修复前同一路径会得到 `001_Specimen_004_OE2.fcs`，与已有 001 撞号），确认后样本栏为 001/002/003/004。
- 把 002 移到新建的“分组B”后：`全部样本` = 001 / 003 / 004，`分组B` = 002，编号仍全局唯一。

## 二、编号与样本名分开展示

- `app.js` 新增 `entryNameMarkup()`：只匹配开头的 `^\d{3,}_`，输出 `<span class="entry-index">001</span><span class="entry-stem">Specimen_001_WT1</span>`；没有数字前缀的名字原样输出。
- 样本栏 `.sample-name-text` 使用该标记；图位标题经 `describePlotParts().sampleHtml` 传给 `plotboard.js`，`board-title-sample` 有 `sampleHtml` 时用 `innerHTML`（内容已转义），没有时仍用纯文本（既有宿主/契约测试不受影响）。
- `report.css` 新增 `.entry-index`：圆角 4px、主题色 12% 浅底、`font-size:.78em`、`tabular-nums`、左右 4px 内边距，与文件名之间 6px；活动样本行底色加深到 20%、字色改为主色；图位标题里缩到 `.72em`。
- 实测（1740×900）：样本栏编号块 10.92px、底色 `color(srgb 0 0.454902 0.65098 / 0.12)`，活动行为 0.2 且字色为主色；图位标题渲染为 `001` + `Specimen_001_WT1`。截图 `out/chip_samples_3x.png`、`out/chip_board_2x.png`、`out/chip_groups_2x.png`。
- 行按钮的可读名称变为“001 Specimen_001_WT1 20,000 事件 全量”，`title`/`aria-label` 仍带完整文件名（含 `.fcs`）。

## 三、自动化

- `node --check`：`app.js`、`fcs-import.js`、`plotboard.js` 通过。
- `assets/workbench.html` 用 `facs.py shell --rebuild` 重建（`assets/workbench.json` 同步）；1.31.67 的头像排版改动一并进入同一个 bundle。
- `pytest tests -q`：与 1.31.67 的最终完整回归同一次运行，**378 passed、1 skipped，exit 0，153.12 s**。1.31.66 期间单独跑过一次，只有 `test_bundled_shell_matches_current_assets` / `test_export_shell_copies_the_bundle_with_a_fresh_report_id` 因 bundle 落后于后续编辑而失败，重建后通过。

## 四、边界

- 编号跨分组唯一、不因移动而重排；删除高编号样本后不会回收已用过的号（下批接着最大号 +1），避免新旧样本撞号。
- “复制所选”产生的 `… 副本` 仍沿用原编号（同一样本是副本，不是新样本）；“再次导入已登记来源”（1.31.57）仍拿新编号。
- 没有数字前缀的名字不显示编号块；`001-2_…` 这类冲突变体也不显示（极少见）。
- 编号块沿用现有字号体系：样本栏 0.78em、图位标题 0.72em，未改动行高与布局。
