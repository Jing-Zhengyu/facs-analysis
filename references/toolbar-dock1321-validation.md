# 1.31.21 工具栏停靠条验证记录

## 需求

主图上方有两行随页面滚走的控件：

1. 顶栏中部的“数据来源 / 补偿设置”。
2. 画布上方的“返回上一级 / 群体路径 / 全部事件 · N”与“分组 / 样本名 / 样本设置”两行。

圈门工具栏（`.plot-toolbar` 第一行 `#gate-tools`）在滚动时吸顶，但首行右侧到工具栏右缘是一大片空白。需求是：当这两行滚到吸顶工具栏后面看不见时，把它们的控件显示在这块空白里；滚回顶部时隐藏，不与原控件同时出现。

## 实现

- 模板 `assets/report/template.html`：在 `#gate-tools` 末尾增加 `#toolbar-dock`，内含三组：群体导航（`#dock-up-population`、`#dock-breadcrumbs`、`#dock-view-count`）、分组与样本（`#dock-group-label`、`#dock-sample-actions`）、数据来源与补偿（`#dock-source-info`、`#dock-comp-status`）。默认 `hidden`。
- 样式 `assets/report/report.css`：停靠条以 `margin-inline-start:auto` 右对齐在 `#gate-tools` 首行空位；放不下时随 `#gate-tools` 换行，不覆盖工具按钮。按钮压缩到 28px 高、12px 字号，分隔线沿用 `--line`；`补偿设置` 保留 `.badge` 边框与 `.comp-warning` 警示底色。
- 组间间隔与分组名（1.31.21 修正）：分隔线改为停靠条的真实子元素 `.toolbar-dock-divider`，两侧间距由停靠条 `--dock-gap: 20px` 统一给出，因此四处（两段 `|` 左右）完全一致。原先用组的 `border-inline-start` 时，分隔线左侧的间距来自 `#gate-tools [role="group"]` 的 3px `gap`，而右侧来自组内 `padding`，两者不相等；且 `.analysis-pane .plot-toolbar #gate-tools [role="group"]` 的 3px `gap` 会覆盖停靠条自身声明的间距，需要用同等特异性的选择器声明 `--dock-gap`。圈门工具栏原有的 `|` 同步改成两侧各 20px（`margin: 0 16px` 加行内 4px `gap`）。分组名去掉原来的 22em 硬上限，并取消停靠条的 `min-inline-size:0`——空间不足时整条换行而不是把分组名挤成几个字；分组名跨度只保留 4em 的最小可读宽度。
- 脚本 `assets/report/app.js` 的 `setupToolbarDock()`：
  - 可见性：`bar.top<=1 && bar.bottom>0 && row.bottom<=bar.top+1`，即工具栏确实吸顶、且 `.scope-bar` 已完全滚到工具栏上方；否则 `hidden`。
  - 同步：`MutationObserver` 观察 `#up-population`、`#sample-actions`、`#breadcrumbs`、`#view-count`、`#active-group-label`、`#comp-status`、`#source-info`，复制文本、innerHTML、`disabled`、`title`/`aria-*` 与 `comp-warning` 类。
  - 交互：停靠条不持有状态，点击一律驱动原控件（`#dock-* → #*`）；面包屑按钮按 `data-parent` / `data-subset-umap` 找到原按钮后点击。
  - 调度：`setTimeout` 合并（不用 `requestAnimationFrame`，后台标签页会暂停 rAF）；同时监听 `scroll`/`resize` 与 `.scope-bar` 的 `IntersectionObserver`。
  - 无障碍：停靠条出现时给 `.header-facts`、`.view-heading`、`.scope-bar` 加 `inert`，避免键盘与读屏同时遇到两份相同控件；程序化 `.click()` 不受影响（Chromium 实测），停靠条按钮仍能驱动原控件。
- 版本号 `1.31.21`（`scripts/facs_version.py`、`SKILL.md`、`README.md`），并重建内置空白工作台 `assets/workbench.html` 与 `assets/workbench.json`。

不改动：门、mask、统计、事件、补偿、变换、保存格式与导出。

## 测试

- 新增 Node 契约 `workbench.toolbar-dock-mirrors-the-scrolled-away-rows`（`tests/check_html_shell.cjs`）：停靠条存在且初始隐藏；`#dock-source-info` 打开真实“数据与分析约定”对话框；`#dock-sample-actions` 打开真实样本设置对话框。
- `pytest tests/test_html_shell.py tests/test_html_contract15.py -q`：47 passed（80.65 s）。
- 完整回归 `pytest tests -q`：361 passed、1 skipped、0 failed（114.83 s，exit 0；win32 / Python 3.13.2）；唯一跳过为既有 `test_workspace_batch.py` 的 Windows 符号链接权限限制。该套件内的 Node 契约包装以 X/Y/Z 合成 FCS 运行 `check_html_shell.cjs`，21/21 通过（含新增用例）。
- 手工用 3 通道合成 FCS 跑 `node tests/check_html_shell.cjs assets/report --import-fcs=<file>`：20/21 passed；唯一失败为既有夹具 `blank.import-lets-you-drop-channels` 要求 X/Y/Z panel，与本次改动无关。
- 浏览器（ZCode 内浏览器，Chromium）实测：
  - 1920×900、滚动 250 px：停靠条出现在 `#gate-tools` 首行右侧，x=1014–1580（工具栏右缘 1580），工具组右缘 815，同一行，`#gate-tools` 高 54 px，`.plot-toolbar` 高 108 px；`#dock-source-info`、`#dock-comp-status`、`#dock-sample-actions` 分别打开“数据与分析约定”“补偿设置”“样本设置”对话框；此时 `.header-facts`、`.view-heading`、`.scope-bar` 均带 `inert`。
  - 1280×800、滚动 260 px：停靠条宽 566 px 放不下，自动换到工具行下方（y=65，工具底 61），x=374–940，不遮挡按钮；`.plot-toolbar` 由 152 px 增至 180 px。
  - 1920×900、滚动 250 px、把分组名改为“导入 FCS 5号 / 001_Cas13d+adar+CD47-low-lenti+antibody”：分组名跨度 69 px 等于其 `scrollWidth`，整段完整显示（不再被 22em 上限截断）；停靠条四处相邻间距实测均为 20.0 px，圈门工具栏 `|` 两侧同为 20.0 px。
  - scrollTop=0：`hidden=true`，`inert` 全部移除。
  - 该环境后台标签页不派发滚动事件且暂停 rAF/IntersectionObserver，滚动的可见性切换通过派发 `scroll` 事件验证；逻辑依赖的 `scroll` 事件在常规浏览器中由滚轮/滚动条触发。

## 局限

- 停靠条只在吸顶工具栏可见时出现；滚过画布进入结果区后工具栏随 `.plot-region` 结束而离开，停靠条同时隐藏。
- 窄屏（空间不足）时停靠条换行，吸顶工具栏会比原来高 28 px 左右。
