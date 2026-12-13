# 1.31.22 通道下拉分隔线验证记录

## 需求

坐标轴/强度通道下拉里，FSC/SSC 散射通道之后接荧光通道；两者之间要一条浅色分隔线，不加分组标题。

## 实现

- `assets/report/app.js` 的 `channelOptions()`：按 PnN 前缀 `/^(FSC|SSC)-/i` 判断散射通道；在**第一个**荧光选项上加 `class="channel-divider"`，且只有前面确实出现过散射通道时才加。选项的 `value`、文本、顺序都不变。
- `assets/report/template.html`：`#axis-channel`、`#stat-channel`、`#column-channel` 三个通道下拉加 `class="channel-select"`。
- `assets/report/report.css`：原生 select 的弹出菜单无法画线，因此用 `@supports (appearance: base-select)` 定制 picker：
  - `select.channel-select` 与 `::picker(select)` 都声明 `appearance: base-select`；
  - 重新给闭合态加边框、内边距与右对齐箭头（`::picker-icon { margin-inline-start: auto }`），保持与其它下拉一致；
  - `option.channel-divider` 用 `border-block-start: 1px solid var(--line)`、上方 6px、下方 10px 的留白画浅线。
- 不支持 `base-select` 的浏览器（Firefox 等）保持原生菜单，只是没有这条线；选项文本仍可读。

## 验证

- Chromium 内浏览器实测：`CSS.supports('appearance','base-select')` 为 true；HEK 演示里打开 X 坐标轴 → 通道下拉，SSC-W 与 GFP-A 之间出现浅色分隔线，闭合态控件外观与“显示刻度”下拉一致（右边框箭头、同样的边框和高度）。
- 选项清单保持 15 项、顺序不变，`GFP-A` 带 `channel-divider`；`value` 仍是实际 PnN。
- 不改通道解析、门、统计、补偿、保存格式。

## 版本

1.31.22；内置空白工作台同步重建（`source: bundled`，摘要与 assets 一致）。

## 后续版本变更

1.31.73 起，「顺序不变」不再成立：该实现假设散射通道在采集顺序最前，Thermo/Attune 导出把 FSC-H/SSC-H/FSC-W/FSC-W 放在荧光块之后，这四个通道会落到分隔线下面。现在 `channelOptions()` 把 Time/FSC/SSC 归入前块、其余为后块，各自保持组内顺序，分隔线加在后块第一项；选项 `value` 与文本仍不变。详见[1.31.73 验证](attune-channels-13173-validation.md)。
