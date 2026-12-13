# 伪彩密度显示形式 1.19.2

图型下拉保留“伪彩密度”为默认大点，增加“伪彩密度（细点）”。数据图型仍为 `density`，显示字段 `densityStyle` 区分 `thumbnail` 与 `native`。缺失或宽容恢复的无效值有效默认按thumbnail；严格面板配置拒绝显式非法值。

默认thumbnail使用1.19.1的标准缩略图点层，再nearest-center放大；native直接将256×256占用格投影到当前绘图尺寸，恢复引用缩略图放大前的版本。两者都用相同的原始nearest-count及50级budget/ties色阶，不更改门、mask、原始事件、补偿、变换、分母或统计。差异限浅色classic；dark、gray/viridis和其他图型不变。

本次仅新增显示选择及相应持久化、测试与说明，不发布到远程服务。选择通过普通视图、group、board、subset、树预览及完整HTML保存；SVG/PNG继承绘图选项。切换样式不创建新population view身份，不改变父显示关联。

## 像素验证

使用此前合成三团簇FCS，绘图范围FSC-A/SSC-A 0–262144，none补偿，无门，906×906点层：

- 默认thumbnail与1.19.1当前版本RGBA逐像素一致，差异0。
- 显式native与引用缩略图放大前版本RGBA逐像素一致，差异0。

两份基线仅作为任务内验证产物，不打包进skill；固定已知答案及持续测试不依赖本机绝对路径。示例对照PNG已检查，左侧保留当前大点，右侧恢复细点。

## 回归

新增Node专项7/7通过（含可选默认/native双基线）；专项与features_ui两个pytest包装2 passed，11.25 s，exit 0；features_ui内部20/20，不与包装计数相加。覆盖默认/细点已知答案、科学数组不变、Canvas/SVG/fallback、PV身份、workspace/subset隔离、board非法值、HTML往返和实际app下拉/capture/reopen/passive/tree。

浏览器以生成的合成全量工作台实际加载默认“伪彩密度”，选择“伪彩密度（细点）”后控件值为density-native，事件数20,000、比例100%不变，切回默认成功。此浏览器检查没有替代原生保存下载往返；保存重开由上述集成测试验证。首轮完整回归在兼容修订与测试同步期间执行，结果7 failed、615 passed、1 skipped（607.45 s）。失败的7项经修订后分批全部通过：新增专项＋features_ui为2 passed（11.25 s）；groups_ui＋旧缺失字段恢复为2 passed（4.00 s）；plot110＋两项integration111冻结检查为3 passed（9.13 s，冻结快照与主目录哈希一致）。失败原因分别为旧字段被物化（已改为optional）、测试DOM缺少标准style方法、旧light足迹预期和运行时源码变化；科学断言未放宽。分批覆盖623项，622通过、1跳过、无未解决失败；未重复运行整套。此前版本数字不作为本次通过结论。

旧HTML需重新生成，才能显示新增选项。
