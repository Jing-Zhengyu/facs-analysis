# 1.31.41 折叠按钮统一、Shift 轴锁定与高倍缩放验证记录

## 需求

1. 组图选项栏的折叠按钮与群体栏折叠按钮保持一致的观感（截图红圈处）。
2. 拖动时按住 Shift 只能沿水平或垂直方向移动，类似 AI/设计软件。
3. 放大到最大仍看不清“全部样品”里的小图和字。

## 实现

- 折叠按钮统一：
  - `.layout-inspector-collapse`（展开态）与 `.layout-inspector-toggle`（收起态）都改为 26×26、8px 圆角、1px 边框、白底浅阴影，内部是 14px 的 SVG 折角图标，与 `.layout-rail-collapse` 同一套视觉。
  - 清掉全局 `button` 的最小宽高约束，按钮尺寸按 26px 生效。
- Shift 轴锁定（`layout-editor.js` / `moveDrag`）：
  - 拖动模板元素（`move`）或多个样品块（`block-move`）时，若按着 Shift，按当前位移的绝对值决定锁 X 还是锁 Y；在吸附计算之后把另一个方向的位移强制归零，因此不会被网格/参考线重新带回。
  - 拖动过程中随时按下或松开 Shift 都会生效。
- 缩放上限：`updateCamera` 的适配上限与 `zoomAt` 的滚轮缩放上限都由 3× 提到 8×，最小仍是 0.15×。

## 验证

- Node 契约：新增 `workbench.shift-drag-locks-movement-to-one-axis`（水平拖 60/12 → x 变、y 不变；垂直拖 8/−60 → y 变、x 不变）；选项栏折叠按钮包含 SVG 的断言。
- Chromium 实测（HEK 1.31.41）：
  - 选项栏折叠按钮 26×26、SVG 14×14、1px 边框、8px 圆角；收起后 toggle 同为 26×26 且带 SVG。
  - 文字元素从 (−28, −28) 按住 Shift 拖 (60, 12) 后变为 (30, −28)：只有水平方向变化。
  - 在画布上连续滚轮放大 40 次，内容 `scale()` 停在 8（新上限），此前为 3。
- 完整回归 `pytest tests -q`：361 passed、1 skipped（122.2 s，exit 0）。

## 版本

1.31.41；空白工作台、HEK demo（12×10000 事件）、脾脏 demo（2×100000 事件）同步重建。
