# FACS HTML 1.7.0 验收记录

日期：2026-11-14。覆盖本轮弹窗标题栏、普通群体自身预览/根图卡、UMAP面板与run-local门，以及独立合并分析。只记录本次源码、测试和已实际执行的浏览器路径；不将批准规格视为执行证据。

## 最终完整回归

使用skill隔离环境、Python `-I -B`，测试缓存/临时文件/日志定向任务目录。最终完整结果：**380 passed, 1 skipped in 132.67s**。唯一跳过仍为Windows主机不允许创建符号链接的workspace来源定位用例；其余来源匹配、无覆盖写入、pathless恢复、数值与交互用例均执行。

初轮整合有5项旧共享测试/夹具失败，主要涉及旧“父群体预览/compact root”断言、typed `kind:'fcs'`配置和共享DOM桥接变化；逐项更新后保留数值、原子提交和竞态断言。测试发现的实际问题包括：根节点导出误入NOT分支、UMAP节点沿用普通卡字段、合并页追加在旧门树之下、旧树异步绘制跨标签，以及未经来源验证的附件拖入标记。主控修复后增加定向回归。

主要证据：

- 64项dialog/import夹具：完整titlebar/actions重排、bare heading包装不复制标题、关闭/重置事件保留、dispose恢复DOM顺序、顶部padding与north strip移动、角/侧/底缩放、控件排除、键盘/最小尺寸/视口限制、owner取消、原生closedby及后备路径。
- embedding-gates 36项纯模型检查：run-local矩形/多边形/手绘/椭圆/排除及嵌套、稳定ID、删除级联、实际`eventIndices`映射、来源表示/SHA与范围、run/来源冲突、缺失/未经验证来源只读、组隔离、不可变provenance、父显示挂载、改名和删除tombstone、同名新门不重连。
- UMAP PlotView 14项检查：typed config与origin固定、不回退active样本、共享颜色绘图、cluster选择/中位数、几何和控制柄编辑、局部导航、PNG与内嵌PNG的SVG快照、异步旧绘制隔离、launch parentDisplayId、worker来源字段防篡改、dark callback；同时保留27项plotboard、34项panel、13项panel16及既有advanced/UMAP/cluster检查。
- merge-analysis 31项检查：初始两行与增减、逐行自身group plan/population、实际PnN交集、comp值之后统一显示变换、Y无=直方图/双通道二维、共享bins和归一化、全内嵌计数/有限与非有限、显示点上限不影响统计、平级几何/排除/阈值、拖动/精确编辑、无追踪或下钻、来源删除/移动/方案变化、控制监听清理、有界缓存、迟到回复和PNG/SVG固定快照。
- integration17 18项实际app事件检查：root→A→B各卡自身mask/轴/范围、root和同层root-view卡、root-only/完整PNG导出、UMAP树及右侧拖入、run-event映射、active面板恢复与HTML重开、父门删除tombstone、迟到FCS回复、UMAP激活下的合并页、快捷键不改普通plan、标签切换和未经验证来源的入口保护。
- 最后新增的2项保护单独定向通过：切合并页时旧canvas断开且延迟worker回复不能再绘制；unverified UMAP保留只读坐标，但树/列表均无拖拽载荷。最终全套已包含它们。

普通FCS判门/补偿算法、范围边界、全量/内嵌子集约定、分组删除/撤销、FCS解析/保存及既有异步安全检查继续保留。

## 实际浏览器检查

使用内置Chromium和本机HTTP托管自包含HTML，1600×1000视口；事件和模块仍全部内嵌，CSP禁止数据连接。

实际操作与观察：

1. 页面正常启动，并在统计表右侧显示“合并分析”。未建门时，底部门树出现真实“全部事件”图卡，使用10,000个内嵌事件，轴为FSC-A×SSC-A，计数100%。
2. 合并页初始化两个不同HEK样本，逐行root输入和有限坐标均10,000，颜色分别为蓝/玫红，无错误；Y空时为histogram。真实页面检查发现旧树DOM残留，已修复首次进入清空和异步代次；自动定向回归确认旧canvas断开。
3. UMAP窗口使用新titlebar/action分组；实际DOM矩形核对关闭与重置按钮**不相交**。同一视口中关闭约49.78×32px、重置约63.91×32px，二者间有间隔。
4. 通过现有UMAP设置，以200个真实HEK事件运行离线UMAP/聚类成功，未报错；保存了来源representation、SHA、启动plan和root挂载。
5. 将该真实run送入主面板，配置为`kind:'umap'`并固定origin，专用编辑器挂载成功；普通plan门数仍为0。通过实际挂载控制器提交矩形局部门，计数为**65/200，32.5% run**，树投影有run和局部门节点；普通plan仍0门。

### 手工覆盖边界

本机高层locator若干次超时，部分入口/提交使用页面已有DOM或公开控制器激活来核对真实渲染/状态。因此不把它们冒称为全部原生鼠标拖放通过。UMAP附件的原生拖拽、UMAP画布第一笔和全部几何、合并页每种工具与导出、顶部真实鼠标拖动在本次主要由确定性DOM/Canvas/Worker测试覆盖。末次UMAP面板截图请求30秒超时，未作为视觉通过证据，也没有反复重试。

当前Browser Use接口不支持本机文件上传和file://导航，资源管理器原生拖入/文件夹/文件选择器及双击离线file://仍未完整手工覆盖；之前真实FCS数组与FlowKit逐值对拍、导入/枚举/保存重开等自动证据按对应版本记录。

## 数据语义

普通卡的预览、点击和拖入使用该卡自身population及保存view；真实生物parent和附加view的同层语义不变。UMAP几何只作用于该run保存输入，比例为%run或局部父门；不代表原FCS全量。缺来源、缺表示或plan变化时只读查看，来源冲突拒绝；UMAP1/2不进入普通plan或常规MFI。

合并分析使用各行自己的plan判输入mask，再应用共同显示变换；所有展示门平级，分母为该行输入，不下钻、不改group plans、不形成生物学重复。二维显示每行最多6000点，计数仍用全部有限内嵌输入。跨采集/批次兼容提示不等于校准或可比性验证。

UMAP面板SVG是包含PNG的栅格包装，不是逐点矢量；普通/合并SVG按各自实现导出。完整HTML保存typed面板、run-local门/挂载及合并页状态；普通plan/workspace仍只用于正式FCS门复算，不能替代完整HTML。

## 最终干净报告

1.7.0 HEK报告：12样本、120419事件全量内嵌，约6.74MB。脾脏报告：2样本，各固定抽取10万，共20万内嵌，原始共500万，约14.87MB。初始补偿none，无测试门、测试UMAP或run-local门。

核验通过：版本、所有内嵌脚本/样式与最终源码逐字一致、事件块数量、新模块脚本语法、合并标签存在、无外部脚本/样式，以及干净初始状态。原始FCS/WSP与旧版HTML保留。文件SHA和大小随任务的verification.json归档。
