# 1.31.55 验证记录：样本名相对整张图位居中

日期：2026-11-20

## 问题

1.31.54 把标题改成三列网格后，“居中”只发生在**标题列内部**：标题列右侧还有活动标记、抓柄、菜单等列，所以名称整体偏左。用户截图里 `P10` 与 `空面板` 明显不在图位中线。

## 原因

多图头部是 `grid-template-columns:minmax(0,1fr) auto auto auto`，标题只占第一列；名称在该列内居中，而该列宽度 = 卡宽 − 右侧控件列，中心因此左移约“控件宽度的一半”（二十图实测偏 48 px，单图偏约 180 px）。

## 修复

把名称从标题列里取出，改为相对**整张图位**绝对定位：

```css
.board-slot-header{position:relative}
.board-title-name{position:absolute;left:50%;top:7px;transform:translateX(-50%);
  max-inline-size:min(60%,calc(100% - 200px));...}
.comparison-board[data-board-layout=single] .board-title-name,
.comparison-board[data-board-layout=quad] .board-title-name{top:50%;transform:translate(-50%,-50%)}
```

- 单行头部（单图/四图）在整条头部垂直居中；两行头部（九/十二/二十/三十六图）名称顶边 7 px，实测中心与第一行抓柄中心一致（差 1 px）；
- `max-inline-size` 留出两侧空间，长名称居中省略，不压到 P 编号与右侧控件；
- P 编号仍在左侧；1.31.54 的 15 px 字号、活动主题色、上缘 6 px 间距都保留。

## 验证（真实 Chrome，1.31.55 合成报告）

| 布局 | 图位中心 X | 名称中心 X | 名称中心 Y / 所在行中心 Y | 名称右缘 vs 菜单左缘 |
| --- | --- | --- | --- | --- |
| 二十图 | 456 | 456 | 273 / 274 | 488 < 611 |
| 四图 | 752 | 752 | 276 / 276 | 785 < 1211 |
| 单图 | 1246 | 1246 | 278 / 278 | 1278 < 2191 |

水平中心与图位中心完全一致（修复前分别偏 48/…/180 px）；垂直中心与所在行的控件中心一致（二十图差 1 px）。字号 15 px。

全量 pytest：见下方结果。

全量 pytest（`python -I -B -m pytest tests -q`，任务目录 basetemp）：**372 passed、1 skipped、0 failed，115.96 s，exit 0**（win32 / Python 3.13.2）。

## 未覆盖

- 极窄图位（<300 px）下名称最大宽度受 `min(60%, 100%-200px)` 限制，可能较早省略；属预期保护。
