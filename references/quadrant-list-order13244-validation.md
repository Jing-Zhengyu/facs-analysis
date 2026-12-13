# 1.31.44 验证记录：群体列表象限按 Q1→Q4 排列

日期：2026-11-20

## 变更

- 右侧群体列表里，同一象限组的四个扇区按编号 Q1→Q4 显示：Q1 左上、Q2 右上、Q3 右下、Q4 左下。
- 顺序只作用于列表投影（`listProjection` 的兄弟分桶），且只比较同一 `ui_group` 的自动命名象限门：
  - 方案里的门数组顺序、门 ID、`ui_group`、`quadrant` 几何、统计键都不变；
  - 非象限兄弟、改过名的象限门，相对顺序保持不变（稳定排序，比较返回 0）。
- 编号本身仍沿用 1.31.43 的流式惯例（Q1 左上…）；本版只解决列表按创建设置顺序导致的 Q4、Q3、Q1、Q2 排列。

## 验证

| 检查 | 结果 |
| --- | --- |
| `quadrant.sector-labels-add-q-numbers`（扩展） | 通过：列表行顺序为 `Q − / +`(Q1)、`Q + / +`(Q2)、`Q + / −`(Q3)、`Q − / −`(Q4)；方案内门数组仍为创建顺序 |
| `quadrant.deleting-one-sector-removes-the-group` | 通过（删除逻辑未改） |
| `check_quadrant_numeric115.cjs` | 7/7（几何与数值未改） |
| 定向脚本 `tmp/check_click_and_repair.cjs` | 多图单击只统计、空白图位统计、整组删除、单图单击进入全部通过 |

全量 pytest（`python -I -B -m pytest tests -q`，任务目录 basetemp）：**365 passed、1 skipped、0 failed，116.34 s，exit 0**（win32 / Python 3.13.2）。

## 未覆盖

- 真实浏览器下的列表像素布局、拖放与 `file://` 打开未重跑；harness 只证明行顺序与状态。
- 圈门树（底部抽屉）卡片仍按方案内的门顺序排布，本版只调整右侧群体列表。
