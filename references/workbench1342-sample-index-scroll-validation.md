# 1.34.2 样本栏编号标签固定与名称滚动验证

## 改动

- `assets/report/app.js` 新增 `sampleRailNameMarkup()`：有数字前缀时，`.entry-index` 编号标签放在滚动区外，只有名称文本进入 `.sample-name-scroll > .sample-name-text`；无数字前缀时整段名称仍放在滚动区内。
- `assets/report/report.css`：`.sample-row .sample-name` 改为 flex 行，编号 `.entry-index` 设 `flex: none` 固定在左侧；`.sample-name-scroll` 负责 `min-inline-size: 0; overflow: hidden; container-type: inline-size`，动画仍只作用于 `.sample-name-text`，`100cqw` 变为扣除编号后的可用宽度。

## 验证

- `check_html_shell.cjs --case=sample-rail` 新增并通过 `workbench.sample-rail-keeps-index-chip-outside-name-scroll`：编号为 `006`、滚动区内不含 `.entry-index`、`.sample-name-text` 只含名称文本；CSS 中 `container-type: inline-size` 位于 `.sample-name-scroll`。
- 真实 Chrome 报告（长文件名 `006_20261127-R2-E38-D4-SKJ_Experiment_GE.fcs`）：
  - 编号标签 `chipLeft` 在 2.2 秒动画期间始终为 `28px`；
  - 名称文本 `transform` 从 `translateX(-127.68px)` 变化到 `translateX(-103.18px)`，只有名称在滚动；
  - 滚动区宽 `165.17px`、名称文本宽 `292.85px`，`scroller.contains(chip) === false`；
  - 截图中编号标签保持可见，名称在右侧省略于滚动区内。
- 完整回归：`pytest tests` 共 **409 passed in 180.73s**（0 failed / 0 skipped）。
- 内置工作台重建（1.34.2）：`asset_digest = 746fee7f04a6682f2a5aea915ee4caf49b758be870df3f019a0949011322dcde`，版本徽标 `v1.34.2`。
- 版本同步：`scripts/facs_version.py`、`SKILL.md`、`README.md` 更新为 1.34.2。
