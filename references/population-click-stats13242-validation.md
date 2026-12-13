# 1.31.42 验证记录：多图单击只更新统计；补齐缺失象限

> 1.31.43 已移除本文第 2 项“补齐象限”，改为删除任一扇区即删除整个象限组，并给扇区加 Q1–Q4 显示编号。见[1.31.43 验证](quadrant-q-labels-delete13243-validation.md)。

日期：2026-11-20

## 变更

1. **多图（组图）布局下，右侧群体列表单击不再改动画布。**
   - 单击只设置统计对象（`statSelected` / `statViewId`）并刷新统计区；不调用进入群体，不改变任何图位的 config、父群体、坐标轴或范围。
   - 活动图位是空白时，统计区同样显示所选群体在**活动样本**上的事件数与比例；强度统计由 worker `summary` 计算，不依赖该图位当前的 `view` 回复。
   - 切换活动样本后，空白图位会按新样本重新请求统计（`statCounts` 缓存按 entryId + plan 签名失效）。
   - 多图下双击群体行也不再导航；显示图像通过拖入图位、圈门树卡片单击或“进入群体”按钮。
   - 单图布局保持原有行为：单击群体行进入该群体。
   - 空白图位 + 已选群体时，“删除”“添加到统计表”仍按所选群体工作；“进入群体”会填充空白图位。
2. **象限组缺少扇区时可显式补齐。**
   - 当所选群体是象限扇区，或其唯一直接子门组是象限组且缺少扇区时，群体区出现“补齐象限（+N）”。
   - 点击后按组内共享的四个阈值新建缺失扇区（父群体、参数空间、通道与元数据一致），记录 gateView，并作为一次可撤销提交。
   - 不自动补门，避免静默改变统计表。

## 诊断：为什么原来的象限只显示 3 个扇区

- 用 harness 通过“象限”工具创建时稳定生成 4 个门、列表显示 4 行；投影层（`populationProjection`）不会丢弃有效象限。
- 用户截图中该组的颜色序列（绿、橙、蓝）与四扇区连续分配的顺序一致，说明第四个门的颜色已被占用；列表按创建顺序显示且缺少的是第 2 个扇区（`+ / −`）。因此是**保存的方案里该扇区已被删除**，不是列表渲染或创建缺陷。用户可在选中该象限组后点“补齐象限（+1）”恢复。

## 验证

无浏览器会话，未执行真实鼠标/触控与 file:// 双击检查；以下为 Node 生产代码 harness（`tests/facs15_contract_harness.cjs`）与既有套件结果。

| 检查 | 结果 |
| --- | --- |
| `check_html_contract15.cjs` | 42/43 通过；唯一失败 `import.saved-html-retains-new-source-and-event-block` 需要 `--import-fcs=<synthetic.fcs>`，由 pytest 包装提供 |
| 新增 `right-list.multi-click-selects-stats-only` | 通过：图位 config 与视图不变、parent 不变、`statSelected=A`、统计标题/计数为该群体 |
| 新增 `right-list.multi-double-click-keeps-the-panel` | 通过：双击后图位与 parent 不变 |
| 新增 `navigation.blank-right-list-selects-stats-without-filling` | 通过：空白图位保持空白，不产生 `view` 请求，仍发出 `summary` 请求 |
| 新增 `navigation.blank-tree-card-fills-active-panel` | 通过：圈门树卡片单击仍填充空白图位 |
| `check_html_shell.cjs` | 21/27；6 项为需要 `--import-fcs` 的导入用例（直接运行时的预期失败） |
| `check_html_dialogs.cjs` | 80/80 |
| `check_html_workspace.cjs` | 52/52 |
| `check_layout_model.cjs` | 17/17 |
| `check_quadrant_numeric115.cjs` | 7/7 |

自制定向脚本（任务目录 `tmp/check_click_and_repair.cjs`、`tmp/check_blank_actions.cjs`）另外验证了：

- 有图的活动图位：单击行后 config 字符串完全一致，统计计数与比例来自活动样本；
- 空白活动图位：单击后 config 仍为 `null`，统计标题、事件数（3）、比例（75%）正确；
- 切换 `sampleId` 后空白图位统计自动重算；
- 三扇区组显示“补齐象限（+1）”，点击后方案内门数 3→4、列表出现 `Q + / −`、按钮隐藏；
- 单图布局单击仍进入；
- 空白图位 + 选中群体时“添加到统计表”打开对话框、“进入群体”填充图位、“删除”移除该门；
- 空白图位且所选群体等于原父群体时，“进入群体”仍可用并填充图位（不再因 `activeViewId` 相同被禁用）；
- 空白图位重建时同步刷新“强度通道”下拉，切换样本后不会保留新样本不存在的通道。

## 未覆盖

- 真实浏览器下拖放、双击节奏、窄屏布局与 `file://` 打开未在本版重跑。
- 全量 pytest（`python -I -B -m pytest tests -q`，任务目录 basetemp）：**363 passed、1 skipped、0 failed，128.62 s，exit 0**（win32 / Python 3.13.2）。唯一跳过仍为 Windows 符号链接权限限制的 workspace 批处理用例。
- 本版交付的空白工作台副本由更新后的 assets 重建（`assets/workbench.html` 同步刷新），并在 harness 中确认可启动、包含“补齐象限”按钮与新提示文案。

