# HTML 工作台 1.9.0 验证记录

日期：2026-11-14。本页记录最终源码、实际执行的测试、真实浏览器观察和未覆盖范围；规格及历史版本不作为本轮执行证明。1.8 历史验证保持不变。

## 最终完整回归

使用 skill 隔离环境，Python `-I -B`；pytest 临时目录、缓存和日志均定向本轮任务目录。

```powershell
$skill = Join-Path $HOME '.agents/skills/facs-analysis'
$py = Join-Path $skill '.venv/Scripts/python.exe'
& $py -I -B -m pytest "$skill/tests" -q --basetemp '<任务目录>/tmp/pytest_full_02' -o cache_dir='<任务目录>/tmp/pytest_cache'
```

最终结果：**427 passed, 1 skipped in 194.27s**，退出码 0，归档日志 `logs/pytest_full_02.log`。跳过项仍为 Windows 不允许创建符号链接的 workspace 来源定位用例；其他来源定位、只读、数值、补偿、导入、保存、异步和 UI 集成用例均执行。

首轮完整整合结果为 397 passed、4 failed、1 skipped。失败涉及旧自动补偿测试仍期待默认全通道对、模拟窗口缺少定时器与异步完成信号、分组树用例直接改父群体而未恢复对应保存视图，以及单次 Node 内存分配失败。逐项修正测试环境与新旧交互预期，保留数值精度、来源身份、原子提交和过期结果断言；曾内存失败的门树导出用例独跑通过，最终全套同样通过，没有改该导出算法来绕过测试。

执行环境：Windows 11 build 26200、Python 3.13.2、FlowKit 1.3.2、FlowIO 1.4.0、NumPy 2.5.4、pytest 9.2.0。JS 契约和实际 Worker 路由通过 Node 执行。

## 本轮模型、数值与整合覆盖

| 范围 | 实际覆盖 |
| --- | --- |
| 父群体视图 | 新 actual-app integration19 共 25 项，覆盖 P 旧坐标 A/B、新坐标 C 的同层父视图、旧链接稳定、真实 parent/mask/count 不变、换轴未建门无新视图、选中/进入区别、右侧显示父关系、保存重开/undo、root/追踪/排除/象限/数值建门及 subset。独立面板无历史返回时，验证恢复该 child 创建来源父视图；有效返回历史优先。 |
| 高亮模式 | 新纯策略 26 项，覆盖 selected/tracking 互斥与双关闭、旧双开有效追踪优先、无效追踪保留原 backgate、不在恢复时另选门、历史各种 tracking 几何、运行时 selected、普通/branch 与面板持久化。app 集成另验证被动图及面板间目标不串。 |
| 显示标签 | 新标签 15 项，覆盖 none＋SPILL、embedded/custom、already_compensated、raw/comp/transformed、PnS/PnN、前缀一次、物理 FSC/SSC/Time 与非物理 UMAP/Count 区分；merge 完成快照和 UMAP provenance 的独立方案标签、导出 metadata PnN 保留。 |
| 快速预览科学与缓存 | 新 Worker 契约 16 项；与同一固定抽样的原 Core/Overview 逐字段对拍 extents、bins、median。4 来源预热后连续 6 轮修改候选仅 4 次 inflate，所有 compact 计算使用 3000 行及稳定 raw 对象，当前态复用。覆盖 32 来源/16MiB 淘汰、超大不保留、空/非有限、边界、错误来源及正式全内嵌路径不变。原 exact 概览/Worker 28 项保留。 |
| 焦点概览 | 最终 22 项，包含焦点来源与荧光并集、排除自身/目标置首、缺通道格、稳定 pair ID、固定范围/refit、旧有效帧、12 代修改最多一个请求在途、迟到 tile/detail、抽样身份及可视区按需分箱；含真实异步请求和 rAF。 |
| 矩阵 UI 与实际 sheet | 29 项，覆盖 focus/click/键盘选择不改 revision/精度/provenance、GFP→mCherry 方向、同焦点换目标无数值请求、pending/无效草稿保留旧图及说明、单在途/latest-only、冻结范围/refit、关闭重开；强化非零 tile、计数守恒、真实 Canvas 密度绘制和占位清除断言。Apply 代码与本轮前版本字节相同，并保留全来源精确校验、原子失败和 autocomp control-data 检查。 |
| 历史回归 | 分组 UI 36 项、自动补偿 41 项及既有几何/面板/UMAP/导出/保存/追踪数值继续执行。普通组、subset branch、旧 Boolean/NOT/追踪门不因 UI 更新而删除。 |

表中模块项数为 JS 契约数量，多个可由一个 pytest wrapper 执行，不能与 427 项 pytest 简单相加。所有新增项已纳入最终完整回归。

## 真实浏览器检查

使用 ZCode 内置 Chromium 152.0.7977.130，Electron 44.7.0，Windows，1600×1000，DPR 1，浅色主题。本轮以本机 HTTP 打开自包含 HTML；事件和脚本仍全部内嵌，不进行数据上传。

实际观察：

1. 使用真实 12 样本、120419 内嵌事件报告的独立测试副本，预设已提交 embedded 补偿。左侧在组名下、门数左侧显示“✓ 已补偿”；组名计算颜色为 `rgb(53,119,152)`。主图轴为 `comp-FSC-A`、`comp-SSC-A`，门树轴说明与通道选项一致。顶部按钮可见字为“补偿设置”，完整状态仍可访问。
2. 打开补偿设置后，默认 GFP 行焦点生成 7 个其他荧光通道组合，没有 GFP 自身配对；当前组 12 个逻辑条目/12 个物理来源全部保留，表格按可视区域绘制。
3. 数值回复为每来源固定 3000 个抽样事件；实际可见格说明为“抽样共同 3000/3000；排除0；内嵌10000/原始10000”。记录到 12 次 extents 与 4 次可视来源 tiles，20 个有效 Canvas，无页面 error/unhandledrejection。
4. 修复后首次预览的数值请求区间约 **695ms**，这是从首个请求到最后可视 tile 数值回复的时间，不包含打开窗口与所有绘制成本。
5. 暖缓存下把 GFP→PE-Texas Red-A 格改为 1.00，通过页面已有 input 派发输入事件，并用 DOM 变化记录新 tile 展示。包含80ms输入防抖、数值处理及重绘，约 **1052ms**；20 个 Canvas 有效，计数说明正常，无页面错误。组已提交方案仍为 embedded，未被私有 custom 草稿覆盖。该次修改使用页面 DOM 操作，不能冒称全部原生键盘路径已人工验收。
6. 页面曾出现摘要完成但单元格占位残留。诊断副本确认 extents/tiles 已完成、`isCurrent=true`、无数值错误；可见但未聚焦时，rAF 心跳回调延迟约53.7秒，随后 Canvas 才出现。已加入一次性80ms定时器与rAF竞争的重绘后备，迟到者取消/无效；修复后真实页正常出图。停滞、迟到与dispose有新增回归，未改数值调度或增加轮询。
7. 最终交付使用另行生成的干净报告，不包含本轮测试补偿、矩阵修改、测试门或诊断代码。

浏览器记录、矩阵截图及测量日志归档在本轮任务目录。部分高层 locator 超时，打开窗口和输入测量采用页面现有 DOM 操作；其结果与未人工覆盖路径明确区分。

## 预览及正式计算边界

- 页面默认每物理来源最多3000个固定种子42事件，先从 raw 列抽样，再用原精确 `raw @ inv(S)` 和显示变换；预览的近似来自事件覆盖率，不来自简化矩阵公式。
- 所有通道使用相同来源内嵌索引。共同有限交集、median、非有限和范围外数量只对应这批抽样，不能作为完整来源的 MFI、QC 或稀有事件覆盖保证。
- compact raw 缓存最多32来源、16MiB，数值缓存32MiB、结果缓存8MiB；冷加载仍可能解压完整来源，淘汰后可重新变冷。`cache_hit` 仅表示 compact 来源缓存，不代表全部 tile 命中。
- “全部通道对”改变配对范围，仍为快速预览。无 `preview` 的 Worker 调用继续使用原全内嵌精确协议。
- Apply、普通 view/summary、单染 control-data 和候选估计不使用 compact 预览列，继续处理全部适用内嵌事件。原 FCS 全事件复算仍由 Python 执行。
- `comp-` 仅为显示前缀；PnN、detectors、门维度、变换键、事件及数值结果不改。UMAP坐标和直方图Count等非物理轴保持原名，raw未补偿不加前缀；already_compensated输入另作明确标记。

## 最终报告与资源核验

最终文件归档于本轮 `out/release_final/`。两份均补偿 none，无测试门、UMAP、subset或合并配置；真实原始来源和旧HTML保留。

| 报告 | 来源数 | 内嵌/原始事件 | 字节数 | SHA256 |
| --- | ---: | ---: | ---: | --- |
| HEK | 12 | 120419/120419 | 6925852 | `792458fa7957336198fa6ae733db4c137c2a11bff29594e94c5a5aa0e77c8b36` |
| 脾脏 | 2 | 200000/5000000 | 15049248 | `73362bd50c2b0fa3bc77effc2d52cfd904d3c8b2262801980bdce0107fe464a7` |

`verification.json` 已通过：版本1.9.0、全部内嵌脚本与样式逐字对应最终源码、所有来源事件块、各脚本及 UMAP Worker Blob 语法、无外部 script/link、固定四字补偿按钮、DisplayLabels/HighlightMode资源及干净初始状态。构建使用原工具的来源前后指纹检查，原FCS只读，没有覆盖旧报告。

文档静态核查确认版本、链接、便携路径及协议说明；1.8验证文件SHA保持不变。共享文档不包含真实事件文件或本机私人绝对路径。

## 未覆盖范围

本轮没有逐项人工执行所有几何工具、全部键盘选格、全部多组并排、暗色/窄屏/高DPR、原生文件夹拖入及 `file://`双击。父视图分支、虚线导引、多面板互斥、保存重开和导出标签以实际app合成DOM/Worker集成为主要证据；不是所有鼠标路径都已人工重复。

浏览器测量仅代表本机12来源/3000抽样的特定页面，不承诺固定耗时、任意规模、所有浏览器或峰值内存。HTTP验收不代替file验收，当前Browser接口不支持本机文件上传及file导航。原自动补偿仍需合适真实单染对照及采集背景验证，不因本轮回归获得跨批正确性保证。
