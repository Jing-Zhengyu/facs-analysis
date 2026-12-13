# FACS 工作台 1.8.0 发布验证

日期：2026-11-14。记录本轮最终源码、实际执行的测试和浏览器路径；不将实现规格或历史版本的结果当作本轮证据。1.7 历史验证保持不变。

## 最终完整回归

使用 skill 隔离环境，Python `-I -B`，pytest 临时目录、缓存和日志均定向本轮任务目录。最终命令模式：

```powershell
$skill = Join-Path $HOME '.agents/skills/facs-analysis'
$py = Join-Path $skill '.venv/Scripts/python.exe'
& $py -I -B -m pytest "$skill/tests" -q --basetemp '<任务目录>/tmp/pytest_final' -o cache_dir='<任务目录>/tmp/pytest_cache'
```

最终结果：**397 passed, 1 skipped in 149.21s**，退出码 0。唯一跳过为 Windows 主机不允许创建符号链接的 workspace 来源定位用例；其他来源定位、原始文件只读、补偿、FCS 解析、保存、异步与数值用例均执行。最终日志归档名为 `logs/pytest_final.log`。

前一轮完整回归同样为 397 passed、1 skipped。最初完整整合有 10 项失败，原因包括测试 DOM 未从新模板识别 select、树布局夹具仍使用旧 254px 高度、合成来源的两份表示通道顺序冲突，以及打包测试漏登新 script ID。逐项修复夹具和资源映射，保留原数值精度、来源冲突、异步安全和不可变导出断言。原生布局已采用静态 markup，移除无必要的重复 JS 增强调用。

执行环境：Windows 11 build 26200、Python 3.13.2、FlowKit 1.3.2、FlowIO 1.4.0、NumPy 2.5.4、pytest 9.2.0；Node 用于离线 JS 契约、模拟 Canvas 和实际 Worker 路由测试。

## 本轮覆盖

| 范围 | 实际验证的内容 |
| --- | --- |
| 共同 UMAP 身份与输入 | 31 项模型检查，包括不同来源同 index 0、pair 重复拒绝、来源 SHA/表示、真实 `scope:subset` 格式、逻辑副本去重及 3,888 组均衡配额组合。保留旧 embedding-gates 36 项检查。 |
| 共同计算与任务 | 67 项 JS 检查覆盖全组启动快照、0–2 个单来源有限行、联合 z-score、高维 k-means++ 与真实 vendored UMAP Worker、事件顺序、来源标签、allocation/非有限/空输入说明、立即关窗、jobHost、取消/迟到回复及成功不弹窗。 |
| 子集通道引擎 | 18 项科学契约覆盖非连续内嵌索引、A/B 同 index 0、raw/comp/transformed 子门和统计、子集分母、等计数不同 mask 缓存隔离、非法 mask 拒绝、普通无子集计算不变与 v1 兼容。 |
| 面板 | 23 项 UMAP view、39 项 editable panel、27 项既有 plotboard 检查覆盖明确来源投影、固定 origin、样本选择/循环、首笔、panel/single 紧凑模式、无滚轮缩放、局部门编辑、owner 数值窗口和完成快照导出。 |
| 合并分析 | 最终 51 项 JS 检查覆盖共享组/群体/视图、至少两项不同 entry、全部行有效、已知冲突阻止/缺信息标未知、同分支逐来源 mask、v1 完整 legacy/needsReview、门 scope、全内嵌计数、显示 cap、非有限值、异步和导出；最终增加隐藏编码 ID 的显示断言。 |
| 布局与预览 | 15 项新 preview、8 项 picker 检查，以及既有几何回归：五种正确布局、原生 fallback、默认绘图输出一致、242×232 预览、字号、范围和 mask 不变。 |
| 实际 app 集成 | 新增 12 项检查覆盖隐藏分母不影响 Median/count、joint 身份隔离、UMAP 换样本、进入正常通道并建门、`saveActive` 不改普通 plan、冻结表格 mask、保存重开/undo/redo、UMAP/subset batch、严格 merge/branch merge 和内嵌 PNG 的 SVG。旧 UI/分组/异步/打包检查继续保留。 |

模块项数是各自的 JS 契约数量，部分通过同一个 pytest wrapper 执行，**不可相加当作 397 项之外的独立 pytest 数量**。完整最终回归已包含本轮新增测试。

## 实际浏览器路径

使用 ZCode 内置 Chromium 152.0.7977.130（Electron 44.7.0），Windows，1600×1000，DPR 1，浅色主题。本轮使用本机 HTTP 打开自包含 HTML；事件、样式、脚本和 Worker 代码仍全部内嵌，CSP 禁止数据连接。

实际执行与观察：

1. 真实 12 样本报告正常启动，默认 UMAP 设置显示“全部 12 个逻辑样本 / 12 个物理来源（一次共同运行）”，不依赖左侧当前单选。
2. 为验收将全组总 cap 设为 200，通过页面运行按钮启动；弹窗立即关闭，顶部与数据来源/补偿同行显示任务阶段。任务完成保存一份 v2 group run，包含 12 个来源、12 个 entries、200 个坐标，各来源分配 16–17 个事件。完成后没有打开结果窗口，顶部任务条已隐藏。
3. 通过页面公开控制器将真实 run 放入主面板，随后真实鼠标操作统一“矩形”工具并在 Canvas 拖动，生成 UMAP 局部门；当前样本为 9/17=52.94%，普通组 plan 门数仍为 0。
4. 点击真实“进入群体”按钮进入 `kind:subset`，轴为 FSC-A × SSC-A，画面显示 9 个来源事件；没有绘图错误，普通组 plan 门数仍为 0。
5. 点击组内下一样本按钮，配置改为下一 entry/source，保留同一 run 和 branch；批量检查随后显示前两个样本各 9 和 6 个子集事件。多来源共同几何不会借用代表样本的事件索引。
6. 从该通道分支打开合并页，实际可见共享分组、输入群体、共同坐标与两样本行，已进入逐来源子集请求路径；正式合并全量结果和导出完整性由上表的数值/集成测试验证。后续仅显示补丁将内部编码 branch/run ID 移入详情，不改变计算。
7. UMAP 主图容器实际为 1001×580，scrollHeight 等于 clientHeight；四图布局 UMAP 为 493.5×248，`mode:panel`，无复杂内嵌控件、无内部滚动条。四图布局通过真实原生 select 切换成功。
8. 原生布局独立 fixture 实际确认 `base-select`、SVG 镜像及收起宽度：单图约 83.5px、focus 约 138.9px，箭头 margin 为 0；242×232 Canvas 的轴和点已通过实际像素读回确认。主工作台截图也确认统一工具栏与紧凑 UMAP。
9. 最终浏览器切回干净的 1.8.0 HEK 报告，确认内嵌初始状态无 UMAP 或子集分析。

浏览器证据归档包括 `out/umap_main_browser.png`、布局独立 fixture 截图与任务记录。部分结果放入和状态检查使用公开控制器/API；矩形启用、Canvas 拖动、进入、样本切换、批量/合并标签及布局选择使用浏览器实际操作。不得将控制器操作描述为所有原生拖放均已人工通过。

## 最终报告核验

两份报告均从明确的原 FCS 路径重新打包，补偿为 none，原 FCS/WSP 和旧版 HTML 保留。最终输出位于任务归档 `out/release_final/`，没有测试门、UMAP、子集分支或合并页测试设置。

| 报告 | 样本数 | 内嵌/原始事件 | 字节数 | SHA256 |
| --- | ---: | ---: | ---: | --- |
| HEK | 12 | 120419 / 120419 | 6889086 | `2439d774929d1130d9d0f8bdf19280df423484ee38f54eae7900a45f93598612` |
| 脾脏 | 2 | 200000 / 5000000 | 15012482 | `282d647441b7ad6bf99d9262a972a76fb06a041b6614a85fb0cc08cfb5fac38d` |

`verification.json` 确认：版本 1.8.0、所有内嵌脚本/样式与最终源码逐字相同、每来源事件块存在、全部脚本及联合 UMAP Worker Blob 语法通过、无外部 script/link 资源、顶部任务 host/布局图标/合并标签存在、初始状态干净。构建与核验日志归档为 `logs/build_final.log`、`logs/verify_release18.log`。

## 数据与保存边界

- UMAP 使用共同运行的有限、固定抽样输入。逐样本投影仍只代表该样本进入 run 的事件，不代表原 FCS 全量；身份是来源＋内嵌索引。
- UMAP 圈选后的普通通道门保存在独立 branch，原组 plan 不变；分支 root/%total 是相应来源子集，常规强度取 branch 的 raw/comp 值。UMAP marker 统计另用保存的 transformed、z-score 前数值。
- 同组共同计算让坐标、Cluster 编号及圈选定义在本次 run 内共享，不自动给出细胞类型，不校准采集批次，也不增加生物学重复。
- 完整 HTML 保存共同 run、局部门、挂载、通道分支、三种面板和合并状态。普通 plan/workspace 只复算普通 FCS 方案，不能将子集通道门脱离其 root mask 应用于原 FCS 全量。
- UMAP SVG 仍是内嵌 PNG 的栅格包装；合并 SVG 使用独立绘图模型。

## 未覆盖范围

本轮未逐一人工执行全部几何工具、原生文件/文件夹拖入、file:// 双击、所有 PNG/SVG 下载和完整浏览器保存重开；后两类保存/导出有自动集成证据，不能等同于所有本机路径已人工通过。浏览器接口不支持本机文件上传及 file:// 导航。

深色、窄屏、所有 DPR、55% 树缩放的可读性主要由尺寸/绘图契约覆盖，本轮未逐项做真实视觉验收。布局键盘自动化未可靠推进选项，未计为端到端通过；控件继续由原生 select 负责键盘行为。大组最大 20000 UMAP 行、所有设备性能及内存峰值未做全面实机基准。自动补偿仍需足够真实单染对照验证，不因本轮 UI/数值回归获得实验正确性保证。
