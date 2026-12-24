# 1.35.0 工作台导出、抓手平移与小屏桌面布局验证

日期：2026-12-23。范围：`assets/report/app.js`、`assets/report/layout-editor.js`、`assets/report/report.css`；版本号同步 `SKILL.md`、`README.md`、`scripts/facs_version.py`；`assets/workbench.html`、`assets/workbench-1.35.0.html`、`assets/workbench.json` 重建；`tests/check_html_shell.cjs` 新增回归用例。

## 问题与根因

1. **隐藏主图标签页无法导出图片**：切到「组图」「统计绘图」等抽屉标签后主 `#plot-canvas` 隐藏，`canvas.clientWidth/clientHeight` 为 0；`exportFigure()` 用 0×0 生成 SVG，PNG 阶段 `toBlob` 返回 null，提示「导出失败：无法编码 PNG」，SVG 导出也会得到 0 尺寸。
2. **版面放大后无法拖动视野**：版面编辑器只有空格/中键可平移，缺少显式的抓手工具；滚轮缩放后用户不知道如何移动视野。
3. **小屏桌面布局变形**：`max-width:1200/1000/650px` 等规则把三栏 240/1fr/294 压成 200/245、把右栏换行堆叠、把主图高度压到 300–480px；窄容器查询把 focus/UMAP/board 标题与统计细节重排，导致小显示器与主显示器观感不一致。

## 改动

- `app.js`：新增 `exportFigureSize()`，优先使用可见绘图区宽高；隐藏时解析 `drawBase()` 记录的 `drawnSize`（`宽x高@dpr`），再回退 `lastOpts.width/height`，最后 900×600；无图时抛出明确错误。可见时导出倍率（3×）、SVG 结构与文件名不变。
- `layout-editor.js`：顶部工具栏「适应内容 / 重置视图 / 100%」组新增「抓手」按钮（`.layout-pan-tool`，`aria-pressed`）。点击后视口加 `is-pan-tool`、光标变 `grab`；`beginDrag()` 在命中元素/框选之前处理 `panTool || spaceDown || 中键` 的平移；状态栏显示抓手提示；再次点击或 Esc 退出；`unmount()` 清理 class 与状态；中键/空格平移保留。
- `report.css`：
  - `body{min-width:1320px}`，低于该宽度的桌面视口整页横向滚动，不压缩三栏、不堆叠。
  - 删除/中和 32 个会改变主界面结构的窄视口 `@media` 重排规则与 8 个窄 `analysis` 容器查询；将桌面 sticky 侧栏、rail 折叠规则改为无条件生效；merge/stats 宽容器阈值 760→600，stats 窄容器阈值 680→600。
  - 基础 `.plot-container` 高度统一为 `clamp(500px, calc(100dvh - 380px), 820px)`（与 `>=1600px` 原规则一致），删除窄屏 480/390px 覆盖。
  - 新增 `.layout-viewport.is-pan-tool{cursor:grab}`，并修正 `is-panning` / `is-space-down` / `is-pan-tool` 组合优先级，拖动时始终为 `grabbing`。
  - `>=1600px` 主显示器原有规则保持不变；不做手机布局。

## 验证

- 浏览器（Chrome，file:// 打开 `facs.py html` 生成的 `test1350b.html`，`v1.35.0`）：
  - 可见标签页导出：SVG 79,054 字节、PNG 322,836 字节（PNG 签名正确）。
  - 切到「组图」标签（`#plot-canvas` clientWidth/Height = 0）再导出：SVG/PNG 均为 79,054 / 322,836 字节，内容与可见时一致；提示「已生成下载：FACS analysis workbench_plot.png」。
  - 抓手：默认光标 `crosshair` → 点击「抓手」后 `aria-pressed=true`、`is-pan-tool`、光标 `grab`；按下拖动时 `grabbing`，camera 位移 (50, 30) 且 zoom 不变；Esc 后恢复 `crosshair`、`aria-pressed=false`。
  - 桌面布局几何：
    - 2560×1440：`240px 2011px 294px`，主图 1961×1111，sticky 右栏（与原版主显示器一致）。
    - 1600×1000：`240px 1051px 294px`。
    - 1366×768：`240px 817px 294px`，header 64px，主图 767×399，sticky，无横向滚动（`scrollWidth=1351`）。
    - 1100×700：`body` 宽 1320px，`scrollWidth=1320` 横向滚动；三栏仍 `240px 786px 294px`，header 64px，sticky，无堆叠。
- 新增 Node 契约（`tests/check_html_shell.cjs`）：
  - `workbench.export-hidden-canvas-keeps-drawn-size`：隐藏主图后导出 SVG 仍为 640×540，与可见时一致。
  - `workbench.layout-pan-tool-moves-camera`：抓手开关、按钮/视口 class 与状态栏、元素上拖动仅移动 camera 不移动元素、空白拖动不出现框选、Esc 退出。
- pytest：`tests/test_html_shell.py` 7 passed（Node 契约 44/44，含新增 2 项与更新后的 `workbench.population-rail-stays-desktop-sticky`）；`tests/test_html_contract15.py` 60 passed。
- 重建摘要：`bd90d48c25b431a4cf29a1f804d9a211a8ab4d7bc3fae0e4937238b66825685a`（2046704 字节）。
