# 1.31.68 导入链路、分组拖放与多图板隔离验证

日期：2026-11-28。范围：`assets/report/fcs-import.js`、`assets/report/app.js`、`assets/report/report.css`、`scripts/html_report.py`、`assets/workbench.html` 重建；版本号三处同步。

## 一、拖文件进「已存在的分组」被挡（用户报的第 1 项）

**根因**：导入前的 `validateCompatibility` 要求**面板与目标分组的已有样本完全一致**（`fcs-import.js:107-109`），而它跑在通道选择对话框**之前**。第一次往该分组导入时取消过通道之后，`peer.channels.length(5) !== actual.size(10)` 立即抛错，`importFiles` 的 catch 只把英文异常写进状态栏，**确认框根本不出现**——用户感知就是「拖不进去、没反应」。

**改动**
- 分组面板是本次文件通道的**子集**时（超集场景），把面板校验推到通道步骤，并在对话框里按该分组的面板预勾选，图例改为「导入通道（已按目标分组预设）」；面板完全相同时保持「默认全部」。
- 只有整批过大、无法逐通道裁剪时才拒绝（保留原英文串以便既有测试匹配，并追加中文说明）。
- 通道/面板类拒绝统一追加中文原因与出路：`（分组「X」的门/统计/变换需要通道 …，本文件没有这些通道；可改为拖到样本栏空白处导入到新分组，或先补齐这些通道）`。

**实测（Chrome，本地报告 + 合成 FCS）**
| 场景 | 结果 |
| --- | --- |
| 分组B 先导入 6 通道文件、取消勾选 APC-A / Time（保留 4 个通道） | 导入成功；`已应用 FCS 内嵌补偿矩阵（2 个检测器）；内嵌 SPILL 已按保留检测器取子矩阵（忽略 APC-A）` |
| 再把 6 通道文件拖到分组B | **确认框正常弹出**（修复前：无对话框 + 英文异常），图例「导入通道（已按目标分组预设）」，预勾选恰为该组 4 个通道，导入成功 |
| 文件缺少分组方案需要的通道 | 状态栏给中文说明与建议，而不是裸英文 |

## 二、样本拖不到目标分组末尾（第 2 项）

**根因**：分组容器只有 `border-top`，末行下边缘即容器下边缘；`sampleListDropTarget` 只有在「命中组容器本身」时才返回 `beforeId:null`（组尾），中间的组会命中下一组的 summary、最后一组会命中列表空白 → 只能插在两行之间。

**改动**：每个展开的分组末尾加 12px 的 `.sample-group-tail[data-group-tail]` 投放区（CSS 只在 `[open]` 时显示），落点判定新增该分支返回 `{id, beforeId:null}`。

**实测**：`全部样本=[001]`、`分组B=[002]` 时把 001 拖到分组B 的组尾 → 投放区高亮、结果 `全部样本=[]`、`分组B=[002,001]`（修复前：无插入标记、顺序不变）。

## 三、多文件导入慢、无法边导边看、无法终止（第 3 项）

**改前**：`importFiles` 用**模态**进度框挡住界面，把整批解析完才弹确认框，然后一次性提交；进度只有状态栏一行，取消只作用于已弹出的确认框。基线实测（6 × 5 万事件 × 6 通道，各 1.14 MB）：drop → 确认框 **1624 ms**（期间只渲染 2 帧），确认 → 样本出现 **1015 ms**。

**改动**
- 第一批文件解析完即弹确认框；确认后其余文件在**后台按顺序导入**，每个文件解析完成即提交并出现在样本栏（`streamRest`，`commitStaged(..., {activate:false})` 不抢占用户当前样本）。
- 进度框改为**非模态**（`dialog.show()`，能力检测：只有 `showModal()` 的测试桩仍走模态），显示进度条与「正在读取第 i/N 个：文件名」；新增「终止导入」按钮（沿用 `cancel()`）。
- 终止语义：已提交的文件保留，未读的丢弃，状态栏「导入已终止；已完成的 N 个文件保留」；正常结束为「批量导入完成（N 个文件）」。
- 逐文件阶段仍受同一批量内存预算约束（新增会话级 `streamBytes` 累计），不再因拆成单文件而绕过 1024 MiB 上限。

**实测**：4 个文件（各 4 万事件）投下后 **383 ms** 弹出确认框（只解析了第一个）；确认后样本数 3→4→6→7 递增，非模态进度框实时显示「正在读取 1/1：Stream_2.fcs」；结束状态「批量导入完成（4 个文件）」。6 个大文件导入中点「终止导入」→ 样本停在已完成的个数、状态栏给出终止说明、进度框关闭。

## 四、切换分组时多图板不跟随（第 4 项）

**根因**：`isolateGroupUi()` 固定把 `state.ui.plotBoard` 重建为 `layout:'single'` 且只留 panel-1；切组时目标分组的布局无处恢复。

**改动**：新增 `state.ui.plotBoards[groupId] = {layout, panels, activePanelId}`；切组时先保存离开的组、再装载目标的板（没有记录则按原来的单图起步）。恢复后若该板已显示当前样本，则把该图位设为活动面板（`focusPanelShowingSample`），避免 `syncPanel(true)` 用当前样本覆盖已保存的图位。移动样本/多选移动导致换组、删除分组时同样处理，并清理被删分组的记录。

**实测**：A 组九图（001 + 002 在 P2）、B 组四图 → 点 B 的样本显示 B 的四图 → 点回 A 恢复九图且 **P2 仍是 002** → 再点 B 仍是四图。

## 五、内置 SPILL 未默认应用（第 5 项）

**改动**
- Python：`facs.py html` 未显式指定 `--compensation` 时，若样本带 SPILL/SPILLOVER 则默认 `embedded`（并在 warnings 写明可 `--compensation none` 关闭）；`data_state='already_compensated'` 时仍为 `none`。
- 浏览器：`defaultPlan(sample)` 在样本带内嵌矩阵时给 `compensation:'embedded'`；提交信息改为「已应用 FCS 内嵌补偿矩阵（N 个检测器）」，并清掉解析阶段那条「compensation remains disabled」的陈旧警告。

**实测**
| 命令 / 操作 | 结果 |
| --- | --- |
| `facs.py html data/spill --out …`（无 --compensation） | HTML 中 `"compensation":"embedded"`，warnings 含「已按 FCS 内嵌 SPILL/SPILLOVER 启用补偿；不补偿请显式传 --compensation none」 |
| 同上加 `--compensation none` | 仍为 `"compensation":"none"`，并保留原有「embedded SPILL … disabled by the plan」提示 |
| 浏览器导入带 $SPILLOVER 的文件 | 状态栏「已导入 1 个全量 FCS；**已应用 FCS 内嵌补偿矩阵（3 个检测器）**」 |
| 导入无 SPILL 的文件 | 计划仍为 `none`，状态栏「未补偿」 |

## 六、自动化

- `node --check`：`app.js`、`fcs-import.js`、`plotboard.js` 通过；`report.css` 括号配平 0。
- `assets/workbench.html` 用 `facs.py shell --rebuild` 重建：1 852 031 字节，`asset_digest cb1a6060965eb3ac6f45ca201d94e62bb8639dfc6e843979de040814bc3c4845`；`assets/workbench.json` 同步。
- `pytest tests -q`（Windows 10.0.26200 / Python 3.13.2）：**378 passed、1 skipped，exit 0，166.67 s**；唯一跳过仍是 `test_workspace_batch.py` 的 Windows 符号链接权限限制。
- 随行为变更同步更新的三处测试预期（均为本技能自带契约测试，不是放宽实现）：
  1. `tests/test_html_packing.py`：带 SPILL 的默认报告 `state['plan']['compensation']` 由 `none` 改为 **`embedded`**，警告断言改为 `compensation is enabled by default`；
  2. `tests/check_html_dialogs.cjs`：进度框改非模态后，**点击外部不再取消**（`busy` 仍为 true、对话框仍在），取消改由 `#fcs-import-progress-cancel` 触发；
  3. `scripts/html_report.py` 的新增提示改为 ASCII 英文（中文经 CLI 子进程 stdout 在 GBK 控制台下会让 `test_installed_assets_cli_integration` 的 UTF-8 解码失败）。

## 七、边界

- 逐文件导入会产生多个撤销步（每个文件一步），撤销可逐个回退；整批一次性提交的旧语义不再存在。
- 逐文件阶段沿用同一内存预算（会话级累计），超限时该文件失败并提示，其余继续。
- 分组面板与文件通道不一致时，只有「文件是分组面板超集」这一种情况会自动裁剪；文件缺通道仍拒绝并说明。
- 切组恢复的是布局与图位；`layoutTemplates`（组图模板）本来就是按组隔离的，未改动。
