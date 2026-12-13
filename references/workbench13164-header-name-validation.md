# 1.31.64 图位标题样本名可见性验证

日期：2026-11-27。范围：`assets/report/report.css`、`assets/workbench.html` 重建；`scripts/facs_version.py`、`SKILL.md`、`README.md` 只改版本号与说明。门、统计、事件、保存格式、撤销栈均未改动。

## 一、两个可见性缺陷

1. **竖向裁切**：`.board-title-name` 是 `font-size:15px` + 行高 1.5（`:root{line-height:1.5}`），行框 22.5px；它的定位祖先 `.board-slot-title` 只有 19.5px 高（13px × 1.5），且基规则带 `overflow:hidden`。1.31.61 把 quad / focus / 九图 / 十二图的居中样本名改为相对标题单元格定位，但 `top` 仍是 `7px`，行框 7–29.5px 被裁到 19.5px。
   - 1.31.63 线上报告实测（`https://10.19.28.62/facs/`，2560×1215，九图，3 个分组样本）：title `y=263.8 h=19.5`，name `y=270.8 h=22.5`，底部 10px 不可见；用户截图中的 `001_Specimen_001_WT1` 只剩半截字。
2. **横向压成 0 宽**：`max-inline-size:min(60%,calc(100% - 200px))`，当包含块窄于 200px 时第二项为负，计算宽度为 0。
   - 1280px 视口实测（同一份报告，修复前）：九图单元格 108.7px、十二图 50.8px、20 图 16px、36 图 12.8px，四种布局的 `.board-title-name` 宽度都是 **0**，样本名与"空面板"整段不可见。

## 二、改动（`assets/report/report.css` 末尾）

```css
.board-slot-title.board-title-split{overflow:visible}
.board-title-name{top:50%;transform:translate(-50%,-50%);max-inline-size:min(60%,calc(100% - 8px))}
.comparison-board[data-board-layout=twenty] .board-title-name,
.comparison-board[data-board-layout=thirty-six] .board-title-name{top:7px;transform:translateX(-50%)}
```

- 名字在标题单元格内垂直居中（`top:50%` + `translateY(-50%)`），行框上下各越出单元格 1.5px；`.board-slot-header` 第一行 28px 高，越出部分仍在表头内，不进入控件行。
- 允许越过单元格（`overflow:visible`）只作用于 `.board-title-split`；省略号仍由 `.board-title-name` 自己的 `overflow:hidden` 负责，P 编号仍在单元格左侧。
- 宽度上限改为 `min(60%,calc(100% - 8px))`：只有单元格窄于 8px 才会退化为 0，其余情况保持百分比上限并正常省略。
- 20 / 36 图的 `top:7px` 保留：这两种布局的名字仍相对整个表头定位（标题单元格 `position` 为 `static`），而表头是两行高，改成 50% 会把名字落在标题行与控件行之间。单图与 quad 原本就是 50% 居中，形态不变。

## 三、浏览器实测（Chrome，本地 `file://` 报告，合成 3×FCS、每份 20000 事件）

- **2560×1215，九图**：title 19.5px、name 22.5px，name 完整文本 188.2px、`scrollWidth == clientWidth`；name 顶距表头顶 7.8px、底距表头顶 30.3px，控件行从 33px 开始——既不裁切也不压住下拉框。截图 `out/after_p1_header.png`。
- **七种布局**（single / quad / focus / nine / twelve / twenty / thirty-six）在同一页面依次切换：name 全部 `insideHeaderVertically: true`，`overflow` 计算值 `visible`，无裁切。
- **1280×800**：九图 65.2px、十二图 30.4px、20 图 75px、36 图 61.1px，全部 > 0 且显示省略号（修复前均为 0）。36 图截图 `out/after_36_1280_hdr_zoom.png`。
- **1740×900，九图**（与用户截图同宽）：卡片 373px、标题单元格 262px，name 157.2px，完整绘出（`001_001_Specimen_0…`，省略号在行尾），P2/P3 "空面板" 完整；修复前该宽度下上限是 `100% - 200px = 62px`，只剩几个字符。截图 `out/after_1740_nine_header.png`。
- 独立 CSS 复现页（`out/harness_*.html`，直接链接 `assets/report/report.css`）在同尺寸下给出相同几何，可与线上 1.31.63 页面逐像素对照。

## 四、自动化

- `node` 统计 `report.css` 大括号：balance 0（与改动前一致）；改动块被 `assets/workbench.html` 正确内联。
- `assets/workbench.html` 已用 `facs.py shell --rebuild` 重建：1 834 255 字节，`asset_digest 0b6599da19a66cd715d4bbfea9a57c4c8585f22ab9c49c1a4e9e9eab0b94edf0`；`assets/workbench.json` 同步更新。
- `pytest tests/test_html_shell.py tests/test_html_contract15.py -q`：重建前 58 passed、2 failed，失败项正是 `test_bundled_shell_matches_current_assets` / `test_export_shell_copies_the_bundle_with_a_fresh_report_id`（bundle 相对新 assets 过期，返回 `rebuilt+bundled`）；重建后按下方完整回归结果。
- `pytest tests -q`（本机 Windows 10.0.26200 / Python 3.13.2）：**378 passed、1 skipped，exit 0，151.86 s**；唯一跳过仍是 `test_workspace_batch.py` 的 Windows 符号链接权限限制。重建前失败的 `test_bundled_shell_matches_current_assets`、`test_export_shell_copies_the_bundle_with_a_fresh_report_id` 在重建后通过（`source == 'bundled'`）。

## 五、边界

- 20 / 36 图在卡片宽度 ≤ 约 110px（1280px 窗口的 6 列）时，名字与左侧 P 编号、右侧抓柄会出现轻微重叠；文字仍可见且省略，该宽度下 6 列布局本身已不可用，本次不做隐藏处理。
- 名字仍居中于**标题单元格**而非整块图位（1.31.61 起的既定几何），本次只修可见性，不调整水平锚点。
- 仅样式改动；不涉及抽样、内嵌事件数、门 mask、补偿或导出。
