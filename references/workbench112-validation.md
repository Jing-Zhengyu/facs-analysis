# HTML 工作台 1.12.0 验证记录

2026-11-14完成本版验证。原FCS/WSP、历史报告与内嵌事件未改写；本轮未推送Gitea。[1.11历史验证](workbench111-validation.md)及更早记录仍只覆盖各自版本。

| 事实 | 实际结果与证据 |
| --- | --- |
| 执行环境与版本 | Windows 11，Python 3.13.2、pytest 9.2.0；软件顶层YAML、README与core VERSION为1.12.0。浏览器为ZCode IAB Chromium 152，DPR1。 |
| 完整回归 | skill隔离Python以`-I -B -m pytest tests`运行，basetemp与cache_dir均定向任务目录。最终收集491项，**490 passed、1 skipped，355.22s**，日志`logs/pytest_full02.log`。唯一skip为Windows不允许创建符号链接的既有测试。首次全套480 passed、1 failed、1 skipped，358.62s；失败为旧toolbar测试断言只有quad可新增尺寸规则，新增dual后已修正为只允许quad/dual，不放宽其他布局保护。 |
| 双图布局 | `single,dual,focus,quad,nine,sixteen`顺序，dual标签“双图”，count2/cols2/slots1，左右等宽，画布主体方形、标题固有高度。双图专项Node与pytest均9/9通过，pytest耗时5.42s；旧picker8/8、plotboard27/27通过。 |
| 板级行为与保存 | 专项覆盖空格活动、第二格自动填图、同groupId＋逻辑entryId同步、隐藏配置保留、HTML状态保存重开及undo。DOM测试框架重开不等于原生文件重开。 |
| 首次下级门的父显示 | 新增10项实际app/controller/Worker测试通过，连同既有1.6/1.7整合入口64 passed，141.11s。唯一未用非root主视图原位更新并保留ID；已有分支、当前组跨来源UMAP显式/null/provenance挂载保留旧视图；root行为、subset隔离、gateViews、几何和mask/count断言保留。旧childA→换轴→childB的分支fixture保持不变并通过。 |
| 浏览器双图 | 以原生布局select选择dual：2000×1100下两卡同Y=319.1875、宽695.5、高779.5；1280×900下同Y=389.59375、宽335.5、高419.5。两个视口均无页面横向溢出。截图`out/evidence/dual2000.png`、`dual1280.png`。 |
| 补偿矩阵展开 | 实际12通道矩阵在1280×900下12行全部自然展开，clientHeight=scrollHeight=tableHeight=559px，max-height/max-block-size为none。矩阵overflow-x:auto、overflow-y:hidden，clientWidth1166px/scrollWidth1307px，保留左右滚动。外层对话框clientHeight882px、scrollHeight1819px，整体可上下滚动。原生点击补偿设置后测量，滚动外层至矩阵并截图`out/evidence/matrix_expanded.png`。仅CSS显示变化，不改系数、输入精度或补偿公式。 |

最终报告位于任务`out/release_final02/`；早先preview01与release_final未包含最后追加的矩阵高度变化。

| 报告 | 字节数 | 来源数 | 内嵌/原始事件数 | SHA256 |
| --- | --- | --- | --- | --- |
| 12来源报告 | 7022603 | 12 | 120419 / 120419 | `1205b238c99436a5e60125d89b88fa2000abc540d19c70f4355bfdd91707e3f5` |
| 2来源报告 | 15145989 | 2 | 200000 / 5000000 | `0597914241047a458b542ded124273e78b445d1bf070ca3540017d9272d1c5b1` |

`logs/verify_release112.log`退出0：全部内嵌资源/CSS与活动源码一致、事件块不变、干净初始状态、默认多图开关关闭、无外部资产、全部JS及组合UMAP Worker语法通过。2来源报告统计仍只代表适用20万内嵌事件，不能当作500万原始全事件结果。

本轮未实测file双击、原生下载后重开、触屏/高DPR、其他浏览器或新的人工深层圈门链；父显示数值与保存证据来自实际应用的DOM整合。矩阵和双图观察限于上述HTTP Chromium视口。原始数据与历史验证保留，输出、日志、缓存和截图归档于任务子目录。
