# FACS离线工作台1.11.0验证记录

本页记录2026-11-14主代理提供的最终执行事实，并与最终全套及报告校验日志对应。Windows 11、Python 3.13.2、pytest 9.2.0最终收集472项，**471 passed、1 skipped，耗时307.12s**。浏览器观察区分原生点击、DOM动作与公开API；Node数值/性能及DOM测试框架结果不冒充浏览器全部原生交互通过。

版本保持1.11.0，生产源码已冻结。1.10历史文件保持不变，其444 passed、1 skipped及最终文档12项/58链接静态检查仅属于1.10，历史日志`v110/logs/doc110_static_final.log`，详见[1.10记录](workbench110-validation.md)。1.9.1既往Gitea发布不覆盖本版，本轮未执行Gitea、共享或提交。

## 六项行为与协议

| 主题 | 最终行为及证据边界 |
| --- | --- |
| 空active与Add | 可见空格可active，清空后config:null，图/选择/统计不留旧上下文；single占用Add禁用/no-op，single空白填同格不扩布局，多图活动空格优先。近期复制config＋UI独立保存并重验，迟到回复/旧mask不回填。controller/整应用检查通过，真实浏览器另观察空P2与single原生Add恢复。 |
| 轻量UMAP与精确cluster | panel/single普通散点/计数不计算全部marker中位数，详细控制/marker统计只dialog。单击选cluster，双击进入保存assignment∩localparent的普通通道subset，无凸包近似；候选模型/branch/板原子提交，满格/错误不留闲置门/分支。pointer双击由自动化覆盖，真实页以公开API选择/进入。 |
| prepared run行计算 | 深冻结验证context上计算run行mask/计数/投影，只按需展开单一source完整mask并缓存一项；revision/来源SHA/表示变化失效。旧evaluate完整返回契约保留。行结果不含sourceMasks字段，旧/新身份、mask与错误对拍通过。实际测量及限制见下。 |
| 运行窗口 | 启动留窗，真实阶段/进度；关闭只隐藏、后台继续，重开同一任务状态，显式取消独立终止。实际3000行共同运行从preparing至completed保持dialog打开；运行中关窗/重开/取消由生命周期自动化覆盖。 |
| 组合工具栏 | 圈门、图形/布局、高亮/追踪三区同级，后两区与#gate-tools为兄弟，ID/监听/语义保留。结构及picker检查、实际宽窄/暗色页面观察见下。 |
| quad方形body | 仅quad canvas body方形，header固有高度，整卡不锁正方形；focus/nine/sixteen尺寸规则不改。DPR1在1280×720与2000×1100实际观察四body方形、卡片等高、无横向溢出。 |

embeddingGates v2新增cluster类型，旧v1几何读取保留。core schema-1、facs-workspace-1/version 1、plotBoard v2、populationViews v1、组UMAP v2、embeddingAttachments/subsetAnalyses v1及mergeAnalysis v2不变。cluster只描述保存run的事件，不扩大到原FCS全量，不增加独立生物学重复。

## 全套回归与真实修正

| 执行 | 收集/结果 | 耗时 | 任务内日志 |
| --- | --- | --- | --- |
| 首次全套 | 470 passed、1 failed、1 skipped | 321.22s | `logs/pytest_full01.log` |
| 修正后的最终全套 | 收集472项；471 passed、1 skipped | 307.12s | `logs/pytest_full02.log` |

首次失败揭示真实提交问题：延迟cluster进入期间，将有效run中的保存assignment改写后仍可提交。主控修正为在启动与提交边界比较完整run/model JSON内容及run对象身份，防止等待期变化；比较位于事务边界，不加入绘图热路径。最终整应用G组14/14通过（25.50s），其后生产源码保持不变。

既有测试按批准新语义更新：旧board预期不载入空active及single自动扩focus改为新空白/Add行为；integration17无验证来源绘制路径明确断言row求值结果没有sourceMasks字段，检验未分配完整source mask，没有用弱guard放宽；旧advanced启动关窗预期改为dialog保持打开。科学计数/身份/mask/分母断言保留。

唯一skip仍为`test_root_does_not_follow_symlink_outside_target`，Windows缺创建符号链接权限，与1.10相同；不据此宣称本环境实测了root外符号链接保护。

## 模块与集成结果

下列为Node内部检查/pytest包装的各自口径，不能相加当成另一套pytest总数。

| 范围 | 结果与入口 |
| --- | --- |
| A：板级 | 30项新增、25项panel110和27项既有controller检查通过；[check_html_panel111.cjs](../tests/check_html_panel111.cjs)、[test_html_panel111.py](../tests/test_html_panel111.py)。 |
| B：行模型/cluster | 13项新增、36项embedding-gates与31项group检查通过；[check_html_embedding111_b.cjs](../tests/check_html_embedding111_b.cjs)、[test_html_embedding111_b.py](../tests/test_html_embedding111_b.py)。 |
| C：轻量UMAP | 23项既有、8项新增及2项pytest包装通过（0.59s）；[check_html_umap_view111_c.cjs](../tests/check_html_umap_view111_c.cjs)、[test_html_umap_view111_c.py](../tests/test_html_umap_view111_c.py)。 |
| D：运行生命周期 | 13项新增、4项pytest检查通过（2.05s）；[check_html_umap_lifecycle111.cjs](../tests/check_html_umap_lifecycle111.cjs)、[test_html_umap_lifecycle111.py](../tests/test_html_umap_lifecycle111.py)。 |
| E：结构/布局 | 8项结构及8项picker检查通过，184个唯一ID；[test_html_toolbar111.py](../tests/test_html_toolbar111.py)。 |
| F：subset身份/mask | 14项新增、18项subset检查通过，旧/新身份、mask和错误30/30对拍一致；[check_html_subset111.cjs](../tests/check_html_subset111.cjs)、[test_html_subset111.py](../tests/test_html_subset111.py)。 |
| G：真实app集成 | 14/14通过（25.50s），真实app/controller/Worker覆盖saveHTML重开/undo及cluster事务；[check_html_integration111.cjs](../tests/check_html_integration111.cjs)、[test_html_integration111.py](../tests/test_html_integration111.py)。重开使用DOM测试框架。 |

自动化覆盖空active清空/迟到响应、single与multi Add优先级、复制来源重验、run/model变化下事务回滚、精确cluster parent交集与保存兼容、运行中关闭/重开/取消，以及完整求值与行求值的数值和错误一致性。具体浏览器操作不从自动化结果外推，见后节。

## 冻结接口

`FacsEmbeddingGates.prepare(run,model,options)`准备验证/深冻结快照；`evaluateRows(prepared,options)`给run行masks/counts，`projectRows(prepared,sourceId)`投影，`expandSourceMask(prepared,sourceId,gateId='root')`惰性展开单一source mask。`FacsGroupUmap.prepareRun`管理run身份/投影准备。旧evaluate默认完整返回保留，公开结果/上下文深冻结，可变输入不绕过校验。

`ensureCluster(model,{parent?,clusterIds,label?},run)`返回`{model,id,gate}`候选v2模型，不写全局state。UMAP mount的`getEvaluation({full:false})`、panel/single默认`getSelection({details:false})`保持轻量；dialog或显式details请求提供marker细节。`onEnterClusterSubset({runId,parentGateId,clusterIds,entryId,sourceId,groupId})`交主控准备/提交。`getCopySource`提供独立config/UI，`canAddCurrent`同时核对来源与容量；`dropPanel(ref,config,ui,{onCommit})`同步钩子将候选门/branch与放图并入同一次事务。

## Node测量与分配边界

B数值测量见`logs/b_embedding111.log`，每source为100万事件；下表单位ms，warm列为40次行求值/投影的所记测量，不解释为单帧浏览器耗时。

| run行数 | cold准备 | row求值 | warm 40次row/投影 | 惰性展开100万长度mask |
| --- | --- | --- | --- | --- |
| 3000 | 11.61 | 1.06 | 0.134 | 8.12 |
| 20000 | 57.61 | 4.05 | 0.043 | 7.89 |

cold/warm/tree路径完整source数组分配均为0；仅expand分配一项100万长度mask，重复相同展开命中缓存、额外分配0。此结果限定为仪器化路径/给定规模，不能概括为整个浏览器标签页峰值内存保证。

C UI测量见`out/c/umap_perf.json`，Node v24.19.0，实际UMAP模块＋FacsPlot，合成DOM/Canvas，像素调用为仪器化桩，每source10万事件。**不是浏览器墙钟性能**。

| run行数 | cold mount | warm显式render中位数 | selection中位数 | gesture start精确边界检查 | 24次move草稿合并中位数 | 草稿期间散点重绘 |
| --- | --- | --- | --- | --- | --- | --- |
| 3000 | 84.61ms | 8.91ms | 1.24ms | 8.46ms | 0.042ms | 0 |
| 20000 | 365.81ms | 57.61ms | 1.59ms | 61.59ms | 0.035ms | 0 |

显式render包含精确run内容边界检查；草稿microtask合并24次move。结果支持所列路径的实际测量，不承诺固定浏览器延迟、帧率、速度倍数或普适峰值内存降低。

## 最终报告与校验

最终文件位于任务`out/release_final/`。用来源数量称呼报告，不记录私有样本身份。

| 报告 | 字节数 | 来源数 | 内嵌/原始事件数 | SHA256 |
| --- | --- | --- | --- | --- |
| 12来源报告 | 7019934 | 12 | 120419 / 120419，全部内嵌 | `e3a9ab3ea261b0662120c12714a5b72b90cda073ca929581ebec5c101b2e3e12` |
| 2来源报告 | 15143320 | 2 | 200000 / 5000000，仅内嵌子集 | `f9e3e8967fabffabd4f744eeeab3972f0bfe3b5aa1a78d71a9ff7b54d87f2d52` |

`logs/verify_release111_final.log`最终退出码0：全部内嵌资产/CSS与活动源码一致、事件块未改、默认状态干净、无外部资产，全部JS及拼接UMAP Worker Blob通过node --check。初次verifier的ID正则误纳META/STATE，已修正资产过滤；该次工具自身失败不写成产品资产错误。主代理归档`out/source_manifest.json`含39项资产hash。

干净初始状态无gate/run/branch/merge/recent copy，两个全局开关false、点色blue；旧HTML与事件保持只读/原样。2来源报告普通统计只涵盖20万内嵌事件，不能表述为500万原始事件全量复算。

## 真实浏览器观察

主代理使用control-browser IAB：Windows、Chrome 152、Electron 44.7、ZCode 3.18，DPR1；预览页面在1280×720与2000×1100观察。操作方式逐项记录。

- 1280×720 quad四个body均333.5px方形，卡片419.5px等高，无横向溢出；2000×1100 quad四个body均694px方形。宽屏工具栏三区并列、间隔20px，较窄时换行，无溢出。
- 原生点击空P2，实际config=null、标题“空白图位”、count为破折号，Add启用，未显示旧统计。
- 另一次先以公开API清空single活动图，确认config:null、统计破折号及Add启用，再原生点击Add，仍为同一single，恢复此前普通通道subset的45事件且Add禁用。该清空步骤是API，添加步骤是原生点击。
- 12来源实际默认共同3000行UMAP通过原生启动按钮运行：dialog保持打开，preparing阶段及progressbar可见，并显示“可以关闭此窗口，计算将在后台继续”；完成时phase=completed、value=1，保存3000行run，dialog仍开。完成后关闭窗口保留run。运行中关闭/重开/取消仅由D的13项生命周期自动化覆盖，本轮没有逐一手工复走。
- 在真实页用公开enterEmbedding进入保存run，panel画布子级button/select/table数量为0；右侧计数250，代表该source在共同3000行run中的投影，不是全组run总数，没有普通强度统计。
- 用公开selectClusters([0])得到45/250=18%，再公开enterSelected进入普通通道subset，计数45；保存局部模型v2、type:cluster、parent:root、clusterIds含0，精确依据保存assignment。pointer cluster双击由G集成自动化覆盖，本轮未在浏览器手工双击。
- 实际选择暗色主题，在2000×1100、45事件普通通道subset页面原生关闭完成dialog后，观察暗色三区工具栏清晰且无横向溢出。此暗色观察限定该页面，不覆盖所有弹窗/布局组合。

部分Playwright点击定位曾超时，按实际情况改用DOM节点click/evaluate公开API；上述明确为原生的步骤与API探测分开，不称全部原生交互端到端通过。

主代理已归档任务内`out/evidence/quad1280.png`、`quad2000.png`、`umap_progress.png`、`umap_light.png`、`dark_toolbar.png`及`browser_verification.json`，记录页面/测量/动作范围。共享文档不包含私有绝对路径或真实样本身份。

## 保存、兼容与限制

真实app/controller/Worker的14项整应用测试覆盖saveHTML并在DOM测试框架中重开、undo及cluster/branch事务。新版embeddingGates v2保留assignment标签/parent，旧v1几何读取；source身份、mask/数值/错误对拍30/30一致。普通plan/workspace仍仅用于普通组原FCS全量复算，UMAP/cluster/subset需完整HTML及root上下文，不能脱离subset套用全部原FCS。

本轮没有实测file双击、原生浏览器导出后重开、高DPR、触屏/粗指针、Safari/Firefox；没有手工复走运行中关闭/重开/取消或cluster原生双击。自动化覆盖这些逻辑不扩大为真实浏览器对应手势通过。暗色与响应式只涵盖上述视口/页面。唯一skip为Windows符号链接权限限制。Node合成Canvas/DOM测量不是浏览器性能承诺，截图/工程测试也不证明生物学门、补偿适用或临床结论。

## 文档静态检查与归档

README标题、SKILL顶层YAML与core VERSION保持1.11.0；本次事实补充仅改四份文档，未改生产源码或版本。早期文档静态检查14项通过、56链接有效。最终检查使用任务`scripts/doc111_static.py --final`，独立写入`logs/doc111_static_final.log`，保留原`logs/doc111_static.log`；核对版本、可移植路径、链接、占位内容清除、事实摘要及1.10历史字节身份，静态检查不替代产品执行。

脚本/日志/临时文件/缓存/截图均在任务子目录，Python使用skill隔离解释器及`-I -B`，原FCS/WSP/旧HTML和历史验证只读。事实补充与最终静态检查后文档冻结；没有Gitea或团队共享操作。
