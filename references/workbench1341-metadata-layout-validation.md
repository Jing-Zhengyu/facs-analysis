# 1.34.1 数据来源对话框样本切换与采集时间验证

## 改动

- 数据来源对话框的样本区改为左右布局：左侧为可滚动的样本列表（编号、文件名、事件数、仪器），右侧为当前所选样本的详情；点击左侧即刻切换，不再把多个样本依次展开堆叠。窄屏（≤720px）下样本列表转为横向滚动。
- “采集时间”合并日期与起止时间，并把 FCS 常见日期格式（`02-AUG-2019`、`24-APR-2024`）规范为 `YYYY-MM-DD`，例如 `2019-08-02 13:29:18 – 13:29:28`；不再单独重复显示“采集日期”一行。
- 对话框宽度调整为 `min(1080px, calc(100vw - 32px))`，为左侧样本列表留出空间。

## 验证

- 定向测试：`check_html_shell.cjs --case=source-info` 与 `--case=source-dialog` 均通过；新增 `workbench.source-dialog-switches-samples-without-stacking-cards` 验证 3 个样本只有 1 个详情面板、点击第 2 个样本后详情与 `aria-pressed` 同步切换；日期断言为 `2019-08-02 12:46:50 – 12:47:27`。
- Chrome 实测 8 样本报告：左侧 8 个样本条目、右侧单个详情；点击第 6 个样本后详情切换为 `006_preview_6.fcs` 并高亮对应条目；对话框宽 1080px。
- 完整回归：`pytest tests` 共 **409 passed in 208.30s**（0 failed / 0 skipped）。
- 真实 LSRFortessa 报告（`2024-04-24`）：采集时间显示 `2024-04-24 12:46:50 – 12:47:27`，不再有单独的“采集日期”行。
- 合并 GitHub main 的 1.34.0 离线工作台改动后重建（1.34.1）：`assets/workbench.html`、`assets/workbench-1.34.1.html` 与 `asset_digest = 7ef8b67a300e28305211c093ceab0801a84f33e5c29fab49abe6123e5bb660d9`；旧版 `workbench-1.34.0.html` 保留。`asset_digest = 7ef8b67a300e28305211c093ceab0801a84f33e5c29fab49abe6123e5bb660d9`，版本徽标 `v1.34.1`。
- 版本同步：`scripts/facs_version.py`、`SKILL.md`、`README.md` 更新为 1.34.1。
