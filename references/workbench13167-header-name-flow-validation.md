# 1.31.67 图位标题样本名排版验证

日期：2026-11-27。范围：`assets/report/report.css`（标题排版）、`assets/workbench.html` 重建；版本号三处同步。DOM、门、统计与保存格式未变。

## 一、问题

36 图（20 图同样）是紧凑头部：第一行只有 `P<n>` + 样本名 + `活动` + 抓柄 + 菜单，第二行是样本控件。样本名此前相对**整个表头**绝对定位、居中、上限 `60%`，于是：

1. 名字离 `P<n>` 很远，两个元素被拆成左右两段；
2. 名字够长时会越过标题单元格、直接压到 `活动` 徽标上（截图里 `001_Specimen_001_DB0-…` 盖住“活动”）；
3. 单图（single）的标题单元格没有定位，名字同样相对表头居中，长名会盖住样本翻页/下拉。

## 二、改动（`report.css` 末尾）

```css
.comparison-board[data-board-layout=single] .board-slot-title{position:relative}
.comparison-board[data-board-layout=twenty] .board-slot-title.board-title-split,
.comparison-board[data-board-layout=thirty-six] .board-slot-title.board-title-split{
  position:relative;grid-template-columns:auto minmax(0,1fr);column-gap:7px
}
.comparison-board[data-board-layout=twenty] .board-title-name,
.comparison-board[data-board-layout=thirty-six] .board-title-name{
  position:static;transform:none;min-inline-size:0;max-inline-size:calc(100% - 4px);text-align:start
}
```

- 20/36 图：名字改成标题单元格里的常规网格项，跟在 `P<n>` 后面（7px 列间距），左对齐，在单元格右缘省略；单元格右侧再留 4px，避免省略号和 `活动` 贴在一起。
- 单图：名字改为相对标题单元格定位（仍居中），单元格右缘就是样本控件的起点。
- 九图 / 十二图 / quad / focus 的居中定位不变——它们的名字本来就在标题单元格内，不会越界。

## 三、浏览器实测（Chrome，2560×1215 与 1740×900）

36 图（卡片 315px，样本名 `001_Specimen_001_DB0-18_CD4_activation_long`）：

| 指标 | 结果 |
| --- | --- |
| `P<n>` 右缘 → 名字左缘 | **7.0px** |
| 名字宽度 / 文本宽度 | 204.3 / 328（已省略） |
| 名字右缘 → `活动` 左缘 | **7.0px**（改动前 3px，且 1740px 窗口下名字会压住徽标） |
| 与卡片中心偏移 | −29.6px（左对齐于 P 编号，符合预期） |

- 九图（卡片 644px）：名字仍居中于标题单元格，距 `活动` 113px，不越界。
- 单图：名字改为相对单元格居中，最右缘停在样本控件之前（实测距样本控件 636px，长名不再压住翻页/下拉）。
- 截图 `out/hdr36_final_2x.png`（36 图，`P1 [001] Specimen_001_DB0-18… 活动`）。

## 四、自动化

- `node` 统计 `report.css` 大括号 balance 0；`node --check` 通过 `app.js` / `fcs-import.js` / `plotboard.js`。
- `assets/workbench.html` 用 `facs.py shell --rebuild` 重建：1 838 951 字节，`asset_digest 036a4f7253a484e3bdd62c09019ab7f78eeeabbe11fcdb4493f1722680455dfe`；`assets/workbench.json` 同步。
- `pytest tests -q`（本机 Windows 10.0.26200 / Python 3.13.2）：**378 passed、1 skipped，exit 0，153.12 s**（同时覆盖 1.31.66 的编号与编号标签改动）；唯一跳过仍是 `test_workspace_batch.py` 的 Windows 符号链接权限限制。

## 五、边界

- 名字放不下时显示省略号，完整名称仍在行按钮的 `title` / 无障碍名称里。
- 20/36 图的 `P<n>` 与名字之间固定 7px；窄到 178px 的卡片（1740px 窗口的 6 列）里名字只剩几十像素，但仍在 `活动` 之前截断。
- 九图 / 十二图保持居中排版，若也需要贴近 `P<n>`，只需把同一组规则扩展到对应布局。
