# 1.17.0 验证记录

当前状态：最终源码已冻结；导航专项与release_final02核对已通过，full03完整回归exit 0：616 collected、615 passed、1 skipped、0 failed，476.45 s（0:07:56）。full01停止及full02失败、受影响测试修正历史保留如下。

## 已确认实现范围

- 仅浅色classic密度事件样式向用户FlowJo HEK截图靠近：N≥10000时约1 CSS px，较低N保留可见性，无halo。
- 黑色1 px完整轴框、向外主刻度、按实际值格式化的K标签；主刻度间五等分次刻度仅间距≥7 px时绘制，公开ticks接口不变。
- 数值、事件mask、密度grid/smooth/`densityMax`及既有显示ceiling、补偿与变换保持不变。
- 普通FCS、通道subset与UMAP：所有工具双击已有门发起进入，保留工具。
- 仅已有门body上的点击创建冲突延迟500 ms：polygon（无草稿）、quadrant、bisect及UMAP cluster；绘制拖动立即开始。
- 有实质内容的草稿闭合优先；上下文校验与取消保护避免过期提交或额外建门。
- 合并分析保持平级局部门，不新增进入子门行为或其他功能。

## 主代理提供的实际证据

以下日志及图像路径相对本次任务目录`v117/`，不是skill内随包文件；此文档任务未独立执行产品验证。

- 绘图专项：7个pytest包装测试通过，36.95 s；最终新增1.17包装测试通过，2.54 s。日志为`tmp/focused117_final.log`及`tmp/new117_final.log`；包装与内部检查不相加。
- 真实HEK图像：主代理实际查看650×650的1.16/1.17 PNG对照，使用相同10000事件、线性FSC/SSC及0..262144范围。可见黑色完整轴框、50K主标签、10K次刻度、细小事件和暖色核心；主代理认为视觉更接近用户参照，不声称与FlowJo精确一致。图像为`out/visual/HEK116.png`及`out/visual/HEK117.png`。
- preview02原生CUA操作：先用rect工具、再用quad工具双击已有门，两次均进入`QA_existing`，保留对应工具与gate IDs、未新增额外门。该证据来自后续click-guard修改前版本，仅覆盖上述基本操作序列，不代表最终click-guard或所有工具/视图经浏览器验证。
- IAB截图两次Timeout，不记为截图或浏览器检查通过；上述PNG观察与原生CUA操作分别按实际范围记录。
- 导航专项终版：62/62内部检查通过，pytest包装为1 passed、1.08 s，日志`navigation117_pytest.log`与`navigation117_node.log`；包装与内部检查不相加。full01中的旧导航包装曾失败，随后修正polygon edge fixture并完成上述终版专项。
- full01完整回归：主代理主动停止；旧导航包装失败且click-guard源码在运行中改变，该轮不完整，不记为完整回归通过。full02结果为6 failed、609 passed、1 skipped（616 collected，505.97 s），日志`logs/pytest_full02.log`。受影响六个包装测试的授权修正仅涉及旧测试设置：补齐pointerup、受控延迟到期及空白处有效首点；数值、异步及优先级断言保留。修正后6 passed、2.80 s、exit 0，日志`logs/navigation117_affected.log`。产品源码未改。full03完整回归exit 0：616 collected、615 passed、1 skipped、0 failed，476.45 s（0:07:56），win32/Python 3.13.2/pytest 9.2.0；唯一跳过为workspace_batch的Windows符号链接权限限制，日志`logs/pytest_full03.log`。
- 首个构建历史：后续click上下文监听器源码修改使`verify_final`报告`facs-umap-view`不匹配；该轮不记为最终资产核对通过，已由下述重建修正。
- `release_final02`核对：`verify_final02.log` exit 0，两份1.17.0报告全部资产匹配、状态干净、事件不变，无外部script，script与Worker语法通过。HEK 12来源共120419事件、全量内嵌；immune 2来源内嵌200000/原始5000000事件，不能称immune全量。最终46项产品源码hash记录为`out/source_freeze117_final.json`；主代理最新核对46项仍匹配，产品源码未变，final02资产核对仍有效。
- 文档检查：便携脚本`verify_docs117.py --root <skill根目录> --final`核对版本、相对链接及当前版本证据是否仍有占位；结果保存至任务目录`out/docs117_final.log`，不替代产品验证。

[1.16验证记录](workbench116-validation.md)保持历史原文，不作为1.17通过证据。后续仅按主代理实际提供的证据更新本记录，说明适用范围与未执行项。
