# FACS离线工作台1.10.0验证记录

本页按2026-11-14主代理提供的最终执行结果、全套测试日志和报告校验记录整理。最终回归收集445项，**444 passed、1 skipped，耗时243.06s**。真实浏览器检查涵盖部分工作台操作、最终布局/控件及生产绘图模块；操作混合DOM动作与公开API，覆盖范围如下，不表述为全部原生交互端到端通过。

1.9.1既往Gitea发布仅覆盖1.9.1；1.10.0尚未发布或共享，本轮未执行Gitea操作。历史[1.9.1记录](workbench191-validation.md)、[1.9记录](workbench19-validation.md)及更早记录保留各自版本/环境边界，本次未改写历史验证。

## 行为与保存边界

| 主题 | 1.10.0行为 |
| --- | --- |
| 自动填子图 | `state.ui.autoFillSubplots=false`默认关闭，single隐藏选项但保留值。仅显式forward enter不同群体保留父图config/UI、填当前可见空子图并激活；按实际视觉先列后行，排除P1及active，不扩布局、不覆盖、不用隐藏格。满格整次enter为no-op。create/select/统计、back/breadcrumb/root/restore、同population换视图不触发。UMAP进入subset的分支建立/复用与填图原子提交，无空位不新增分支。 |
| 同步换样本 | `state.ui.syncSampleSwitch=false`默认关闭。按切换前可见config的同groupId/同逻辑entryId匹配，全部切同一个目标entry；身份/source/run成员全部预检，纯回调无全局写，结果收齐且上下文有效后一次提交，任一失败整批不变。其他逻辑副本/样本/组及隐藏图不跟随，跨组显式选择只影响发起图。键盘、左侧同组、面板按钮/下拉共用板级路径。 |
| 轴标题/导航 | 实际绘制字体像素测量，按真实画布余量显示全称，空间不足才缩字/省略，fullText保留；点击层复用axisLabels指标。导航按钮40 CSS px、粗指针46 CSS px，位置计数14px；最终题头用两行grid放置标题/菜单及导航，响应式换行。 |
| 稀疏点/配色 | 有限父群体事件数驱动点alpha/直径，0不绘点；dotPalette为blue/teal/purple/orange/gray，与密度classic/viridis/gray独立。配色入口只密度/点图显示，等高线/直方图/UMAP隐藏；不改UMAP保存颜色。Canvas/fallback/SVG嵌入/PNG共用像素样式，密度只绘真实事件足迹，不改数值/事件位置/范围/mask/分母。 |

两项开关只存全局UI，不进组plan/组view/plotBoard未知字段，完整HTML和undo/redo保留。dotPalette按面板/视图保存；旧字段缺失仍可省略，读取为blue，显式值保留于currentView/gateViews/views/populationViews。单改配色不新增生物门或重复population view。

软件版本保持1.10.0；core schema-1、facs-workspace-1/version 1、plotBoard v2、populationViews v1、组UMAP v2、embeddingGates/embeddingAttachments/subsetAnalyses v1及mergeAnalysis v2等协议未升级。旧Boolean/NOT/追踪门、旧run读取及Python/WSP接口沿用原边界。

## 全套回归与模块证据

环境为Windows 11、Python 3.13.2、pytest 9.2.0。主代理使用skill隔离Python的`-I -B -m pytest`入口运行完整tests，临时目录/缓存/日志定向任务子目录；实际stdout保存在任务内`logs/pytest_full02.log`。

| 执行 | 收集/结果 | 耗时 | 任务内日志 |
| --- | --- | --- | --- |
| 首次全套 | 427 passed、3 failed、1 skipped | 209.60s | `logs/pytest_full01.log` |
| 修正测试fixture后的最终全套 | 收集445项；444 passed、1 skipped | 243.06s | `logs/pytest_full02.log` |

首次3个失败均通过修正测试fixture解决：dialogs原先仅等待100次setImmediate，不足以覆盖原生crypto/gzip，改为有界完成条件检查；features补齐isMulti/activePanel模拟与dotPalette键；integration16在density模式先选择viridis，再切到会隐藏配色控件的contour。最终全套无失败。唯一跳过是既有`test_root_does_not_follow_symlink_outside_target`，原因是Windows无创建符号链接权限，不能据此声称该环境实测了root外符号链接保护。

以下为模块级执行口径，Node断言数、pytest包装用例和全套收集数不能相加当成另一套测试总数。

| 范围 | 实际结果与入口 |
| --- | --- |
| A：板级controller | 25项新增与79项既有controller检查通过；入口包括[check_html_panel110.cjs](../tests/check_html_panel110.cjs)及既有plotboard/panels/panel16检查，pytest包装为[test_html_panel110.py](../tests/test_html_panel110.py)。 |
| B：绘图 | 自有检查20项通过：19项运行时合同＋1项修改前数值/布局基线；另7项focused pytest通过。入口为[check_html_plot110.cjs](../tests/check_html_plot110.cjs)、[test_html_plot110.py](../tests/test_html_plot110.py)及既有preview/geometry/advanced/display-labels回归。 |
| C：枚举/持久化 | 14项dotPalette枚举与持久化检查通过，入口为[check_html_dot_palette_persistence.cjs](../tests/check_html_dot_palette_persistence.cjs)和[test_html_dot_palette_persistence.py](../tests/test_html_dot_palette_persistence.py)。 |
| D：整应用集成 | 14项整应用检查通过，使用实际controller及Worker路径，覆盖saveHTML重开/undo、预备分支事务与同步切样本原子性；入口为[check_html_integration110.cjs](../tests/check_html_integration110.cjs)、[test_html_integration110.py](../tests/test_html_integration110.py)。日志为`logs/d_pytest110_final.log`。 |

板级及整应用自动化覆盖可见空位顺序、P1/active排除、父图保留/子图激活、满格不写、enter与create/select/back/samepopulation view区分，以及UMAP→subset无空分支/成功提交。同步路径覆盖同groupId/entryId的匹配、同目标entry、逻辑副本/其他样本/隐藏格不跟随、成员/来源失效或迟到回调时整批不提交，以及普通与UMAP/subset上下文的差异。自动化涵盖键盘、左侧同组与板级接线；真实浏览器只执行下节明确列出的部分入口。

## 最终冻结接口与绘图边界

板级接口为`emptySubpanelIds()`、`canEnterEmpty()`、`enterIntoEmpty(config,ui,{onCommit})`、`stepSample(ref,direction)`与`selectSample(ref,entryId)`；同步路径使用纯onSampleSelect，branch/undo由同步提交钩子并入同一次事务。无空位false且无板写，成功使用auto-enter或sync-sample-change原因提交。

绘图模块内部版本为1.2.0，集成软件版本仍为1.10.0。`draw().axisLabels`返回实际text/fullText/fontSize/fontFamily/font/availableWidth/center/width/rotate/color/bounds/measurement，主控点击层复用这些指标。`dotPalettes()`返回五种独立点色选项，`pointStyle()`按有限父群体事件数输出样式；`draw().highlight_count`为只读的当前父mask内有限高亮数，包含范围外事件，不改原判门成员。

| 有限父群体事件数 | alpha | 直径（CSS px） |
| --- | --- | --- |
| 0 | 0，不绘点 | 不生成事件像素 |
| 1–10 | 0.94 | 3.0 |
| 11–100 | 0.90 | 2.8 |
| 101–1000 | 0.84 | 2.4 |
| 1001–10000 | 0.68 | 1.9 |
| >10000 | 0.55 | 1.5 |

密度显示对256级显示LUT作主题ink校正，目标最低背景对比度3.05，不改palette()本身、分箱/平滑数值、sample-density或log1p归一。点图在所有事件数下均以PNG嵌入SVG，Canvas/image/no-DOM fallback共用RGBA像素；此处不承诺逐点矢量SVG。

B的自动化检查包括0/1/10/100/12000事件像素一致性、100000事件重叠、全部5种点色及全部256级密度颜色的明暗主题对比；PNG签名/chunk CRC/DEFLATE/RGBA解码与Canvas/fallback结果对照；长Unicode轴标题/字体元数据、mask/有限/范围外计数/坐标往返，以及修改前grid/smooth/levels/histbins/counts/layout/contour和hist路径基线。高亮及UMAP保存颜色保持的断言通过。这些Node表面/编码器替身结果与真实浏览器观察分开记录，不用截图证明数值正确。

## 最终报告与资产一致性

主代理的`logs/verify_release110.log`记录两份最终报告。下表用来源数量称呼报告以避免私有样本标签；文件字节数及SHA256用于对应实际产物，不代表重新读取原FCS全量分析。

| 报告 | 字节数 | 来源数 | 内嵌事件/原始事件 | SHA256 |
| --- | --- | --- | --- | --- |
| 12来源报告 | 6965122 | 12 | 120419 / 120419，全部内嵌 | `b1a2c44b0dfc6ae074fa44d2d91d87014bdd97bbfcedecba0c38ec99dd215730` |
| 2来源报告 | 15088508 | 2 | 200000 / 5000000，仅内嵌子集 | `5754184b2b862bd6c4b5cbffffe8dab51096afccafbbfea16b6bb0ad719503ff` |

最终报告位于任务`out/release_final/`。校验脚本确认内嵌全部资产及CSS与活动源码一致、无外部资产，所有JS及拼接UMAP Worker Blob通过node --check。原旧HTML未被修改，事件块保持完全相同；最终报告初始状态无门、UMAP/subset/merge分析，两个开关false、默认点色blue。2来源报告的普通计数仍只描述20万内嵌事件，不能称为500万原始事件全量结果。

## 真实浏览器观察

主代理使用control-browser的IAB环境：Windows、Chrome 152.0.7977.130、Electron 44.7.0、ZCode 3.18.2。工作台主要视口1600×1000、DPR1；额外布局检查1100×900、DPR1；生产plot.js独立Canvas QA为1280×720。工作台通过预览/最终URL打开，未以file双击执行。

- 真实事件报告中，通过DOM动作保存数值矩形门，确认建门没有自动填子图；随后在真实页面调用公开`FacsWorkbench.enterPopulation`，观察P1仍为root、左下P3进入门并成为active，P2/P4仍空，符合先列后行。此进入动作是公开API调用，不是原生双击手势证据。
- 通过DOM点击同步checkbox，再调用公开`board.stepSample`，P1/P3切到同一目标entry且分别保留自身门。此观察不扩展为所有样本入口都完成了原生点击端到端验收。
- 最终CSS的sixteen页面在1600px宽下观察到40×40px导航按钮、14px位置计数，标题/菜单首行、导航次行，页面无横向溢出。1100×900下明确选择并核验layout=sixteen，computed board columns为300px 300px且无横向溢出；早先看似single的resize截图未计入sixteen证据。
- 实际快照确认single隐藏多图开关、multi显示；点色select包含五项。最终release URL确认软件1.10.0、plot内部1.2.0、默认flags false，contour的paletteHidden=true。
- 生产plot.js实际Canvas QA中，合成1/10事件在light/dark的dots及density均可见，包含gray/viridis。长comp-Green与mCherry轴标题在11px下保留全文，测宽分别196.13px/221.55px，可用宽435px/239px，元数据保留完整字符串。这是显示可读性检查，不是临床/生物学结论。

部分Playwright通用/role/check/click操作曾超时，主代理随后用DOM节点click与evaluate公开API完成上述观察。因此记录保留实际动作方式，不称为全部原生交互端到端通过。浏览器环境偶尔回到旧URL，含糊的旧页paletteHidden=false观察已排除，结论采用最终URL重新确认的true。fullPage截图拼接有部分重复内容，完整轴名同时由文本/测量元数据确认，不单靠拼接图。

主代理指定的截图归档名为任务内`out/evidence/sixteen_1600.png`、`out/evidence/sixteen_1100.png`、`out/evidence/sparse_plot_qa.png`；文档不包含私有原始数据或本机绝对路径。

## 保存、撤销与兼容

D的整应用自动化使用实际controller/Worker，执行saveHTML并在DOM测试框架中重开，覆盖undo、全局开关及dotPalette保存、预备branch事务与同步失败整批回滚；C另验证枚举、嵌套视图持久化及旧缺字段兼容。缺失dotPalette读取为blue且允许保持省略，density colormap与dotPalette独立；开关只属全局UI，branch/run身份按各自协议保存。

此重开结果来自DOM测试框架，未执行原生浏览器下载文件再重开。普通plan/workspace仍仅供普通组原FCS全量复算，不承载UMAP圈选root mask、subset分支或merge局部门；继续编辑这些分析依赖完整HTML。

## 明确未覆盖范围

本轮未实测真正file双击/本地权限、原生浏览器下载及重开、触屏/粗指针46px交互、高DPR、Safari/Firefox、完整应用暗色主题，或新增完整手工UMAP建门/进入流程。UMAP→subset事务等由自动化覆盖；合成plot QA的dark Canvas可见性不扩大为完整应用暗色主题已验收。1100px响应式结论仅对应明确选中并核验的sixteen页面，不推及全部窄视口。

唯一全套skip为Windows符号链接权限限制。通用定位器超时、旧URL回跳及截图重复已如上记录，不能将API/DOM替代操作包装成完整原生手势验收。所有测试只支持所列工程/数值与保存边界，不证明生物学门合理、补偿适用或临床有效；不保证固定延迟或跨浏览器兼容。

## 文档与证据维护

顶层SKILL YAML、README标题及core VERSION均为1.10.0；本次事实补充不改版本或生产代码。前次11项文档静态检查通过，50个本地链接有效、文档无私有绝对路径，core相对任务基线仅VERSION变化。最终文档使用任务内`scripts/doc110_static.py`检查版本、可移植路径、本地链接、占位内容清除及事实摘要，日志为`logs/doc110_static_final.log`；该静态检查不替代产品回归或浏览器验收。

所有执行日志、缓存、临时文件和截图归档均位于任务子目录；运行Python使用skill隔离解释器及`-I -B`。FCS/WSP/旧HTML只读，历史验证保持不动。事实补充完成后文档再次冻结，不触发Gitea或团队共享。
