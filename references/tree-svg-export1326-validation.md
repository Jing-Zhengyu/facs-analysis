# 1.31.26 完整圈门树导出 SVG 验证记录

## 需求

导出菜单最后一项原来是“完整圈门树 PNG”，改为导出 SVG。

## 实现

- `app.js` 的 `exportStrategy()` 由 canvas 绘制 + `toBlob('image/png')` 改为拼装 SVG 字符串：
  - 根 `<svg>` 带 `width/height/viewBox`，白色底；标题 18px、副标题 11px 与 PNG 版同一坐标。
  - 父子连线直接用布局里已有的 `edge.path` 字符串写成 `<path d="…">`（矢量）。
  - 卡片为 `<rect>`（选中卡片描边 `#0074a6`、2px），标题 13px、坐标轴 10px、计数左下、父门比例右下（`text-anchor="end"`）。
  - 缩略图仍是 242×232 的 canvas → `toDataURL('image/png')`，以 `<image xlink:href>` 内嵌；UMAP 节点同理。
  - NOT 节点保留 "NOT" 与引用列表文字。
  - 导出期间的一致性校验（分组/门/视图/UMAP 未变）逐节点保留，最后再校验一次才下载。
- 移除 PNG 专属的分辨率上限检查（16000 px / 6400 万像素）；矢量输出不再受画布尺寸限制。
- `template.html`：菜单项改为“完整圈门树 SVG”；下载类型 `image/svg+xml`，文件名 `…_gating_tree.svg`。

## 验证

- Chromium 实测（2 样本、3 个门：root → cells → singlets / gfp_pos）：
  - 点击导出后生成的 Blob 为 `image/svg+xml`，69.7 KB，含 4 张卡片 `<rect>`、3 条连线 `<path>`、4 张内嵌图 `<image>`、18 段文字；`viewBox` 宽 932。
  - 在页面里用 `<img>` 渲染该 SVG，卡片、连线、门轮廓、比例标签、缩略图均正常，无错位。
- 单卡片（无门）的 HEK 报告同样生成有效 SVG（21.4 KB，1 图 2 矩形）。
- 不改门、统计、事件、保存格式。

## 版本

1.31.26；内置空白工作台同步重建。
