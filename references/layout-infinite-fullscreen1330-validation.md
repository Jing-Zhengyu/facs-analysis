# 1.31.30 组图无边界画布 / 全屏 / 可折叠栏验证记录

## 需求

1. 组图（版面）缩小后四周出现“没有画布”的灰底（截图）；要求画布无限。
2. 工具栏加浏览器内全屏按钮（“适应内容”左侧空位）。
3. 全屏里工具栏、右侧群体栏（群体+统计）位置合适，且工具栏 / 群体栏 / 组图选项栏都能折叠。

## 实现

### 无边界画布（`layout-editor.js`, `report.css`）

- 视图从“滚动容器 + 固定页面”改为**相机模型**：屏幕 = 内容 × zoom + (camera.x, camera.y)。
  - `.layout-viewport` 改 `overflow:hidden`；`.layout-stage` 固定铺满并绘制点阵，`background-size = grid × zoom`（小于 14px 时按整数倍放大，避免缩到 15% 变成灰糊），`background-position` 跟随相机取模。
  - `.layout-content` 改为 0×0 锚点 + `translate(...) scale(...)`；`.layout-items` 仍以 `page.margin` 为原点，旧存档坐标不位移。
  - `zoomAt` 用指针锚点公式；`startPan/movePan` 直接改相机；`pointerPoint/absolutePointerPoint` 反解相机；`fitToWorkspace('content')` 与 `重置视图` 以内容包围盒为中心。
- 去掉固定页面：不再绘制 `.layout-page`；`onDrop` 取消 `areaW-60/areaH-60` 夹取，落点直接放到指针处；`snappedOffset` 取消页边吸附与 `minX/minY=0` 下限；`layout-model.resizeRect` 与 `baseItem`/归一化允许负坐标（`snum`）。
- 导出 SVG/PNG 改为**内容包围盒 + 24px 边距**：`layoutBounds()` 统一给出内容空间包围盒（样品模式取所有 block 并集），`buildSvg`/`exportPng` 以包围盒左上为原点平移并设置尺寸；连线层用 `viewBox` 覆盖包围盒。
- 检查器“页面”段改为“画布”，说明导出按内容裁切；`page.margin` 仍作为原点边距，`page.w/h` 仅保留给样品块排布与旧档兼容。

### 全屏（`layout-editor.js`, `report.css`, `app.js`）

- 工具栏 `actions` 首位新增 `⛶ 全屏`（与“适应内容”同排），全屏时变 `⤡ 退出全屏`。
- 覆盖层 `.layout-fullscreen`（`position:fixed; inset:0; z-index:80`）内含左侧栏与主编区；进入时把现有的 `.layout-editor` 与 `.populations-pane` **移动**进去并记录原父/后继节点，退出时原位放回——拖拽、计数、统计更新沿用原节点与事件。
- `app.js` 通过 `getRail` 把右侧整栏暴露给编辑器；Esc 在编辑器的 document capture 处理器里退出并 `preventDefault`；离开组图标签 / `unmount()` / 切组时自动退出。

### 可折叠栏

- `state.ui.layoutPanes = {toolbar, rail, inspector}`（默认 false），改完 `persist()`，随草稿与另存 HTML 保存。
- 工具栏：末尾 `▴` 折叠成 32px 细条（“组图工具” + 展开箭头）。
- 群体栏（全屏）：折叠按钮 `‹` 贴在左栏**靠画布的一侧**（右上角），收起后左栏变 28px 竖条、按钮变 `›` 可展开；普通视图仍由工具栏“群体栏”开关控制。
- 组图选项栏：折叠按钮 `‹` 放在检查器**靠画布一侧**的左上角，标题“组图”移到同一行最右端；收起后右栏变 30px 竖条，条顶显示 `›` 展开。

## 验证

- 浏览器（Chromium）实测：
  - 15% 缩放：整屏白底点阵，无灰色空白；点阵步长自动取 15px（网格 10px × 2）。
  - 在指针处投放两张图，坐标分别为 `(-418,-419)`、`(42,-389)`，可选中、可拖动；旧页面范围外正常。
  - 导出 SVG：260×260 的图（坐标 -278,-259）导出为 **308×308**（260 + 2×24），`viewBox="0 0 308 308"`。
  - 全屏：工具栏 + 画布 + 左侧“群体/统计”整栏 + 右侧选项栏同屏；`退出全屏` 与 Esc 均能恢复，右侧栏回到 `.workbench`。
  - 折叠：工具栏细条、选项栏 30px、群体栏 `display:none`；`layoutPanes` 写入状态。
- `node tests/check_html_shell.cjs`：21/21（含 layout 用例）；`check_layout_model.cjs`：17/17。
- `pytest tests/test_html_shell.py tests/test_html_contract15.py`：47 passed（重建内置包后）。
- 完整回归 `pytest tests -q`：361 passed、1 skipped、0 failed（126.09 s，exit 0）。

## 版本

1.31.30；内置 `assets/workbench.html` / `workbench.json` 重建，HEK / 脾脏 / 空白三份演示重建。
