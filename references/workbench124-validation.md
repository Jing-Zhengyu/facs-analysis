# 弹窗边缘、内容适配与轴数值显示 1.24.0

## 修改范围

- `dialogs.js`共享增强器：几何边缘命中继续以dialog真实外框为准；`data-dialog-edge`和`--facs-dialog-edge-cursor`使标题/控件上的光标与命中一致。八向键盘缩放按钮按滚动偏移定位于可见边缘，测量自然内容时暂时隐藏它们，避免产生额外滚动高度。
- `.facs-dialog`使用6px实边框保留可缩放区域，外框线用outline维持原视觉边界；原生滚动条操作不被缩放抢走。保留标题拖动、八向边缘/角、键盘移动缩放、视口限制、关闭回调与原生dialog语义。
- 新共享API `enhance(dialog).fitContent({force:true,minWidth})`：按当前宽度测自然高度，包含边框；可扩展/收缩，限制到可见视口并移回范围。测量后恢复临时样式，旧scrollTop按实际溢出裁定；关闭/销毁/拖动过程中安全跳过。
- 轴弹窗打开、切通道/刻度、显示Logicle帮助和必要错误后调用内容适配。Logicle最小宽560px、其他440px，复用用户宽度与视口限制。表单间距及示意图略紧凑；窄屏保留实时预览并缩小其高度。屏幕无法容纳时保留必要滚动，不隐藏超出内容。
- W/M读数最多两位小数，T/cofactor/显示上下限通常最多四位小数；很小的原强度用短有效数字，避免显示成假0。W滑杆编辑值量化到两位小数。每个初始化字段记录原始精确值和显示字符串：未编辑时解析原值，不把显示舍入写回方案；等价变换和未编辑的已存范围直接沿用原范围。

## 检查

- 共享dialog Node专项80/80，通过真实边框与原生滚动条区分、左右/底部/RTL滚动条、滚动后的按钮定位、光标状态生命周期、fitContent自然高与宽高限额/force/复位/异常恢复。
- 新`check_html_axis_fit124.cjs`16/16：长W/M/T精度保留、transformed保护不误触发、未改范围精确保留、W编辑两位小数含低于0.01的情况、可读范围显示、打开/刻度/通道/错误fit请求。
- 定向pytest3项通过（2.44s），内部包括fit124 16/16、preview123 34/34、UI22/22，不合计包装与内部数量。
- 浏览器：1438×1000下选择PE-Texas Red-A后Logicle窗560×708.39px，scrollHeight=clientHeight=696。最终1280×720下560×698.39px，top12、bottom710.39，scrollHeight=clientHeight=686，无内部滚动；显示下限为-110.8746。
- 可见右边框内3px命中`e`，dialog与输入框计算光标均为`ew-resize`，边框6px。实际右边缘拖动把宽560改为520；切linear后高432，切回Logicle自动展开到560×698.39且无内部滚动。截图在任务目录`out/preview/axis_logicle_fit720.png`。
- 完整回归：639项，629 passed、9 failed、1 skipped，593.41s。比1.23基线多一条`integration19[parent.axis-cancel-and-axis-only-do-not-create-extra-displays]`，其余8条失败集合相同。新增问题来自新建议Logicle的`inverse(1)`浮点尾差（T=100得到100.0000000000001），精度保护把该值带回线性范围，导致原视图ID无法匹配。最终仅将新建议Logicle上限改为精确T，已保存/显式范围路径不动；实测范围[0,100.0000000000001]→[0,100]、activeViewId null→P。原失败目标1/1、fit124 16/16、preview123 34/34及语法定向复测全部通过。该单行修复后未重跑整套，不能称最后整套全绿；8个既有失败仍保留。

## 数据与交付

`engine.js`、`worker.js`、`plot.js`与1.23逐字节相同，追踪配色、实时预览与缓存提速不变。四份HTML按原输入/方案重建为1.24，HEK/immune/tree/merge各12/2/1/4个事件数据块分别与1.23完全相同。核对见任务目录`out/final_verification.json`，日志和中间结果在`tmp/`。

未改原FCS、未提交或推送；浏览器验证只覆盖本机指定视口，不代替所有浏览器、所有缩放倍数或原生file://与读屏验收。保持默认主题配色。
