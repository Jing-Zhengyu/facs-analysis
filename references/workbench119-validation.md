# 1.19.0 验证记录

状态：产品源码已冻结，专项、终版静态核验及批准的浏览器检查已完成；full02完整回归退出0，619 passed、1 skipped、0 failed。1.18.0已发布至main。
本页只记录1.19；1.15–1.18历史验证记录与数字保持原样，不作为本版通过证据。
批准范围：
- populationViews仅清理未被引用的空继承视图，保护已引用视图及真实有效视图，不删除生物门。
- 预览自身mask＋自身兼容边界＋匹配的直接子门边界；matchingChildren包含quadrant，自身边界单独处理。
- 父卡同一quadrant组只绘一次；叶卡保留自身矩形或自身sector轮廓；屏幕与导出一致。
- 应用默认top-down、可选left-right；全局state.ui.treeOrientation缺失/无效按top-down，纯树API的lr与应用保存字段区分。
- 方向随完整HTML、草稿及undo/redo保存，不写组、面板或subset字段；纯树layout默认lr保持兼容，应用显式传方向。
- 缓存键含方向；fit/聚焦和0.1–2.5缩放保留，PNG与当前方向一致。
- 手势竞态修复已落地并有以下专项通过结果；产品源码冻结，批准的浏览器检查结果见下。
Main提供的实际结果（仅覆盖所述范围；未提供的命令/日志不推定）：
- PV：12项pytest通过，39.39 s；涉及新增5项Node用例、旧PV及10项父显示包装检查，内部与包装计数不相加；PV源码已冻结。
- Overlay终版：18项Node检查、0 failed；1项pytest包装通过，0.16 s；两个调用点的plumbing均已核对。内部与包装计数不相加。
- 树方向终版：3项pytest包装通过，9.38 s；内部新增7项Node、旧pure-tree 22项及camera 5项分别记录，不与包装计数相加；不据此推定浏览器验收通过。
- 手势终版：新增26项及旧62项检查通过，2项pytest包装通过，1.72 s（`logs/pytest_gate_click119.log`）；内部与包装计数不相加。
- Main preview01已构建：HEK为12个样本、120419事件全量；immune为2个样本、内嵌200000/原始5000000事件。该行仅记录preview01构建范围，终版静态核验见下。
- 中文源码经字节检查确认无乱码，异常仅为控制台显示；未改变实际数据或生物学判门。
- full01实际结果：620 collected、3 failed、616 passed、1 skipped，477.12 s（`logs/pytest_full01.log`）；三项旧测试预期均已仅修测试并定向通过，产品未改，不据此推定完整回归通过。full02实际退出0：620 collected、619 passed、1 skipped、0 failed，469.52 s（0:07:49），win32/Python 3.13.2/pytest 9.2.0（`logs/pytest_full02.log`）；唯一跳过为workspace_batch的Windows符号链接权限限制。
- quad_app115仅修测试：共享父门stroke预期4→1、moveTo=5（四臂＋连接段），保留>100个lineTo采样、Q分类/mask、SVG四多边形/无handles/offscreen检查；14项内部检查、1项pytest包装通过，0.74 s，不相加；日志`logs/quadrant115_before.log`与`logs/quadrant115_after.log`。
- integration16首次隔离35通过、1项旧横向列布局fixture失败；仅将fixture UI显式设lr后，定向1项pytest包装通过、2.15 s；产品未改。
- groups UI原隔离检查34/36通过、2项旧fixture失败；仅将下限预期0.5改0.1并显式指定lr后，终版1项pytest包装通过、1.80 s（36项内部检查），内部与包装不相加；未改产品源码，未归为产品缺陷。
- release_final已构建；`logs/verify_final.log`退出0：两份报告全部资产、干净状态、事件不变、无外部资源及script/Worker语法核验通过。
- Main在preview与final实际浏览器中均确认原生combobox“门树排列”恰有1个，`ui.treeOrientation='top-down'`，视口标签“从上到下”；仅覆盖该控件/状态，不扩展为视觉几何或保存恢复通过。
- final浏览器1280×720导入临时QA plan（父门、4个quadrant sector及矩形，非用户数据）：7张卡projection的ownGateIDs分别指向自身，父卡child quadrant IDs为4个。
- top-down布局坐标：root(486,24)、parent(486,370)、q0(24,716)、q1(332,716)、q2(640,716)、q3(948,716)、rect(948,1062)。
- 原生控件切至left-right后：root(24,543)、parent(332,543)，四个q的x=640、y依次24/370/716/1062，rect(948,1062)；ui字段为left-right、aria已更新，缩放滑杆min=10。
- final实际浏览器1280×720、left-right、100%缩放，程序化滚动树至left=300/top=500后截图通过：QA_parent自身矩形与共享quadrant分界清晰可见，相邻QA_Q1自身sector闭合轮廓可见，各节点密度对应自身群体；21%旧截图不作轮廓证据。
- final浏览器100%另一个视口截图通过：QA_Q3自身sector及其子矩形均可见，QA_rect自身闭合矩形与自身密度清晰；批准的浏览器检查完成，归档`out/browser_acceptance119.json`。
- 导出方向及保存/undo往返已离线测试；浏览器原生文件打开/下载往返未执行，不扩展为该场景通过，也不列为追加验收要求。不声称修复用户原状态，不自动删除门或擦除分组。
- 发布状态：1.19未发布；完整回归及上述批准验收已通过，产品46项哈希保持不变。

文档代理只执行文档/版本静态核对，不执行产品测试、浏览器、网络或发布。
