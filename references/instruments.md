# 四台流式仪配置与 WSP 导入说明

`machines.json` 是四张用户提供配置图的逐行转录，schema_version=1。`profiles` 的键为精确机器 ID；每个 `channels` 元素记录 `laser_nm`、`detector`、`lp`、`bp`、`suggested_fluorochromes`，必要时增加原文 `laser_label` 和 `notes`。源图以 SHA-256 标识，并保存在 `instrument_sources/<机器ID>.png` 供核对；未把本机附件路径写入分发包。空白单元格保留为 `null`，不猜测。

| 机器 ID | 图上名称 | 探测行数 | 源图 SHA-256 |
|---|---|---:|---|
| `lsrfortessa_x20` | LSRFortessa X-20 | 18 | `ce69f4dc079f68cb0e18106370e67af9d02218d9488ba6e7353a3dcc2475cc9c` |
| `facsaria_iii` | FACSAria III | 11 | `f39bbcd56241100bca31cc29264a9bd5503c1a60c99b23ab9f32ef418fe5723b` |
| `lsrfortessa` | LSRFortessa | 19 | `87b05c862d75b6136cad91903057b7443e30d46ceaf8bd3c3b10125da6682576` |
| `facsaria_fusion` | FACSAria Fusion | 18 | `57a511ca51bb7bbcfe9a906df6f7e8cc89ee2fc1eb032ca56c809c26493c860c` |

## 使用边界与待确认原文

- 图上的 A/B/C 是各激光光路的 detector 编号，不能单独作为 FCS 通道名；同一个字母会在不同激光下重复。`450/50` 等也不是唯一通道名。使用数据中的实际 PnN、唯一 PnS 或用户显式 panel 映射。
- `suggested_fluorochromes` 只是原图的“Fluorochromes Detected”列；不是新验证过的染料推荐，不从染料推断 CD4/CD8 等 marker，不代替单染/FMO/未染对照或补偿。
- Aria III 的 Violet 标签原文为 **405nm /375nm**，JSON `laser_nm` 保留 `[405,375]`。不能替用户选择实际波长。
- X20 的 UV-A：LP 栏是 **600LP**，BP 栏是 **670LP**。严格按栏保留，标注“LP 文本出现在 BP 栏”，不自动换栏或改成 bandpass。
- Fusion 的 UV-A：LP 栏是 **670 LP**，BP 空白。这与 X20 图不同，不能互相套用。
- X20/Fusion 保留 **Hochest 33342 (red)**（可能是拼写问题）、**7-ADD**（未静默改成 7-AAD）、蓝光 C 行 **BV515**（未静默改为其他染料）。这些疑点须核对原始仪器配置或记录。
- Fortessa Yellow-C 的 BP 原图是 **673/30**，不是常见读法 670/30；保留原文。
- X20 Blue-B 为 **540/20**，Fusion Blue-B 为 **530/30**。两图差异明确保留。
- Aria III 的 `Amcyan`、`Alexa488`、`Mitotracker`、`FP635/Far Red`、`7AAD`，Fortessa 的 `AmCyan`、`Qdot655` / `Qdot 605` / `Qdot 585` 保留原文。SSC 虽列在原图的荧光染料栏中，实际是散射信号；JSON 注记这一点但不删除原文。
- X20 图含红色方框，围住部分 UV/violet 以及 450/50/DAPI/BV421/BV450 信息；只记录有此标注，不推断额外配置、切换机制或定量性能。

## WSP 工具 API

运行前安装分发包声明的 FlowKit 依赖。本实现按本任务实际安装的 **FlowKit 1.3.2** 源码核对 `Workspace`、`Sample`、`GatingStrategy`、`Session`、`export_gatingml` 和 `parse_gating_xml`，不根据猜测调用旧版 API。

```python
from wsp_tools import (inspect_workspace, analyze_workspace,
                       export_workspace_strategy, workspace_session)

inventory = inspect_workspace("experiment.wsp", fcs_root="fcs")
summary = analyze_workspace("experiment.wsp", "fcs", "analysis/run-001",
                            sample_ids=["1"], group=None)
export_workspace_strategy("experiment.wsp", "fcs", "1", "analysis/sample-1.gatingml")
extracted = workspace_session("experiment.wsp", "fcs", "1")
# 原生、可编辑的 FlowKit GatingStrategy，而不是另一个 schema 的近似 plan
strategy = extracted.strategy
session = extracted.make_session()
session.analyze_samples(use_mp=False)
```

`inspect_workspace` 只读原始 XML 和目录/文件元数据，不加载 FCS 事件。返回样本 string ID、原始 URI、组、原始 Population/Boolean 名称与计数、完整路径、原始几何 XML、变换与补偿、缺失/重复 basename、unsupported 警告。拒绝 XML DTD/entity 声明；不解析 XML 外部实体。

`sample_ids` 可用精确字符串 XML sampleID（优先），或唯一的 SampleNode name。ID 不转换成整数，`"01"` 不等于 `"1"`。FlowKit 的 Workspace key 是 **SampleNode name**，工具保留两者映射，逐样本导入隔离的内存 XML，避免同名样本覆盖。`group` 精确匹配；与 sample IDs 同用时取交集。单样本失败不会悄悄丢弃其他样本。

FCS 查找只在显式 `fcs_root` 内：先核对解码一次的 file URI；原路径失效后可用唯一 basename 或唯一多级 URI 路径后缀。多个候选无法消歧时失败并列出所有候选，不凭遍历顺序选文件。编码错误、missing FCS、unsupported URI、unsupported gate/transform、重复 XML ID 和重复门路径均明确记录。未提供 fcs_root 时，inspect 仅扫描 WSP 所在文件夹树，不全盘搜索。

`analyze_workspace` 顺序使用 `flowkit.Workspace.analyze_samples(..., use_mp=False)`，全事件重算，不使用显示子集。输出目录必须新建或为空，拒绝覆盖。输出：

- `inventory.json`：原 XML 清单、组、解析警告、FCS 解析候选。
- `gate_statistics.csv/json`：FlowKit 每门 count、absolute_percent、relative_percent、parent 和 path。
- `count_comparison.csv/json`：root 和原始各门的 XML count、recomputed count、差值和映射状态。
- `gate_hierarchy.json/txt`：各成功样本门树。
- `provenance.json`：sample-local Transformations/spilloverMatrix 原 XML、FlowKit 导入参数、detector/matrix、补偿与变换引用、预处理口径。
- `failures.json`、`summary.json`、`manifest.json`：逐样本失败、完成状态、输入解析路径/尺寸、WSP SHA-256、软件版本和 `use_mp:false`。

FlowJo 的原始门几何经 FlowKit 转换后不一定仍是 XML 存储坐标。特别是 **EllipsoidGate 会转成近似 polygon**，不承诺计数完全一致。XML 原计数也可能是历史结果；真实差异按数值输出，不强制相等、不篡改门以追平计数。输入原 WSP/FCS 不修改，不重写 events，不额外套一遍补偿。

## GatingML 导出与后续 AI 编辑

`export_workspace_strategy` 先在独立导出副本中，将门、变换和矩阵 ID 规范化为唯一 ASCII XML ID，补齐必填的 `uncompensated` 引用，再调用 `flowkit.export_gatingml(strategy, binary_file_handle, sample_id=SampleNode_name)`，用 `flowkit.parse_gating_xml` 验证后才写出。FCS 通道原名、坐标、变换参数和门结构均保持；`identifier_map` 在 `<out_file>.manifest.json` 保存原门路径及原 ID → GatingML ID 映射，避免带空格/中文/同名门令 writer 产生非法 XML 或错误引用。几何门 complement 在 writer 中无法无损保存，明确拒绝导出。manifest 还记录来源、真实 sample ID、FCS 可用性、transform/comp 来源和 `wsp_write_back:false`。导出仅需 XML，允许 FCS 缺失，但会明确记录未加载 FCS，不能据此声称门已重算。

**不能写回原生 WSP。** 不把 GatingML 文件假扮成 WSP；WSP/FCS 扩展名和原始输入文件都不能作为导出目标。

核对的 FlowKit GatingML writer 对 **WSPBiexTransform/WSPLogTransform 没有序列化分支**，会产生没有 transform 子元素的条目。工具提前拒绝这类导出，写 `<out_file>.failures.json`，不替换为 logicle、不丢掉变换、不声称成功。标准 Linear/Log/Asinh/Logicle/Hyperlog/Ratio transform 路径可导出并验证。若源 WSP 使用 biex，可通过 `workspace_session` 提取原生策略继续编辑/分析；若要更换变换，必须显式决定、同步转换门几何并验证新计数，不能当成原策略的无损导出。

`workspace_session(..., load_fcs=False)` 支持只提取策略、原始门与出处供后续 AI 审阅。返回 `WorkspaceSession`，含 `workspace`、`sample`、`strategy`、`sample_id`、`flowkit_sample_id`、`record`、`provenance`、`warnings`，`to_dict()` 提供 JSON-ready 几何/引用记录。编辑 `.strategy` 后用 `.make_session()`，不要调用 `.workspace.analyze_samples()` 误以为修改过的独立 strategy 已自动写回 workspace。`facs_core` 的 plan 与 FlowKit-native strategy 是两套 schema，不自动猜测转换。

## CLI

```text
python scripts/wsp_tools.py --help
python scripts/wsp_tools.py inspect experiment.wsp --fcs-root fcs --out inventory.json
python scripts/wsp_tools.py analyze experiment.wsp --fcs-root fcs --out analysis/run-001 --sample-id 1
python scripts/wsp_tools.py analyze experiment.wsp --fcs-root fcs --out analysis/run-002 --group "All Samples"
python scripts/wsp_tools.py export-gml experiment.wsp --fcs-root fcs --sample-id 1 --out analysis/sample-1.gatingml
```

`--sample-id` 可重复。CLI 成功 exit 0；分析有任何选中样本失败或命令错误 exit 2，错误以 JSON 输出；部分成功也保留结果和失败清单。`inspect --out` 创建新文件，拒绝覆盖。

## 本任务验证（2026-11-10）

- Python 3.13 / FlowKit 1.3.2 编译通过；inspect/analyze/export-gml 实际 CLI 入口通过。验证产物仅放任务 `tmp/wsp-validation`，不混进分发包。
- 原始 `20190718.wsp` 选 XML ID `"1"`：10,000 事件、3 门成功；root 10,000 一致。Lymphocytes：XML 7,625 → 重算 7,584；Single Cells：6,865 → 6,819；末级门：2,590 → 2,577。两个椭圆转 polygon，差异保留，未调整边界追平。
- 原始 `28-Sep-2026.wsp`：6/6 样本、52,845 事件、120 门完成。包括 root 的 126 条对照：77 matched、49 different、0 unmapped。不能将“成功重算”理解为“与 FlowJo 完全相等”。
- 标准变换测试 fixture 的 GatingML 通过 FlowKit schema 解析，并导入重算得到同一组门计数；包含 Boolean 引用的 fixture 同样通过。fixture 的 logicle 替换仅用于 writer 测试，不声称是原 biex 策略的无损导出。
- 边界测试通过：missing FCS、重复 basename、unsupported gate 明确失败；带前导零 string ID 保留且不与普通 ID 混同；重复 SampleNode name 隔离、group 过滤、UTF-8 URI 一次解码正确；非法 URI 编码、DTD、禁止覆盖、几何 complement、biex 导出明确拒绝。检查原 WSP SHA-256 未变。
- 部分原目录 `.fcs.wsp` 文件实际在 XML 声明后含 FCS 二进制，不是有效 Workspace XML；以 invalid_xml 失败并输出 failures/manifest，不猜测修复或改写原文件。
- 不支持的门（例如 Workspace QuadrantGate 转换路径）、变换和无法映射的原始门计数会使该样本明确失败；不静默删门。上述两个真实文件不能覆盖所有 WSP 版本/格式，跨版本或复杂补偿数据仍须核对失败清单与原计数。
