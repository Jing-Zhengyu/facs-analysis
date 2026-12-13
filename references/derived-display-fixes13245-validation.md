# 1.31.45 验证记录：派生展示的两个修复

日期：2026-11-20

## 问题

1. 把已有下级群体的图型从伪彩切到等高线（或点图、直方图）时，群体列表会多出一行“Gate 3-2”之类的派生展示。
2. 删除这行派生展示时，实际执行的是删除群体（`deleteGate(statId())`），于是原门和它的子门一起消失；用户反馈这一操作“无法撤销”。

## 原因

- `rememberPopulationView` 只要群体“已固化”（有子门或 UMAP 挂载）就把任何视图变化都当成改轴，走 `PV.ensure` 新建派生展示。图型/调色板/范围并不改变轴对，却被同一个分支处理。
- 群体列表的删除按钮、Delete 键和门树卡片都用 `statId()`（population id）删除；派生展示行只是同一群体的另一个 display id，没有单独的删除路径。

## 修复

1. **图型、调色板、范围不再派生新行。**
   - 若当前展示与当前视图的轴对相同（x、y 与是否直方图一致），原地更新该展示的 `type/ranges/colormap/dotPalette/linePalette/densityStyle/histMode` 和 `transformSignature`；`activeViewId`/`statViewId` 保持不变。
   - 轴对不同时仍走原 `PV.ensure` 派生展示逻辑，1.31.9 的“改轴自动生成”行为保留。
2. **删除派生展示只删展示。**
   - 新增 `deletePopulationDisplay`：从 `populationViews.items` 移除该 display，子门的 `gateParentView` 改指 primary display，面板与 `activeViewId`/`statViewId` 回退到 primary，`commit()` 记录一次撤销。
   - 群体列表删除按钮、群体列表 Delete 键、门树卡片 Delete 都先判断目标是否为 `kind: 'view' | 'root-view'`，是则只删展示；普通群体仍删除门。
   - 旧文件里已经存在的派生行，升级后删除也只删该展示。

## 验证

| 检查 | 结果 |
| --- | --- |
| 新增 `population.type-change-restyles-without-a-derived-row` | 通过：切到等高线后群体仍只有 1 个展示、其 `view.type='contour'`、列表不多行 |
| 新增 `population.deleting-an-alternate-display-keeps-the-gate` | 通过：删除派生行后 Gate 与四个象限仍在，仅 display 被移除；一次撤销恢复该展示 |
| 既有 `quadrant.*`、`right-list.*`、`navigation.blank-*` | 通过 |
| 全量 pytest | 见下方结果 |

全量 pytest（`python -I -B -m pytest tests -q`，任务目录 basetemp）：**367 passed、1 skipped、0 failed，exit 0**（win32 / Python 3.13.2）。

## 未覆盖

- 真实浏览器下点击图型下拉、Delete 键与撤销按钮的交互未重跑；harness 直接触发同一处理器与状态机。
- 派生展示只在“更换轴对”时创建，这是本版的有意行为；需要同一轴对的不同图型请直接切换图型，不再生成第二行。
