# 1.31.23 坐标轴通道对侧标记验证记录

## 需求

打开 Y 坐标轴的通道下拉时，在勾选列（✓ 所在的那一列）用一个淡淡的 **x** 标出当前 X 轴用的通道；打开 X 坐标轴时同理标 **y**。

## 实现

- `channelOptions(selected, marker)`：新增可选 `marker = {channel, axis}`。当选项 PnN 等于 `marker.channel`、且它**不是**当前选中项时，加 `class="channel-other-axis"` 与 `data-axis-mark="x|y"`。
- 坐标轴对话框：`otherAxis = which==='x'?'y':'x'`，传入 `{channel: state.ui[otherAxis], axis: otherAxis}`。只在坐标轴对话框传，强度通道/统计列下拉不受影响。
- 样式（`@supports (appearance: base-select)` 内）：
  `option.channel-other-axis::before { content: attr(data-axis-mark); position:absolute; inset-inline-start:.6em; inset-block-start:50%; translate:0 -50%; font-size:12px; color:var(--muted); opacity:.45; }`
- 标记是伪元素，不进 `option` 的 DOM 内容，因此**不会**出现在闭合态下拉里；X、Y 选同一通道时（`c.pnn===selected`）不画标记，避免和 ✓ 重叠。

## 验证

- Chromium 实测（HEK 演示，X=FSC-A，Y=SSC-A）：
  - 打开 Y 坐标轴 → 列表中 FSC-A 前有淡 `×`，SSC-A 前是 ✓；闭合态仍显示“SSC-A”，无多余字符。
  - 打开 X 坐标轴 → SSC-A 前有淡 `y`，FSC-A 前是 ✓；闭合态显示“FSC-A”。
- 选项数量、顺序、`value` 与实际 PnN 均未变化；不改门、统计、补偿与保存格式。

## 版本

1.31.23；内置空白工作台同步重建。
