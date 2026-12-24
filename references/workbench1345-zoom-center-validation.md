# 1.34.5 组图缩放围绕显示区域中心验证

日期：2026-12-18。范围：`assets/report/layout-editor.js`；版本号同步 `SKILL.md`、`README.md`、`scripts/facs_version.py`；`assets/workbench.html`、`assets/workbench-1.34.5.html`、`assets/workbench.json` 重建。

## 改动

- `zoomAt(factor)` 不再接收光标坐标，固定使用 `.layout-viewport` 的可用宽高一半（显示区域中心）作为缩放锚点：
  `camera.x = cx - (cx - camera.x) * (next / zoom)`，Y 同理。
- `onWheel` 只传倍率（滚轮在画布任何位置效果一致）；工具栏 `100%` 按钮同样调用 `zoomAt(1 / zoom)`，保持显示区域中心不变。
- 平移（空格拖动）、适应内容、重置视图和缩放上下限（15%–800%）未变。

## 验证

- 新增契约 `workbench.layout-wheel-zoom-keeps-viewport-centre-fixed`（`tests/check_html_shell.cjs`）：在左上角滚轮放大 100 步、再在右下角滚轮缩小 100 步，检查缩放倍率先增后减回到原值，且 viewport 中心对应的内容坐标在两次缩放前后完全不变（容差 1e-6）。通过（1/1）。
- `node tests/check_layout_model.cjs`：17/17。
- 真实 Chrome（`shell_rebuild_1345.html`）：组图视口 1620×1042，初始 `translate(810px, 521px) scale(1)`；左上角滚轮放大到 1.2214、右下角滚轮缩小回 1，transform 的平移始终为 `(810, 521)`，显示区中心对应的内容坐标漂移为 0。
- 重建摘要：`1a6a233e15ef91391c95348f56621fd8a635e7f3d550dcfe02ffd36ffb132b4c`。
