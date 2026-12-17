# 1.34.0 数据来源按钮与采集元数据对话框验证

> 本记录为 1.34.0 中间状态；样本卡片布局已在 1.34.1 改为主从列表，见 [1.34.1 验证](workbench1341-metadata-layout-validation.md)。

## 改动

- 顶部 `数据来源`（`#source-info`）与吸顶工具条镜像 `#dock-source-info` 使用带边框的 `.source-trigger` 按钮样式，颜色、边框、背景与 `补偿设置` 一致，`cursor: pointer`，悬停高亮。
- `数据来源` 对话框标题改为“数据来源与采集元数据”，重排为：
  - 顶部摘要卡：样本数、内嵌/原始事件、抽样、当前补偿、数据状态、强度空间、生成时间；
  - 约定说明与告警/失败；
  - 每个样本一张折叠卡片：仪器与配置、采集日期/起止时间、时间步长、采集软件、操作者、实验名、样本/管、阈值、设置、数据格式、文件大小、路径、SHA-256、内嵌补偿矩阵、抽样信息；
  - 激光器参数（名称/延迟/ASF）；
  - 通道表：通道（含 dtype/位宽）、标记、电压、增益、量程、PnE 刻度、滤光片；
  - 原始元数据 JSON（含 acquisition/spillover/labels/channels）。
- Python `_acquisition_metadata` 与浏览器 `fcs-parser.js` 同步保留新增采集字段：`cytometerConfig`、`creator`、`operator`、`experiment`、`tube`、`threshold`、`settings`、`lasers`，以及每通道的 `pnb`、`pnf`、`filterCenterNm`。旧报告缺少这些字段时对话框正常降级。
- 设置里的“门填充强度”更名为“门阴影不透明度”，提示文字改为“所有普通门的阴影按此不透明度常显；0% 关闭；象限门不填充，排除门用斜线。”

## 验证

- 定向 pytest：`tests/test_html_shell.py`、`tests/test_html_packing.py`、`tests/test_fcs_import.py` 共 **139 passed**（包含新增的来源对话框、按钮样式、设置标签与浏览器解析采集字段测试）。
- 完整回归：`pytest tests` 共 **407 passed in 175.98s**（0 failed / 0 skipped）。
- 真实浏览器（Chrome DevTools，1440×900）打开由真实 LSRFortessa FCS 生成的报告：
  - `#source-info` 计算样式：`border 1px solid rgb(214,223,230)`、白底、`color rgb(32,51,63)`、`cursor: pointer`、高度 34px；
  - 对话框宽度 960px，摘要卡 4 列 + 3 列，样本事实 4 列；仪器 `LSRFortessa · 20220908-x20-3B 3R 4YG 6V 2UV`、采集软件、操作者、5 个激光器参数、12 通道电压（251/270/457/480/499/520/603…）全部显示；
  - 设置对话框标签显示“门阴影不透明度 6%”。
- 内置工作台重建（1.34.0）：`asset_digest = 5125cf49b8c66847e27d891ca9a151034b15437c3fa247239b05274e2bc18e28`，版本徽标 `v1.34.0`。
- 版本：`scripts/facs_version.py`、`SKILL.md`、`README.md` 同步为 1.34.0；`tests/check_html_shell.cjs` 与 `tests/test_fcs_import.py` 新增对应契约测试。
