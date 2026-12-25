# 自包含离线 HTML 工作台（1.25.0）

1.25.0：坐标轴弹窗打开时在页面正中间，切换Logicle等内容扩展后保持自身中心；高亮所选群体与追踪改为不透明高亮色覆盖原事件点并绘制在最上层，直方图高亮覆盖对应柱；M数值步进改为0.1。见[1.25验证记录](workbench125-validation.md)。

1.24.0：共享弹窗边缘缩放命中与光标对齐可见外框，滚动时缩放标记留在窗口边缘并避让原生滚动条；轴弹窗在切换Logicle后自动按内容扩展，受可用视口限制。轴参数与范围使用短小数显示，未编辑值保留原始精度，W编辑统一两位小数。保留实时预览、transformed门保护及缓存优化。见[1.24验证记录](workbench124-validation.md)。

1.23.0：单图普通主图门边界加粗，选中区域新增默认6%的淡色填充（设置0–20%，排除门独立斜线不变）；默认主题颜色保持原样。非FSC/SSC新通道默认Logicle，Time纳入，新旧显式方案保留。坐标轴弹窗使用独立草稿实时预览，应用才提交，取消/关闭恢复；T/M/W受transformed门保护时回填原值，并增加参数含义及示意。追踪不再用固定灰蓝覆盖点图/直方图基础配色，二维追踪改为独立轮廓叠加，Canvas/SVG一致。内存换速度优化保留。完整回归628通过、8既有失败、1跳过。见[1.23验证记录](workbench123-validation.md)。

1.22.0：设置新增圈门主题色（网站蓝、青绿、柔紫、玫瑰），每套含独立浅色/深色值；统一门边界、编辑手柄与绘制中的半透明填充。普通图与UMAP图内改为加粗百分比，门名保留于列表/树卡标题。门树预览使用专用紧凑边距并限制低缩放字体补偿，扩大实际方形绘图区；默认预览与经典密度数值契约保留。工具栏在主图区内吸顶，到图片区末端停止，不覆盖下面的结果区。圈门配色随草稿、HTML和撤销重做保存；1.21的64来源/192 MiB缓存、扫描不淘汰与数值复用完整保留。见[1.22验证记录](workbench122-validation.md)。

1.21.0实现说明（数值结果不变）：
- Worker记忆化：每个门以“门签名＋父门/引用门谱系token”标识，plan修改后只有签名或祖先改变的门重算mask，计数、统计按（谱系token, 通道, 空间）缓存；变换列以“通道索引＋变换参数签名”复用；统计用Float64Array排序并恢复±0次序（与原比较器结果一致）。谱系键累计超过4×10⁶字符时整体清空。
- 完整来源LRU：≤64份、192 MiB软预算，计算后按核心实际保留的原始列、补偿/变换列与门mask字节（`retainedBytes`）另加1 MiB余量重新记账；单个更大的活动来源仍允许。批量缩略图与表格行请求带`scan:true`：缓存放得下才保留，否则本次临时计算后丢弃，不淘汰已缓存来源（主视图来源不因扫描整组而变冷）。批量缩略图不再请求其从不读取的`statGate/statChannel`统计；树卡/树导出预览仍按原请求取统计。
- 绘图：浅色classic在prepare中同时统计256×256最近格计数，按每个占用格一次填块，替代逐事件写rank；grid/smooth/`densityMax`仍照原样计算（数值契约），像素与逐事件参考逐字节一致。
- 主线程：保存HTML时才序列化初始文档快照；`Intl.NumberFormat`按小数位缓存；ResizeObserver合并到每帧一次且仅在容器尺寸或DPR与上次绘制不同时重绘；门层重绘每次只查一次主题；同状态的分组折叠toggle不再重绘。退出UMAP模式时无追踪门则继续隐藏追踪控件（与`syncTrackingControls`一致）。
- 界面：字体栈改用Segoe UI；`.view-heading`最小高44px、`.plot-footnote`28px；四图面板头在analysis容器≥640px时于所有屏高单行（原仅`max-height:800px`）；容器<700px的单图把样本翻页排到面板头第二行；基础输入框边框用`--line-strong`，`--accent`、`--group-ink`略加深，主按钮悬停改为`--accent-hover`实色（原为brightness滤镜）；`#comp-status.comp-warning`前加装饰性“!”（基础规则`content:"!"`，`@supports (content: "!" / "")`内改为`"!" / ""`；警告全文仍在`aria-description`）。图形/配色/纵轴/布局等字段标签保持可见。
- 草稿：启动完成前不写草稿；“恢复草稿”提示未处理时暂停保存并提示先选择；草稿记录本次会话的文件基线，未改动文件重开时不再误报可恢复。1.31.59起：草稿只承载方案/视图，不承载事件；恢复时先剔除来源已不在文件里的条目（及其指向的图位），横幅与状态栏说明缺哪几个样本，任何异常回滚到文件版本；localStorage 写满时按最旧的其它报告草稿腾空间并如实告知，无望写入不删别人的草稿。
- 合并导出图例：整数计数原样输出，非整数保留5位有效数字。

1.20.2交付约定：首次给出工作台链接时同时简述本批成功/失败、内嵌/原始事件数与补偿状态，并介绍3–5项相关自动化能力及可直接说的请求示例（批量统计、普通组门全量复算、对照阈值/敏感性、WSP复现等）。无需额外读源码准备介绍，不额外执行未请求分析；UMAP/subset/合并局部门不承诺原FCS全量复算。完整任务映射见SKILL.md顶部“工作台交付时同时介绍可继续委托的功能”。

1.20.1默认流程：FCS路径＋“分析一下”先直接生成并交付工作台。无已有方案时省略 `--plan`，复用 `_default_plan` 的实际PnN、PnR与Logicle配置，不先做LLM机器推断/逐通道阅读/手写基础方案；机器资料、inspect和doctor仅按问题需要调用。具体圈门/阳性阈值/统计仍须依据实验条件完成，默认无门工作台不作为正式结论。命令、内嵌事件上限及补偿默认none保留；沿用用户方案时传 `--plan`、不附强制none。既有WSP复现路径保留。

1.19.9：自动填充子图在满图时替换当前活动图；UMAP 门可拖动时显示移动光标；绘图工具栏吸顶；面板分组与样本拆成两个下拉；群体列表聚焦门可按 Delete 删除；移除“边界”按钮；同步切换时同组面板的翻页/返回按钮共享色调；清除选择进入未选样本态（无蓝色选中、隐藏群体面板与图）；分母下拉只列包含所选门全部事件的群体（祖先与重叠分支），漏掉事件的群体不出现。删除分组最后一条样本时同时移除该分组（空工作区保留一个组容器）；点击右侧群体行会把该群体的活动视图载入当前面板；所有图位清空时圈门树仍显示当前分组。定向测试通过。

1.19.7：密度图统一为细点 native 形式并删除“大点”选项；样本翻页改为 26px 居中 SVG 箭头，返回上一层级移到样本下拉框之后；门树始终显示“全部事件”根卡片，未继续圈门的象限不占下一层，缩略图≥60% 时带对比底色显示子门 %parent；多图自动填充默认开启、切换布局不重置、按从左到右从上到下取空位；当前圈门工具跨活动子图保持；单条选中随分页跟随，不再残留两个蓝色选中，“已选”与删除/清除同排；面板 ⋯ 菜单和保存/导出层外部关闭，样本分组折叠保持展开。定向 29 项 pytest 通过。

1.19.6补偿通道配色优先已知染料参考发射峰，无法识别时用明确滤光片中心；PnF中的明确bandpass在CLI及浏览器导入统一写filterCenterNm，不从PnL激发波长或PnR量程猜发射。可见区按380≤λ<750nm近似RGB，UV/NIR按用户约定黑色并加波段标记，未知灰；标题提示区分参考发射峰与滤片中心，文字独立校正可读性，色块10.5px保留光谱色。阈值与RGB均为显示近似，不是实测光谱。见[验证](emission-colors1196-validation.md)。

1.19.4：补偿通道名0.9375rem、加粗并附同色色块；矩阵数据列112px、行标题168px，按内容紧凑排布。角格明确“行：串色来源／列：扣除串色的目标”，说明从列信号扣除行贡献，非通道直接相减。选中格的行对应预览X、列对应预览Y；预览冻结标题高58px，容纳放大文字。仅调整显示，补偿数学与统计不变。

1.19.3改进补偿编辑与预览：矩阵整格点击选择，含对角100的柔和三色热图；上下标题灰底且通道色字保证可读性，预览标题原生sticky实时冻结，不添加comp-显示前缀，corner说明X轴×Y轴；预览当前/候选紫/青绿点层与近白背景。弹窗缩放改为真实外缘几何命中，内侧标题仍拖动，避开原生滚动条。所有修改仅显示/交互，不改变补偿系数精度、矩阵方向、抽样、范围、门和统计。见[专项验证](compensation-ui1193-validation.md)。

1.19.2的图型下拉提供“伪彩密度”（默认大点）和“伪彩密度（细点）”。内部二者均为density，以`densityStyle:'thumbnail'|'native'`保存：thumbnail放大标准缩略图点层，native把原始256占用格直接落到当前画布。默认缺失/无效旧显示值按thumbnail；面板显式非法值拒绝。两者共用颜色及事件计数，样式不进入科学门或分母，切换不新增显示节点。选择沿组视图、面板、subset、树卡和HTML往返；PNG/SVG继承。该差异限浅色classic，dark/其他色表保留原路径。见[专项验证](density-style1192-validation.md)。

1.19.1调整classic颜色路径与light classic点阵足迹：`classicColorScale(m)`另建固定256×256 nearest-count grid；归一化坐标按`ix=floor(x*256+.5)`、`iy=floor(y*256+.5)`取最近格并裁至0–255，图像行号为`255-iy`。未平滑格计数使用FlowJo native非log的float32 budget/ties分级，保留50级HSV 240°→0°色表；默认50级，N为有限父事件数。严格筛选`>float32(0.005)`后升序按格值逐格扣减每级`N/50`预算，仅`budget<0`推进，等于0不推进；最低同值组为蓝，后续组取首格扣后颜色，全tie可全蓝。不再从smooth插值密度上色，也不以ceiling强制红端；此前sqrt经验拟合及平滑场适配均已替代。

独立固定投影验证仅覆盖两张既有FlowJo合成校准图及其未平滑设置：3330＋559个落点完全吻合，无漏点/额外点，色阶100%匹配，无拟合配准；不能泛化到全部FlowJo设置或真实样本。原prepare的grid/smooth/`densityMax`及`sampleDensity`保留，gray/viridis/contour/dots及dark classic不变。当前light classic统一使用标准thumb点层：按242×232、`preview:true`、默认字体的布局得到绘图区side≈166（随轴标margin），将native256占用格落入side，同格取最高rank；任意输出边长n都以nearest-center放大同一ranks点阵。标准thumb保持此前样式，主图点层复用该图像，坐标轴与门仍按主图分辨率绘制；稀疏点沿用thumb可见性，颜色规则不变，不人为增加蓝色或事件。此前native256直接铺满512的像素一致结果仅作历史验证；当前约定保证thumb/main点层使用同一图像；实测用户认可的旧thumb 166×166→906×906 nearest放大后，与当前主图点层820836像素RGBA全部相同（mismatch 0）。不宣称整张PNG精确复现FlowJo；切换density/contour/dots不改已保存门的mask/count/%parent。实际JS色阶100%匹配，直接读取`FLOWJO_CLASSIC_LEVELS`后上述落点RGB也100%一致、最大通道误差0；旧足迹阶段raw定向测试为Node 19/19、15/15、7/7及3项pytest通过（31.63 s，包装与内部检查不相加）；排除这3项包装的其余回归已617 passed、1 skipped（477.04 s）。当前统一thumb点层的3项包装专项待补，包含约166→500/906的exact RGBA检查；其余617 passed、1 skipped仅列为基线，最终分批合计由主代理补充，暂不作当前全套通过结论。验证及100000事件性能结果见[classic颜色记录](classic-color1191-validation.md)。

1.19.0批准约定如下，Main已提供PV、overlay、树方向与手势专项通过结果，所有产品源码已冻结；终版静态核验及批准的浏览器检查已完成，full02完整回归退出0：620 collected、619 passed、1 skipped、0 failed，469.52 s（0:07:49），win32/Python 3.13.2/pytest 9.2.0，唯一跳过为workspace_batch的Windows符号链接权限限制；浏览器原生文件/下载往返未执行；验收范围及full01失败/仅修测试的历史见本版记录。1.18.0已发布至main；1.15–1.18验证记录与数字保持为各自历史证据，见[1.19验证记录](workbench119-validation.md)。

- 仅清理未被引用的空继承populationViews；保护已引用视图及真实有效视图，不删除生物门、改写gate.parent或改变mask/count/分母。
- 预览采用自身mask＋自身兼容边界＋匹配的直接子门边界；`matchingChildren`纳入quadrant，自身边界另行叠加。父卡同一quadrant组仅绘一次，叶卡保留自身矩形及自身sector轮廓；屏幕和导出一致。
- 应用默认自上而下`top-down`，可选从左向右`left-right`。方向只存全局`state.ui.treeOrientation`，缺失/无效按`top-down`；完整HTML、草稿及undo/redo保留，不写组、面板或subset字段。纯树`layout` API继续默认`lr`以兼容旧调用，应用显式传入方向（默认`top-down`）。布局缓存键包含方向，适应/聚焦及0.1–2.5缩放范围保留，PNG与屏幕方向一致。

1.18.0：圈门树缩放下限改为10%（上限仍250%）；所有布局共用单图/双图/四图的工具栏排列，圈门工具独立成行，其余设置在空间足够时同排，窄屏自然换行。最新改动32项定向测试通过；1.17完整回归615 passed、1 skipped仅作历史证据。见[1.18验证记录](workbench118-validation.md)。

1.17.0 当前状态：实现终稿已确认，源码已就绪；主代理已提供绘图专项通过、真实HEK图像对照及preview02原生CUA双击操作证据，导航专项62/62内部检查及pytest包装测试通过；源码已冻结，release_final02两份报告资产、干净状态、事件不变及语法核对通过，full02完整回归为6 failed、609 passed、1 skipped（616 collected，505.97 s），受影响六个包装测试经授权修正旧测试设置后已6 passed（2.80 s，exit 0），产品源码未变，full03完整回归exit 0：616 collected、615 passed、1 skipped、0 failed，476.45 s（0:07:56），win32/Python 3.13.2/pytest 9.2.0；唯一跳过为workspace_batch的Windows符号链接权限限制；见[1.17验证记录](workbench117-validation.md)。以下按已确认的源码实现记录；实际证据及浏览器操作的版本与范围限制见验证记录，不推及未执行的场景。

- **浅色classic显示**：1.17当时仅浅色主题classic密度显示采用该事件样式，以用户FlowJo HEK截图为参照；事件数N≥10000时约1 CSS px，较低N保留可见性，无halo。该逐事件足迹现已在1.19.1 light classic中被统一标准thumb点层替代：native256占用格先落入标准thumb的side，同格取最高rank，主图nearest-center放大同一ranks；dark classic及其他图型不因这次浅色足迹调整改变。轴采用黑色1 px完整边框、向外主刻度；K标签按实际数值格式化，相邻主刻度间按五等分生成次刻度，仅间距≥7 px时绘制。公开ticks接口不变。该1.17历史改动保留了数值、事件mask、密度grid/smooth/`densityMax`及当时的显示ceiling、补偿和变换；1.19.1已用独立nearest-count颜色路径替代classic的ceiling上色，原prepare数值仍保留。
- **所有工具双击进入已有门**：普通FCS、通道subset与UMAP中，各工具下双击已有门可发起进入，并保留当前工具。仅在已有门body上的点击建门冲突中，polygon（无草稿）、quadrant、bisect及UMAP cluster的单击创建等待500 ms；绘制拖动立即开始。有实质内容的草稿优先闭合；上下文校验与取消保护避免过期提交及额外建门。合并分析保持平级局部门，不新增进入子门行为或其他功能。

以下1.16内容及其验证数字保留为历史记录，不构成1.17通过结论。

1.16.0文档已更新至批准约定；主代理已提供密度与工具栏专项通过结果、2400×1100限定预览、终版构建静态核对及2400/1280/390布局几何结果（tracking仅临时DOM压力检查），full01完整回归exit 0：614 collected、613 passed、1 skipped、0 failed，539.98s；实际范围见[1.16验证记录](workbench116-validation.md)。专项、批准范围内的浏览器布局检查及完整回归已有实际记录，尚未发布。

- **classic密度显示上限（1.16历史约定，已在1.19.1被替代）**：当时只调整classic伪彩密度的显示归一化上限，取真实有限事件位置的`sampleDensity`最大值；优先使用距绘图区各边至少3个grid cells的内部事件，无可用内部事件时回退全部真实有限事件的最大值，不用空网格峰值替代事件取样。当时grid、smooth、`densityMax`、mask及counts保持不变。本段仅保留历史意义，ceiling红端约定不再适用于当前classic；1.19.1改用独立未平滑nearest-count分级，不保证最高计数必为红色。50级HSV 240°→0° LUT保留，其他palette和图型不变；颜色仍依赖各population及绘图范围，不能作跨图绝对密度比较。
- **限定工具栏与整板预算（1.16批准约定）**：仅`single/dual/quad`中`#gate-tools`独占一行；图形选项、自动填图/同步切样本及高亮/追踪、计时/重置在放得下时共用另一行，窄屏自然换行，不为隐藏控件预留空间、不缩小字体。其他布局保持原样。按真实测得的header、工具栏、导航、间距及可用视口计算整板预算，自动利用节省出的额外空间；single/dual/quad维持相同整板总高，quad两行共同分配该高度，不预设额外固定扣高。

以下1.15功能和验证数字均为历史记录，不构成1.16通过结论。

1.15.0平移四象限与紧凑标题栏专项验证已执行，结果见[1.15验证记录](workbench115-validation.md)；产品源码已冻结，release_final已构建并核对资产/语法，full02完整回归exit 0：609 collected、608 passed、1 skipped、0 failed，517.47s，尚未发布。1.14实际证据保留于[1.14验证记录](workbench114-validation.md)，不推定为1.15通过。1.13功能已实现但终版未发布、完整验收未确认；历史运行526 passed、1 failed、1 skipped，已知group-drag fixture失败，不作为产品通过结论。[1.13记录](workbench113-validation.md)及更早记录保持原样。

- 新四象限在普通FCS、通道subset、UMAP和合并二维视图使用显式`type:'quadrant'`与四阈值version-1 spec；`xTop/xBottom`作水平移动，`yLeft/yRight`作竖直移动，中心平移四阈值。中央连接段及边界归属确定，四sector只分割有限X/Y，分母保留既有父门/输入内的非有限事件。
- `ui_group:{id,type:'quadrant',version:1}`只联动当前既存成员；旧普通联动矩形仅在首次显式拖动且元数据/几何一致时升级并保留IDs/children，旧UMAP/合并矩形不自动分组。Delete逐门处理、完成拖动一个undo，取消回退且提交受上下文保护。
- 新类型显式扩展schema-1；旧类型仍读取，旧读取器拒绝不支持的`quadrant`，不承诺新几何向后执行。共享`FacsQuadrant`与Python `quadrant_geometry`维持同一分类；普通组全量复算可用，renderer裁剪只改显示，offscale判门和分母不变。
- 紧凑header桌面自然高度目标约64 CSS px、粗指针控件目标44 CSS px、标题21px/副标题13px、响应式标题18px；允许换行，不以固定高度裁内容。标题栏预览与release_final的1280×720、390×844测量分别记录，具体范围见布局节；终版任务条合成DOM布局检查亦已执行，保留自然换行；该检查未运行UMAP计算，不代表任务生命周期验收。

1.14功能继续保留，以下条目及其运行证据归属历史版本。

- `linePalette`为`auto/blue/teal/purple/orange/gray`，用于等高线/直方图；所有适用视图、组view与subset branch.view保存，不改变稳定ID或数值协议。
- 样本选择计数条14 CSS px；群体badge显示N、比例及分母scope，批量图显示可见直接子门的N/比例，不把显示采样当统计范围。
- 合并界面左侧方形绘图区、右侧输入/工具栏；输入/手动模式与X/Y控件替代view selector，直方图Y=null。变换参数、精确JSON和详细结果可展开，默认采用中性配色。
- 合并局部门画布显式选择、Delete和空白清除仅作用于当前有效scope；merge v2及同组/群体/分支限制保留。
- 合并出版SVG/PNG保持方形绘图核心，可选所选门比例图例及同快照CSV；图形选项与数据一起冻结，比例分母仍为该行输入N、包含非有限事件。
- 1.13共享几何/引用/焦点删除、ROOT稳定显示、UMAP绘制、树交互及single/dual/quad等高整板规则继续保留；各版本运行证据单独记录。

`facs.py html` 把 FCS 事件、来源元数据、分析方案、样式、绘图代码和数值引擎打包进单个 HTML 文件。打包和工作台均在本机执行，不上传事件，不访问网络，不使用 CDN；不需要让 Python 服务一直运行。原 FCS 只读，输出必须使用新文件名。

HTML 包含可还原的事件数据、样本名、来源路径、文件 SHA256 和 labels。分享 HTML 就是在分享这些数据；它不是只有图片的摘要。

软件版本为1.19.0；局部群体模型`embeddingGates.version=2`沿用保存cluster assignment成员类型，旧v1几何仍读取，不改写历史run。core `schema_version=1`、`facs-workspace-1/version=1`、`plotBoard.version=2`、`populationViews.version=1`、组UMAP `version=2`、embeddingAttachments/subsetAnalyses `version=1`、mergeAnalysis `version=2`保留版本号，但显式扩展`type:'quadrant'`与`quadrant.version=1`；旧读取器应拒绝不支持的新类型，不能以schema号相同声称新几何可向后执行。科学判门不依赖`ui_group`，旧类型按原规则读取。`linePalette`是可选显示字段，不重建既有ID；全局多图开关不进入组plan，普通plan/workspace不承担cluster/UMAP子集保存协议。

## 内置空白工作台（1.26.0）

用户只想先看界面、没有 FCS 时使用 `shell`（别名 `workbench`）；它把 `assets/workbench.html` 复制成新文件，不读取数据、不建索引：

```powershell
& $py -I -B "$skill/scripts/facs.py" shell --out '<任务目录>/facs-workbench.html'
```

- 产物约 1.47 MB，无样本/事件/网络；浏览器里“导入 FCS”或拖入文件后即可圈门、统计、出图。
- 副本是**普通工作台**：草稿、编辑、保存/导出都正常；每次复制写入新的 `report_id`，多份副本的浏览器草稿互不覆盖。复制只改 `facs-meta` 块，不改内置文件。
- 无数据时空白页提示导入 FCS、隐藏“恢复内嵌样本”，且不显示预置空分组；第一次导入（或“新增分组”）才创建分组。有样本的报告不受影响。
- 内置副本按 `assets/workbench.json` 的 `asset_digest` 校验（含 `SHELL_SCHEMA`，改动空白页 meta/state 或打包逻辑时要递增）；摘要不一致时自动重建并刷新内置副本，`source` 为 `rebuilt+bundled`。
- `--title` 自定义标题只影响本次副本，不写回内置副本（`source: rebuilt`）。输出路径存在时拒绝覆盖。
- 完整行为与验证见[1.26验证](workbench126-shell.md)；`shell` 不是带数据的分析报告，不能替代 `html`。

## 生成文件

使用 skill 自身的隔离环境；脚本与输入数据分开，读取原数据用 `-I`。路径和文件名仅为通用示例：

```powershell
$skill = Join-Path $HOME '.agents/skills/facs-analysis'
$py = Join-Path $skill '.venv/Scripts/python.exe'

# 明确决定不补偿；默认每样本最多100000事件
& $py -I "$skill/scripts/facs.py" html '<FCS或兼容批次目录>' --out '<任务目录>/report.html' --compensation none --max-events 100000 --seed 42 --title '流式分析工作台'

# 只有已确认应使用 FCS 内嵌矩阵时才选择 embedded
& $py -I "$skill/scripts/facs.py" html '<FCS或兼容批次目录>' --out '<任务目录>/report_embedded.html' --compensation embedded

# 沿用已有方案，保留其补偿、变换和门；0 表示全量内嵌
& $py -I "$skill/scripts/facs.py" html '<FCS或兼容批次目录>' --plan '<方案.json>' --out '<任务目录>/report_full.html' --max-events 0
```

Linux/macOS 使用 skill 下 `.venv/bin/python -I` 执行同一个脚本，参数含义相同。全量文件可能很大，生成、解压和统计需要相应内存；是否适合在浏览器使用应根据实际文件与设备评估。

| 参数 | 含义 |
| --- | --- |
| `inputs...` | 一个或多个 FCS 文件或目录；默认递归查找，重复路径去重。 |
| `--out` | 必需，新的输出 HTML 文件；拒绝覆盖，包括已存在的空文件。 |
| `--plan` | 既有 core schema-1 JSON 方案。保留其补偿和变换，不以 HTML 默认值替换。workspace bundle 不能作为单个 plan，需用 `workspace-analyze`。 |
| `--max-events` | 每样本内嵌上限，默认100000；0为全量，负数报错。 |
| `--seed` | 固定抽样种子。省略时沿用 plan.seed；无 plan 为42。显式覆盖的是报告抽样种子，不改原 plan.seed。 |
| `--title` | 工作台标题，按 HTML 文本安全转义。 |
| `--compensation none\|embedded` | 显式选择补偿；与已有 plan 冲突时拒绝。不是依据信号分布自动推断。 |
| `--channels ...` | 可选，按 PnN、唯一 PnS 或 plan 别名选列；必须覆盖 plan 引用的全部通道和 spillover 检测器。缺列、重复物理列或歧义不默默降级。 |
| `--no-recursive` | 对目录只查找当前层的 FCS。 |

### 补偿和初始变换

- **补偿必须有意识地选择。** 无 plan 且未传 flag 时默认 `none`。即使 FCS 有 SPILL/SPILLOVER，也不会自动启用；此时 warnings 会说明矩阵存在而未使用。需要补偿时，先确认采集/导出状态与矩阵来源，再选择 `embedded`。
- `--plan` 保留原补偿、data_state 和变换；相同的补偿 flag 可用，冲突的 flag 报错。plan 中已有显式矩阵可按方案使用；页面另有当前组 `none`/`embedded`/`custom`、百分数单元格编辑、全组事件概览和单染候选计算入口，详见下节，不改变 CLI flag 的取值。`data_state=already_compensated` 必须配 `compensation=none`，拒绝二次补偿。
- 无 plan 时不加生物学门。FSC/SSC 散射通道与 Time 保持线性，不额外添加 transform；其余内嵌通道默认 Logicle：`T` 取有效通道 range，否则262144，`W=0.5, M=4.5, A=0`。这些显示默认值不代表已验证的门或生物学分类。
- HTML 数值引擎支持 `linear`、`log10`、`asinh`、`logicle`。已有 `hyperlog` 或 `biex` 计划明确拒绝，不替换成近似 Logicle；原 Python `analyze`/WSP 相关支持保持不变。

### 页面补偿设置（当前组）

点击“补偿设置”打开 `FacsCompensation`（`assets/report/compensation.js`）对话框；顶部按钮可见文字始终仅为“补偿设置”，补偿详情与未启用SPILL警告保留于title、aria-description和对话框。`refreshStatus()`在刷新时继续核对打开上下文；按钮缩短不取消过期草稿保护。选择输入 `data_state` 与 `none`、`embedded`、`custom`。`custom` 是UI模式名，提交到core plan的 `compensation` 是 `{detectors,matrix}` 对象，不是字符串 `"custom"`。设置只改变当前组共享plan，不改其他组、原FCS或内嵌raw事件；存在SPILL而选择none时仍提示未启用。组旁badge反映已提交plan，不能用候选草稿预先更新。

- **直接编辑百分数单元格**。矩阵全部行纵向展开，纵向滚动由外层对话框承担，矩阵内仅保留横向滚动。表内显示两位小数，例如 `1.23` 表示1.23%，编辑值除以100后作为系数保存。私有草稿保留原矩阵，未改动单元格始终使用完整精度的原系数，不因显示、聚焦、失焦或重新绘表而舍入。空白、未完成数字、NaN/Inf或下溢到0的非零输入报错，不替换为0。可用方向键跨格，Enter/Shift+Enter向下/上，Esc撤回本格本次编辑；左右键在数字内部仍可移动光标。表有 caption、行列标题及单元格标签。
- 自定义矩阵可读本地 JSON 文件，或复制所选来源的内嵌矩阵；日常编辑在百分数表中完成。文件和 plan 的 `matrix` 仍填有限数值**系数**，0.01=1%、1=100%；`detectors` 必须逐字匹配唯一实际 PnN，行列按同一 detectors 顺序，不接受 PnS/panel 别名、字符串、百分号、缺行、自动补零或归一化。引擎继续校验可逆性及事件空间，不用伪逆掩盖奇异矩阵。
- `embedded` 可按“查看来源”核对各物理 source 的原矩阵。编辑来源矩阵会生成独立 `custom` 草稿，保留原 source 元数据；`none` 下查看矩阵也不会自动启用补偿。已补偿输入保持矩阵仅查看。柔和热图用低饱和青绿表示正值、淡紫表示负值，对角线保持中性；色深只影响显示，不截断、取绝对值改写或舍入系数。
- 单染算法生成的草稿保留 `gated-median-difference-v1` provenance；之后手工改变系数则标记 `manual-edit-v1`，保留 `derivedFrom` 与逐格原值/新值，不再把修改后的矩阵表述成未经改动的算法结果。
- 草稿和概览不写 plan；显式点击“应用至当前组”后校验并提交。应用保留已有门的几何、层级和引用，之后重新核对事件归属、统计与对照。`already_compensated` 只能选 none，拒绝二次补偿；不能凭负值推断输入状态。
- 应用前以当前组 entries 去重物理 source，对**每个来源**调用 `validate(physicalSourceId,candidatePlan)`，即数值 Worker 的 `action:'validate'`，收集逐来源错误。缺 embedded 矩阵、缺检测器或任意数值校验失败均阻止整组提交；全部通过后主控制器 `commitPlan(candidate,context)` 仅提交一次并记一个 undo 边界，取消/无改动不提交。
- 导入/应用固定 state/plan 身份与签名、组、entry/source 成员及弹窗 token；手工改草稿淘汰旧文件读取，异步校验前后重新检查。切组、方案或来源成员变化、关闭/取消、重复应用及过期响应不得写回新状态。`refreshStatus()` 随界面刷新核对上下文；失效时提示重开设置，不悄悄应用部分来源。

### 全组补偿概览：矩阵行焦点与快速抽样

1.9.1精简概览显示：每列只显示一次通道组合；每格保留图内“当前/候选”和放大入口，坐标范围、抽样计数及median移入悬停说明/Canvas无障碍描述，错误与范围外提示继续可见。顶部统一保留快速抽样说明，计算及草稿提交边界不变。

- 行始终覆盖打开设置时捕获的**当前组全部逻辑entries**，不受左侧搜索/多选过滤。同源副本保留各自行标签，数值工作按物理source复用，不复制事件。
- 聚焦百分数单元格（点击、Tab或方向键/Enter移动焦点）选择`sourcePnN`行和`targetPnN`列；只聚焦不改draft系数、provenance或undo。有可用矩阵时初始选择首行及首个其他target。焦点模式X固定为所选行PnN，Y取全组来源元数据中**全部可用非FSC/SSC/Time荧光PnN并集的其他通道**，不限于矩阵detectors；自己不与自己画二维图，只有一个可用通道时用直方图。所选target置首并标记；同一source行换target复用按轴稳定的pair ID，只重排/标记已有结果，缺少可见tile才按需请求。
- 原生“全部通道对”按钮切换all/focus。all保留当前/候选detectors并集的全部无序对，embedded汇总组内矩阵detectors；两侧none时用全部可用荧光通道并标明未启用补偿，SPILL元数据不自动启用。没有矩阵可聚焦时保留all概览。**all只改变列集合，仍是相同快速抽样**。不传焦点选择选项的旧`FacsCompSheet`调用保留all-pairs；不传`preview`的Worker调用保留旧全内嵌精确协议，二者都不能再作为当前页面默认描述。
- 页面固定 `preview:{mode:'sampled',maxEvents:3000,seed:42}`，每物理source取`K=min(内嵌N,3000)`。先对raw内嵌零基索引用`seeded-reservoir-v1`选择、排序，然后将**全部raw通道的同一批索引**送入原数值引擎，按精确 `comp = raw @ inv(S)` 与各自变换计算前后态。抽样在补偿、显示变换和非有限过滤之前，不调用全量`view`后再抽显示点，也不按通道分别取样；预览精简metadata的event_count/通道length与offset均与K一致，原source表示不被替换。
- 每对前后取相同抽样索引中的root交集，再要求两侧该对所有显示坐标有限。`total=K`、`included+excluded=K`；excluded包含不在共同root或坐标非有限的样本事件，不能称完整source非有限数。median为该共同交集在各侧显示变换空间的精确中位数，extents同样只来自该抽样；同时展示K、报告内嵌N、原始total。原HTML本身若为固定子集，再作3000预览仍只描述该子集中的抽样，不声称全来源median、极值或稀有群体覆盖。
- 初始焦点、focus/source/显示变换等上下文变化时，逐**全部不同物理source**求抽样extents，合并同列前后范围并冻结。之后同上下文改候选系数保持X/Y范围，显式“重新适配预览范围”才按最新候选重拟合；前后及所有行共用同列范围。超出冻结范围的有限事件仍计入included与median，另列before/afterOutOfRange，不改门或正式分母。分箱区间两端包含，恰等于高端点进入最后一bin；二维平铺索引为`y*bins+x`，低Y在前，这不改变门区间上界不含的判门规则。
- 双向滚动可到达全部逻辑行/列，DOM/canvas仅创建可见区和少量overscan；Worker返回48 bins或48×48紧凑计数，不传完整坐标。点击“放大”/缩略图请求128 bins或128×128，沿用同一抽样、共同有限交集与冻结范围，只提高分箱分辨率，不新增事件。缺通道、空有限交集和来源错误逐格保留，不静默丢行/列或补0。
- 有效新草稿在计算期间保留上次有效图和说明并标pending；无效/未完成数字同样保留旧图并注明未应用。每个sheet controller只允许**一个数值请求在途和一个最新待处理代次**，extents、可见tiles及放大共用串行调度；后来的generation替换待处理旧工作，不堆积旧代次请求。revision/source/phase/pair/抽样身份不匹配不得接纳。关闭使调度和迟到结果失效，不表示中断已执行Worker请求。
- sampled路径在普通full-source加载之前检查独立compact-source缓存；身份固定source、SHA/representation、通道描述、seed/cap与raw抽样索引，不随候选草稿或显示target变动。当前实现最多32来源/16MiB，另有限额数值缓存32MiB、结果缓存8MiB；当前态与最近候选分开保留，普通完整来源LRU（1.21起≤64份、192 MiB软预算）淘汰不必淘汰其compact副本。**冷源仍可调用getSample解压完整内嵌块一次**，过大不缓存或预算淘汰后可能再冷；这是重复预览的缓存优化，不是流式读取保证、标签页峰值内存保证或固定耗时承诺。
- **Apply、普通view/summary、validate及单染control-data继续使用全部适用内嵌事件**，不使用compact预览列；整组Apply仍逐物理source精确校验、全部通过才原子提交。Python原FCS全量复算接口不变。概览仅用于样本内诊断，不证明补偿正确、跨批可迁移或稀有事件未受影响。

### 补偿模块与Worker API（1.9）

`FacsMatrixEditor.mount(container,{draft,selected?,onSelect?,onChange?,...})`中，`selected`支持`{sourcePnN,targetPnN}`或零基`{row,column}`。`onSelect({row,column,sourcePnN,targetPnN})`在点击/聚焦时通知，不代表数值改变；`onChange`才处理草稿revision变化。返回的`selectCell(value,{focus=false,notify=false}={})`可恢复选择，不通过重新输入数字选格；`selected`返回选择副本。

`FacsCompSheet.create({container,request,isCurrent?,formatAxisLabel?,...})`返回以下接口；`request(action,payload)`由宿主接入数值Worker：

| 接口 | 语义 |
| --- | --- |
| `update({entries,currentPlan,candidatePlan,focusPnN?,selectedTargetPnN?,viewMode?,preview?,refit?,formatAxisLabel?})` | 私有快照建模；viewMode为focus/all，无选择选项兼容旧all。返回Promise，当前代次extents就绪为true、被淘汰为false；不表示所有滚动tiles已计算。页面显式传固定sampled配置，未传preview保持全内嵌精确。 |
| `setPending(message)` | 淘汰旧调度、保留旧有效画面并设置待更新说明；不提交plan，不清空成白屏。 |
| `setSelection({focusPnN?,selectedTargetPnN?,viewMode?})` | 仅当前focus/mode一致时接受并返回true，重排/标记target；需要改变focus/mode时返回false，由宿主调用update。未缓存可见tile仍可按需请求。 |
| `clear(message?)` / `repaint()` / `dispose()` | 清空并淘汰代次、按当前视口重新排布、释放监听/调度；dispose后不接受更新。 |
| `buildModel(entries,currentPlan,candidatePlan,options?)` | 纯模型，保留全部逻辑行、去重物理source；focus对按实际轴生成稳定pair ID，legacy无选择调用保留旧pair编号。 |

Worker在既有`action:'compensation-overview'`上增加可选`preview`，其余phase/pairs/ranges/bins协议保持：

```text
request = {
  sampleId, currentPlan, candidatePlan,
  pairs:[{id,x:actualPnN,y:actualPnN|null}],
  phase:'extents'|'tiles',
  ranges?:{pairId:{x:[low,high],y?:[low,high]}}, bins?:48, revision?,
  preview?:{mode:'sampled',maxEvents:3000,seed:42}
}
result = {sampleId,phase,revision,pairs:[...],preview?:{
  mode:'sampled',maxEvents,seed,selected_count:K,embedded_count:N,
  total_count:originalTotal,sampling:'seeded-reservoir-v1',sampling_key,
  eventIndices:[...ascendingUniqueEmbeddedIndices],cache_hit:boolean
}}
```

Worker的sampled选项允许maxEvents=1–20000、整数seed，省略字段时分别3000/42；页面固定3000/42，不增加精度选择控件。sheet的显式preview配置需完整提供这三个字段。未传preview时响应无preview字段，pairs与原精确协议相同。响应sampleId保留原物理source ID，revision原样回传，抽样索引是原内嵌顺序，不是原FCS行号；sheet验证K/N/total、sampling_key、索引升序唯一、当前/候选及代次一致。cache_hit只表示compact-source命中，不表示所有数值或tiles均命中。

每pair含`id/x/y/status/total/included/excluded/xRange[/yRange]/beforeMedians/afterMedians`；tiles另有`bins/beforeBins/afterBins/beforeInRange/afterInRange/beforeOutOfRange/afterOutOfRange`。错误保留source/pair身份与error，不伪造median/有效计数。pure `FacsCompOverview.create(core,cacheLimits?)`仍返回`compute(sample,rawColumns,request)`、`clear(rawColumns?)`、`cacheInfo()`；抽样在Worker进入compute之前完成，helper沿用原精确公式并分别缓存当前/候选变换列，返回独立分箱副本。

### 单染对照候选：显式门控中位数差法

先把对照作为正常 FCS 来源放入工作区，建立能在所选对照组 plan 中计算的阳性与阴性门。展开补偿设置中的单染区，用原生分组下拉和实际 PnN 多选列表明确选择对照组与目标 detectors，再按“按检测器建立映射表”逐行选择阳性来源/门和阴性来源/门；不需要输入 detectors JSON。初始非 FSC/SSC/Time 选择只是通道候选，不按文件名、最高信号或最低峰猜测染料映射。每个目标检测器恰好需要一行单染对照，一个主检测器不支持映射多个染料。

`autocomp.js` 的方法为 `gated-median-difference-v1`：

```text
S[i][j] = (median(positive_j) - median(negative_j))
          / (median(positive_i) - median(negative_i))
comp = raw @ inv(S)
```

估计只读取**采集预处理后的未补偿 raw 线性值**；门的 mask 仍按对照组 plan 在其声明空间计算。页面 `control-data` 请求不额外抽样，返回所选门的全部内嵌 rows、精确同序 channels、内嵌事件索引、SHA256/事件表示、采集元数据和门方案。已有 HTML 若仅内嵌子集，对照估计也只涵盖该子集。不会自动清洗碎片、剔除饱和点、剔除非有限值或进行自动阳阴分群；非有限输入会阻止估计，合适门与线性范围由使用者确认。

| 保护项 | 当前实现 |
| --- | --- |
| 阳阴群体 | 必须确认可信阴性、背景/自荧光可比、线性未饱和；同一物理 source 的阳阴索引不得重叠。可使用可信管内阴性，不普遍强制另采未染；没有合适管内阴性时需指定合适外部参照。 |
| 最少事件 | 默认每个阳/阴群体100；界面可明确调整，最低3。 |
| 主通道差与分离 | Δmedian 必须为数值上可分辨的正数；稳健 spread 为两群各自 `(P84−P16)/2` 的较大者，默认 `Δmedian/spread ≥ 3`。spread=0 时分离为 null/常量提示，不伪造无限分离或置信区间，仍要求正 Δmedian 和其余检查。 |
| 矩阵 | 有限、可逆，`cond∞(S)=‖S‖∞×‖inv(S)‖∞ ≤ 10⁶`；负系数原值保留并警告。缺失/重复映射、缺列、弱分离或数值失败阻止候选，不补单位行、不截零、不做伪逆。 |
| 采集可比性 | 对阳/阴对照与目标来源比较已有仪器标识、PnV、PnG、PnE、PnR；已知冲突阻止候选。缺失字段给 warning，必须依据采集记录明确确认设置、数据状态和染料适用性，不能将缺失当成验证通过。 |

100、3、10⁶ 是当前**工程保护值**，不是通用实验合格标准。模块返回逐行中位数差、分离、事件数、问题、矩阵条件数和 provenance；补偿后在同批对照上的 median 差也只是样本内诊断，不证明跨样本/批次/仪器/电压可迁移，不代表消除了溢出扩散。此实现没有 AutoSpill 迭代稳健回归、分箱回归、自动二分、光谱解混或 SSM。

所有可用候选仍要求审阅：完成逐行对照和采集适用性复核后，将候选送入 `custom` 百分数草稿，再显式“应用至当前组”并执行整组来源数值校验。对照组 plan、来源或映射变化会使未修改候选失效。生成矩阵保存方法、阈值、阳阴来源/门、事件数、SHA256/表示及采集复核 provenance；其后手动改格用 `manual-edit-v1` 保留派生链和修改明细，不能把旧行诊断解释为已验证新系数。候选不自动提交到方案。

## 浏览器导入 FCS

点击“导入 FCS”选择一个或多个文件，或从资源管理器拖文件/文件夹到页面；支持文件夹枚举的浏览器会递归收集，最多20000个目录条目。拖到带组标识的左侧分组行会尝试加入该组；其他位置默认新建独立组，补偿 `none`、数据状态 `uncompensated`。该默认声明不能替代对采集/导出记录的检查。新组内的同批文件也必须兼容，不把异构 panel 强行拼成同一组。

### 严格支持范围

| 项目 | 支持与拒绝 |
| --- | --- |
| 文件版本/数据集 | FCS2.0、FCS3.0、FCS3.1，单个 list-mode 数据集，必须显式 `$MODE=L`、`$NEXTDATA=0`；最多4096通道。WSP/XML、多数据集、非 list-mode、补充 TEXT 段拒绝。 |
| `$DATATYPE` / `$PnB` | `I`：无符号8/16/32位，允许通道混合位宽；`F`：每通道32位 IEEE float；`D`：每通道64位 IEEE double。ASCII、bit-packed、其他/不一致位宽拒绝。 |
| `$BYTEORD` | 小端仅 `1,2` 或 `1,2,3,4`；大端仅 `2,1` 或 `4,3,2,1`，可忽略其中空白。不猜原生字节序，其他序列（包括8项序列）不在支持范围。 |
| HEADER/TEXT/DATA | 校验段偏移、边界、不重叠、HEADER/TEXT 一致性与 DATA 长度必须精确等于 `$TOT × 各通道字节数之和`（末偏移包含）。FCS3 的大文件零 HEADER DATA 偏移仅在实现支持的扩展情形接受。必需关键字、唯一 PnN、PnB/PnR/PnE 不猜；重复或歧义 TEXT、空值、无效分隔符明确拒绝。 |
| raw 预处理 | 整数按 `2^ceil(log2(PnR))` 处理量程位，Time 乘 TIMESTEP，再按 PnE 反对数、按非 Time PnG 除增益，遵循 FlowIO/FlowKit preprocess 规则。可选 PnG 缺失默认1，0/1不除；可选 TIMESTEP 缺失默认1且须为正；对数 PnE 的 log0=0 按标准规则改1并警告。保留非有限 raw 并警告，不补0。 |
| 内嵌补偿 | 解析 SPILL/SPILLOVER 的唯一精确 PnN、有限方阵及可逆性，保留正负系数；元数据存在不自动启用。冲突或损坏矩阵拒绝。 |
| 压缩包 | 浏览器不展开 ZIP/RAR/7z，须先在独立空输入目录提取，再选 FCS。非 FCS 文件跳过并在确认中列出。 |

这些是本 JS parser 的明确范围，不将 Python/FlowKit 的其他格式支持推及浏览器。解析遇到不支持项会给出错误，不能换一个缺省值来猜测通过。

### 全量、预算、兼容性与提交

- 浏览器导入目前**只提供全量**，不提供导入时抽样开关。默认预算为 `5120×1024×1024` bytes（5120 MiB，即 5 GiB；1.31.73 由 1 GiB 提高，估算与拒绝逻辑不变），既检查单文件 `fileBytes + 2×(events×channels×8)`，也检查暂存批次同类估算；超限或分配失败会拒绝，不静默降到10万。这是导入工作集的工程估算，不是整个标签页峰值内存保证，也不包含已有报告全部占用；必要时减少导入批次，或经 CLI 明确生成固定子集 HTML 并保留子集标识。
- 加已有组前核对物理 PnN 集合、PnS、PnR、plan 通道/别名解析与实际目标 detector、一致的 embedded 矩阵（若组使用 embedded），并计算候选 plan 校验补偿/变换/门。`already_compensated` 组拒绝直接追加状态未经确认的新 FCS。已知不兼容明确失败，通道名称兼容本身不证明染色或仪器设置可比。
- 导入先暂存、计算原字节 SHA256、预处理并无损打包，显示来源/事件数/warnings 供确认；全部验证和 Worker `register-sources` ACK 成功、state/meta/目标组上下文仍有效后，才一次提交来源元数据与逻辑 entries。失败、取消或过期结果不部分增加分析条目。
- 同 SHA256 **且同事件表示**的再次拖入会新建一个逻辑 entry，复用已登记来源与事件，不重复注册、不增加生物学重复；entry 名取下一个空闲前缀、主干不变（`001_sample` → `002_sample`，不加“副本”后缀），并记录 `copyOf` 指向同来源的既有 entry。可导入同一分组或不同分组；只有该来源的 entry 全部删除后再拖入才按原 entry ID 挂回（幂等）。同名异 SHA256 保留。同一原 FCS 的既有抽样表示和新全量表示使用不同 source/事件块，不覆盖原子集。表示记录 preprocessing、scope、事件数和通道。
- 浏览器无法获取原文件绝对路径。来源保存 `name/sha256/size/relativePath/representation`，`path` 可以为空；relativePath 只是相对标签，不能冒充真实本地路径。导出 workspace 后用明确的 `--fcs-root` 按 SHA256 定位原 FCS，详见下文。
- 新 raw 列以小端 `f8`、gzip/base64 打包，来源注册/事件块只追加；撤销只移除逻辑 entry/group，保留已注册数据以支持 redo。另存 HTML 必须保存更新后的 meta、原有及新增全部事件块和 state，不能只替换 plan/state。删除/撤销不会减小 HTML 中已注册原事件数据的范围。

## 抽样、无损打包与来源

每个样本先通过 FlowKit `preprocess=True` 读取 raw；它已经过增益、采集 lin/log 和 Time 缩放预处理，不是原 FCS 字节中的整数。打包不预先应用补偿或显示变换，补偿和变换由文件中的 plan 明确描述。

当事件超过 cap 时，用固定 seed 的 `rng.choice(..., replace=False)` 选择索引，再排序恢复原事件顺序；未超过 cap 或 cap=0 则全部保留。多个通道使用同一组事件索引，不能单列独立抽样。HTML普通门、统计与直方图计算**全部适用内嵌事件**；补偿快速预览另用每source最多3000固定raw抽样，UMAP/subset限定各自run/root。若只内嵌原始事件一部分，普通计数/比例也只描述该子集，不是原始全量结果。

列按顺序连续打包为小端浮点字节，不做字节 shuffle。每列只在 float64 → float32 → float64 完全无损时用 `f4`，否则整列用 `f8`；offset 以字节计，length 是事件数，列间无对齐填充。gzip 后 base64 内嵌，每个样本一个数据块。这只保证所打包 raw 数值的保存精度，不等同于跨引擎的每一步计算都 bit-identical。

来源元数据包括报告 id、UTC 时间、软件版本、raw 定义、seed、max_events、样本 total_count/event_count、PnN/PnS/range、spillover、labels，以及输入 path/size/SHA256。文件在加载和打包前后检查指纹；发生变化的样本判为失败。JSON 对 `<`、`>`、`&`、U+2028/U+2029 安全转义，不把样本标签解释成 HTML 脚本。

### 成功、失败与兼容批次

- 终端结果包含 `out_file`、`bytes`、`sample_count`、`sampled_count`、`embedded_event_count`、`total_event_count`、`failures`、`warnings`。`sampled_count` 是被 cap 截取的样本数；总事件数只累加成功样本。
- 全部成功退出0；部分样本失败时仍可生成其余成功样本的 HTML，退出2，并在终端与报告元数据保留失败明细。全部失败或命令级错误退出1，不生成有效的空报告。
- 缺失/歧义通道、无效 spillover、损坏文件、输入指纹变化、不适用的计划等不能被伪装成正常样本或0事件。限制 `--channels` 导致所需列缺失属于命令错误。
- 无 plan 时以首个成功样本的通道集合和默认荧光变换参数作为兼容批次基准，后续不兼容 panel/range 的样本明确失败，不合并一套对各样本都不适用的 union 变换。已有 plan 也必须能在各样本解析所需通道。
- 为保证导出方案可由 Python 全量复算，panel 别名不得遮蔽同名物理 PnN；显式补偿矩阵的 detectors 必须使用实际 PnN，不能使用 panel 别名或 PnS。普通门、变换和统计仍支持精确 PnN、唯一 PnS 和独立 panel 别名。
- 软件能解析同名通道不代表仪器、染色、PMT 或批次在生物学上可比较；不同批次应分开报告或使用明确验证的方案，不能通过通道名称自动宣称可比。

## 在工作台里操作

### 分组、逻辑样本与同组门树

左侧按组切换/筛选样本。分组可折叠；点击组名直接转为原位 input，Enter 或失焦保存，Esc 取消，空名称保留原名。输入法组合期间不把 Enter/失焦误当成已完成编辑，常规异步刷新不打断正在输入的组名；不再常驻“改组名”按钮。逻辑样本仍可改显示名和所属组。**同组共享一份 plan 和门树，各组 plan 独立**；修改当前组的门不修改其他组。切换组时保存并恢复该组方案和视图，batch 检查与统计表使用当前组。

组名在样本分组、当前组标签及相关入口以浅蓝色区分；摘要元数据与名称紧凑同排，窄时自然换行，保留名称和字体可读性，不设固定高的第二行。颜色不改变group ID、样本归属或统计。组名旁补偿badge只读取**该组已提交plan**：embedded为内嵌补偿、矩阵对象为custom、data_state=already_compensated为数据已补偿（其compensation仍必须none）。uncompensated+none即使含SPILL也无已补偿badge；未应用草稿不更新其他组/当前组badge。状态详文由`FacsDisplayLabels.compensationState`给出，不从原元数据存在矩阵推断已生效。

组名旁的“已补偿”和“N 个门”是等大的可拖动标签，默认右对齐在组名行末。已补偿标签按补偿内容着色：`embedded` 用青绿，不同自定义矩阵按矩阵/检测器签名取不同色，`already_compensated` 以及未匹配类型保持原有默认色。把标签拖到另一个分组可单独应用补偿设置或整套门：源/目标都不得启用逐样本方案；目标每个逻辑条目必须包含门所用通道（补偿则必须包含检测器，embedded 还必须有内嵌 SPILL）；目标已标记数据已补偿、缺通道、逐样本方案或内嵌矩阵缺失时拒绝并在状态栏给出明确中文原因。应用门会复制门几何和所需变换、清理目标中引用旧门的 statistics/plots/统计表列；应用补偿会复制 compensation 与 data_state，门保持不变、数值按新补偿重算。两种应用都是一次可撤销操作。

样本行专用 grip 用于拖到目标组，样本名称区域继续用于选择/切换。拖动已选 entry 的 grip 时，选中集合一起移动（包括跨来源组的已选项）；拖动未选 entry 的 grip 时只移动该 entry。移动后共享**目标组 plan**，不把来源组方案带过去，不复制 source/事件或修改原 FCS。组标题的独立 grip 用于上下排序，并显示放置位置；键盘聚焦组 grip 时也可用 Alt+↑/↓排序。取消拖动不提交移动或顺序更改；原样本“设置”仍可更改所属组。

样本列表的选择规则如下，作用于逻辑 entry：

- 普通单击：只选中点击项，并将它设为 active 分析样本。
- Ctrl/Meta+单击：切换点击项的选中状态，保留其他选择；点击项仍成为 active，因此 active 可以不在多选集合中。
- Shift+单击：从选择锚点到点击项，按**当前可见顺序**选取连续范围，替换原选择；Ctrl/Meta+Shift+单击将这个范围并入已有选择。被筛除或仍在折叠组内的样本不新加入范围；筛选使组展开时，以实际显示的匹配样本为准。锚点当前不可见时仅将点击项作为范围，不顺带加入隐藏项。

**多选集合与 active 分析样本是两件事**：active 决定当前图与所属组方案，选中集合决定批量复制对象。“复制所选”只处理集合内 entry，不额外加入 active 或整组；选择计数条使用14 CSS px文字，原数据份数与逻辑分析条目数单独区分，空集合时按钮禁用，可用“清除”清空选择。范围操作不新纳入隐藏项；Ctrl/Meta+Shift 的并集保留原先已经选中的项，筛选/折叠不等于清空选择。

批量复制按每个 entry 的**来源组**划分：同一来源组内的多个选中样本一起复制到同一个新独立组，克隆该来源组的 plan/视图；跨组选择分别新建目标组、克隆各自原方案，不把所有 copy 统一套用 active 组 plan。单条行“复制”只复制该行，也默认进入新独立组。所有副本生成新逻辑 entry，复用原 `sourceId`、事件块和来源指纹，不复制原 FCS；复制完成后新副本成为选中集合，首个副本成为 active。可在独立组编辑不同策略；若把副本移入已有组，它将共享目标组方案。

单条行的“复制/设置”按钮在支持精确指针的桌面上默认弱化隐藏，hover 到该行或键盘 focus 进入该行时出现；触屏仍显示可操作入口，不依赖悬停。“设置”仍用于改该逻辑样本显示名与所属组。界面不常驻 Ctrl/Shift 教学文案，选择操作说明保留为 sr-only 无障碍描述，以上快捷键仍可使用。

“删除所选”通过 `FacsWorkspace.removeEntries` 仅移除选中逻辑 entries，不删除或改写原 FCS、物理 source 描述或 HTML 内嵌事件；可撤销/重做，不把删除理解为去除原始事件。删除 active 后重绑剩余有效条目并取消旧视图/拖动；全部删除时保留组 plan，显示空工作区并禁用依赖 active 样本的圈门/补偿/UMAP 操作。可撤销原删除，或“从内嵌来源恢复分析样本”：按各物理 source 重建原始逻辑条目，不重新读盘，也不重建已删除副本的全部历史组别关系；完整恢复原逻辑关系用撤销或此前保存的 HTML。

组名旁的弱化删除按钮删除整个分组，与“删除所选”分开。空组直接删除；有条目的组先在原生确认对话框列出**全组逻辑条目数**，显式按“删除分组及样本”后才一次移除该组及其全部逻辑 entries，范围不受样本搜索、折叠或多选影响。取消、Escape或背景关闭不提交；确认期间组、plan或条目发生变化时拒绝旧确认，需重新选择删除。

整组删除保留原FCS、物理source元数据和全部内嵌事件块，并作为一次可撤销/重做的操作。删除最后一组后显示空工作区，内部仅保留用于恢复的空组，界面隐藏该占位；从内嵌来源恢复分析样本后显示可用组，新增实际分组则替换空恢复占位。恢复来源不重建被删组的原plan、逻辑副本和历史组别关系，完整恢复使用撤销或此前保存的HTML。

**同源副本仍是同一生物学样本，不是独立重复**，不能用副本数量充当 n。当前不提供 per-entry/单样本门 override，不同策略通过分组表达。

未含 workspace 的既有 HTML/state 由界面初始化迁移为默认组，保留已有 plan；无 plan 的 Python 打包器不自行编造另一套 workspace 方案。已有单 plan 的导入应用于当前组，其他组保留。

### 独立可编辑面板与布局

布局仍由原生 `select#plot-layout`依次提供 `single`（1图）、`dual`（双图，两等宽列一行；可见面板2、子图slot 1）、`focus`（左1大图跨两行＋右2小图，共3图）、`quad/nine/twelve/twenty/twenty-five/thirty-six`（等大4/9/12/20/25/36格）；`dual`、`focus` 菜单隐藏但代码保留。single/dual/quad按实际可用视口保持整板总高相同，quad两行包含在该总高内；header按内容排布，focus/nine/twelve/twenty/thirty-six及窄屏可读fallback保留。`layout-picker.js`的 `FacsLayoutPicker.enhance(select)`原位增强已有select，不替换值、监听器或键盘/change行为；支持 `appearance:base-select`及 `::picker(select)`时选项/当前值使用内嵌SVG图标，不支持时保留原生文字fallback。focus同一grid外框顶底对齐，窄屏响应式堆叠，Canvas按实际尺寸/DPR重绘。

**每个可见面板均可成为active，包括config为null的空格。** 多图时单击非活动图/空格切换active，以边框与“活动”标记指出目标；single保留内部active并隐藏强调。清空活动面板后保持空白，不自动选择其他有图格、不将旧config回填。共享工具栏、轴设置、样本与面包屑跟随真实活动上下文；空图无有效群体/选中及统计，不显示前一图计数/marker或沿用旧mask。

已有有效图的编辑画布及监听器随active移动，其他图保留独立画布。已完成事件加载的图可从首次有效pointerdown起笔，尚在加载时提示等待；空白、加载中或过期异步结果都不能使用旧图映射圈门。保持空active不妨碍另行保留显式复制来源，两者用途分开。

全板只保存在全局 `state.ui.plotBoard`，不进入各组 view：

```text
{version:2, layout, activePanelId, panels:[{id, config, ui}, ...]}
FCS config: {kind:'fcs', entryId,groupId,gate,x,y,type,space:'transformed',ranges,colormap,dotPalette?,linePalette?,histMode}
UMAP config: {kind:'umap', runId,gateId,sourceId,entryId,groupId,viewport:{xRange,yRange},colorBy,marker,origin}
Subset config: {kind:'subset',branchId,runId,entryId,sourceId,groupId,gate,x,y,type,space:'transformed',ranges,colormap,dotPalette?,linePalette?,histMode}
FCS ui: selected/tool/views/history/activeViewId/trackingGate/trackingEnabled/backgate
```

最多36个有稳定id的面板，config不复制事件数组或plan；kind为fcs/umap/subset。旧无kind配置迁移为fcs，旧 `{layout,slots}` 和focus历史第三侧图保留到隐藏面板，缩小布局不删除配置。普通FCS格保存当前群体、轴/范围/图型与面板UI，同组仍共享普通plan；UMAP格保存同一run的指定source投影，subset格保存独立branchId/runId和普通通道视图，分支plan存 `state.subsetAnalyses`。`slots`仅为panels[1..35]的兼容投影。

各格提供原生样本选择与组内 `‹ ›`循环。普通FCS格可明确选择其他组，采用该组plan/视图；UMAP/subset格候选只含run声明且仍在原组的entry/source，切换只投影同一run或计算同一分支的source root，不重新降维。循环始终限所属组并参与搜索，折叠/多选不改变候选；单候选禁用、零候选保留并提示。排序抓柄与稳定panel id/UI一起移动，菜单仅“放入当前图 / 清空”；外部轻关闭不吞首次有效绘图事件。UMAP画布复用外层工具栏，panel/single隐藏独立复杂控制区，多图不注册wheel缩放处理。

可从当前有效图、右侧群体/门树拖视图到面板，或使用“添加图 / 放入当前图”；使用来源entry/group/run/branch上下文，不移动样本或创建副本。1.11“添加图”在single已有图时禁用且调用为no-op，single空白时只填本格，不扩展focus。多图优先填活动空格，否则只使用当前可见空位，不借隐藏容量、不覆盖已有图。

复制内容来自当前有效图或独立保存的近期已验证`{config,ui}`，由主控`getCopySource`显式提供；空活动图本身仍是null，不能伪造captureCurrent。使用前重验entry/group/source/run/branch和config/UI时效，迟到回复/过期mask不得填回。没有有效来源或容量时Add不可用。普通格按自身组最新plan重绘，UMAP按保存run，subset按branch.plan及重验source root；身份失效明确提示，不回退active来源/root。

模块接口保留 `createController/getBoard/setBoard/captureCurrent/renderPlot/activatePlot/isValid/describePlot` 的接线约定，以及 `syncActive/activePanel/activatePanel/isMulti`、`capturePanelUI/onActivate` 与样本选择回调。激活先保存离开面板的 config/ui，再载入目标；重绘保留真实编辑 DOM，异步非活动图采用 generation、AbortSignal 和独立 canvas，过期结果不得覆盖新配置。

### 组合工具栏与整板可用高度（1.16批准约定，保留1.13历史）

圈门、图形/布局、高亮/追踪三区保留控制ID、监听及可访问性语义。仅`single/dual/quad`中`#gate-tools`独占一行；图形选项、自动填图/同步切样本及高亮/追踪、计时/重置在放得下时共用另一行，窄屏自然换行，不为隐藏控件预留空间、不缩小字体。其他布局保持原样。按真实测得的header、工具栏、导航、间距及可用视口计算整板预算，自动利用节省出的额外空间；single/dual/quad维持相同整板总高，quad两行共同分配该高度，不预设额外固定扣高。

single/dual/quad从实际可用视口计算相同的**整板总高度**，包含卡片标题/导航、图体及行间距；quad两行共同分配该总高，不能把每行都设为single高度或按卡片正方形反推。header按内容排布，Canvas按可用图体及DPR重绘；不以方形body/整卡定高。focus/nine/twelve/twenty/twenty-five/thirty-six保持原尺寸约定，窄屏沿用可读fallback，尺寸变化不改数据轴ranges、mask或门几何。1.14终版1280×720实测single/dual/quad整板均高346px、同顶317.59375/底663.59375，quad单页可见；历史1440×900合并布局及390×844窄屏观察见[1.14验证记录](workbench114-validation.md)，不推定1.15或所有设备已验收。

1.15页面header按内容自然排布，桌面目标约64 CSS px，标题21px/副标题13px；响应式标题18px，粗指针控件目标44 CSS px。允许控件与文字换行，不强制定高、不挤占可访问操作。仅标题栏预览使用1.14 runtime＋1.15 CSS：1280×720实测header高64px、标题21px/副标题13px、按钮高36px且无溢出；宽850px时header高64px、标题18px、中部信息隐藏；宽390px时自然高102.49px、标题18px。850/390预览的视口高度与DPR未提供，不补写。终版release_final另测1280×720：header64px、标题21px/副标题13px、所有按钮36px、无header溢出；稳定single/dual/quad整板均top295.59375px、高368px、bottom663.59375px。一次resize后未稳定的single648px读数排除。终版390×844、DPR1实测header102.4921875px、标题18px、设置/导出14px，header client=scroll=375px、文档375<390，无横向溢出；展开导出菜单按钮均在视口内且未被header裁切。终版850×720、DPR1另作合成DOM布局检查：在`analysis-job-host`内使用既有`.umap-job-bar`类、长QA名称/状态、进度及查看/取消控件，header从空态64px自然增至135.9921875px、中部flex显示，任务条360×69.5px，全部36px按钮位于header内、无横向溢出，截图检查通过。这只验证合成布局，未启动UMAP计算，不推定真实任务生命周期；临时节点不写入交付报告。粗指针44px经CSS结构核对，未做浏览器媒体模拟。证据范围见[1.15验证记录](workbench115-validation.md)。

### 多图进入群体自动填空位（1.10保留行为）

“自动填入子图”由全局 `state.ui.autoFillSubplots`控制，默认false。选项位于UMAP入口后的多图选项区 `#multi-view-options`，single隐藏控件但保留设置。仅**显式向前进入不同population**时启用：父面板保留原config/UI，子群体使用其定义或明确选择的视图，保留来源entry/group及正确返回历史，放入空子图并激活。

空位取当前可见子图的**实际视觉先列后行顺序**（先上到下，再向右），不以panel数组或DOM顺序代替；响应式堆叠时仍按实际位置判断。P1（panel索引0）、当前活动格、已有config的格及隐藏格都不作为目标。没有有意义的卡片矩形时，模块以布局/当前grid几何回退；不重排数组或DOM。自动进入不扩大布局，不覆盖父图或其他已填格。无合格空位时整次进入为no-op，群体、选择、历史、面板和分支均不提交。

建门、普通选中/统计选择、“返回上级”、面包屑/root/restore、同population切换轴或附加视图不触发自动填图。关闭开关或single仍按原活动图导航。此规则只约束进入动作，不改变显式“添加图 / 放入当前图”的既有布局行为。

UMAP局部门进入普通通道subset走同一容量门槛：先验证run、来源/成员、目标视图及可用空位，再将branch建立或复用和面板切换放在同一次提交内。无空位不新增空分支、不改变已有branch，也不先切群体再报满；已有分支plan/view不可被重新初始化覆盖。

### 同组同逻辑样本同步切换（1.10）

“同步切换样本”由全局 `state.ui.syncSampleSwitch`控制，默认false，同样只在多图显示控件。开启时，按**切换前**可见config与发起图相同的 `groupId + entryId`确定整批面板；根据发起图的当前组/搜索候选解析一次目标，全部匹配图切换到**同一个目标entryId**，不分别按方向各走一步。

逐面板先检查当前身份、目标source/配置及UMAP/subset的run成员与origin；全部预检通过后，对私有快照调用纯 `onSampleSelect`回调。回调不写全局状态；所有结果收齐且代次/来源/成员仍有效时一次板写入。任何图缺目标、缺run成员、来源冲突、过期或失败都整批不提交，不部分切换、不回退另一个run。普通面板保留各自群体/工具/视图/历史/高亮UI；UMAP/subset沿原换样本协议清除选择/草稿并重验mask，不复用旧mask缓存。提交后发起图保持活动目标。

不同逻辑entry的同source副本不匹配，其他样本/组与隐藏面板不变。显式跨组选择只改变发起图，不传播到其他组。面板前后按钮/下拉、键盘和左侧同组切换共用板级路径；列表多选与样本搜索规则继续独立，不因同步开关增加选中项。

`autoFillSubplots`和`syncSampleSwitch`只存全局 `state.ui`，不放进plotBoard未知字段、组plan或组view。完整HTML快照及undo/redo保留两个设置与板状态；切组不重置它们。`dotPalette`与`linePalette`则是每图/视图字段，保存规则见下节。

### 板级最小接口（1.11）

下表记录保留的板级接口；其1.11历史证据见[1.11验证记录](workbench111-validation.md)，不沿用为1.15结论。

| 接口 | 约定 |
| --- | --- |
| `getCopySource()` / `canAddCurrent()` | 前者由主控同步提供近期有效`{config,ui}`或null，不把复制来源当空active的实时config；后者同时考虑来源有效性及可见容量。single占用不可加，single空白填本格，多图活动空格优先。 |
| `dropPanel(ref,config,ui,{onCommit?}={})` | 第四参数为可选同步提交钩子，供预备cluster模型/branch与放图并入同一事务；校验/代次检查成功后、板提交前调用，不返回Promise或改板。失败不留下孤立门/branch。 |
| `emptySubpanelIds()` / `canEnterEmpty()` | 自动forward enter的可见空子图ID/容量，视觉先列后行，排除P1及active；single为空。此路径与显式Add填空active区分。 |
| `enterIntoEmpty(config,ui,{onCommit?}={})` | 先验证来源与配置、捕获离开图，再检查同代次空位；成功仅一次`auto-enter`板写入并激活目标，无空位false且无写入。返回boolean或Promise<boolean>。可选onCommit是同步提交钩子，只在全部验证后、写板前调用，供主控将预备branch/undo并入同一事务；不能返回Promise或改板。 |
| `getSyncSampleSwitch:()=>state.ui.syncSampleSwitch` | 主控提供选项回调；开关仍属于全局UI。 |
| `stepSample(ref,direction)` / `selectSample(ref,entryId)` | 返回boolean或Promise<boolean>；同组同步经上述整批预检后以`sync-sample-change`写一次，其他路径保留原行为。 |

### 对话框移动、缩放与关闭

工作台对话框沿用原生 `dialog/showModal`、焦点与Escape语义。`FacsDialogs.enhance`（`assets/report/dialogs.js`）把现有标题与控件组织为**完整标题栏**，顶部空白及上边中部同样可拖动；按钮、输入和可选择文本不充当拖柄。原控件保留节点与监听器，关闭/重置等进入正常flex排版的 `facs-dialog-actions`，标题可缩排/换行，窄屏action group可换行，不用绝对定位按钮覆盖标题。侧边、底边与各角仍可调整大小；上边中部优先拖动，上边缩放柄保留键盘操作。位置/尺寸受视口与最小值限制，“重置位置”同时恢复大小；标题聚焦时Alt+方向键移动、Alt+Shift+方向键调整大小、Alt+Home复位，缩放柄支持方向键和Home。

主指针在对话框矩形外的背景上按下并松开才按背景关闭；从内部拖到外部、移动标题或缩放边缘不会误关闭。关闭走各功能自己的回调：补偿丢弃未应用草稿并使迟到校验失效，导入取消暂存提交；UMAP只关闭窗口，已启动任务继续，终止计算仍使用显式“取消运行”。设置 `closedby="any"` 并在不支持时提供背景关闭fallback；原生Escape同样保留这些归属规则，不用自造焦点陷阱。UMAP画布在弹窗尺寸变化后按容器/DPR重绘，补偿概览随视口重新安排可见tiles；移动/缩放不会改变门或结果数值。

### 几何门、参考线与快捷操作

本节的“组plan/组view”描述普通FCS上下文；进入UMAP通道subset后，同一套普通工具、门视图、追踪及统计作用于该分支的 `branch.plan/view`和验证后的source root，不写回普通组。UMAP坐标面板使用独立run-local几何，见后文。

提供三种二维图：伪彩密度、等高线、点图；另有一维直方图。可以选择通道、父门、配色和直方图纵轴模式，显示坐标支持 linear/log10/asinh/logicle。backgate 可高亮所选群体。绘图与统计的范围由内嵌事件和当前门决定，不能凭画面点数估算群体事件数。

1.14配色字段独立：点图`dotPalette:'blue'|'teal'|'purple'|'orange'|'gray'`，密度`colormap:'classic'|'viridis'|'gray'`，等高线/直方图`linePalette:'auto'|'blue'|'teal'|'purple'|'orange'|'gray'`。入口随图型显示对应选项，UMAP保持保存marker/cluster颜色；切换图型保留各字段，不互相映射。linePalette=auto沿用相应图型默认线色，旧缺失按auto读取；dotPalette旧缺失按blue读取，均不强制补写旧记录。

`linePalette`的冻结保存边界为普通/通道subset面板config、currentView、gateViews、views、populationViews.items[].view、workspace组view和subset branch.view，并随完整HTML及undo/redo保留显式值。仅改配色不重建稳定panel/display/population ID，不改父显示关联、gate.parent、数值plan、ranges、mask或统计；Canvas、fallback、树/batch预览和图形导出消费同一显示值。显示字段不改变数值引擎接口。

点样式按**有限父群体事件数**选择，范围外有限事件仍参与该计数，显示裁窗不改变其判门或统计；0事件不绘点。当前 `FacsPlot.pointStyle(count,options)`的alpha/直径约定如下，直径为CSS px，DPR不改变其含义。

| 有限父群体事件数 | alpha | 点直径（CSS px） |
| --- | --- | --- |
| 1–10 | 0.94 | 3.0 |
| 11–100 | 0.90 | 2.8 |
| 101–1000 | 0.84 | 2.4 |
| 1001–10000 | 0.68 | 1.9 |
| >10000 | 0.55 | 1.5 |

`FacsPlot.dotPalettes()`返回新的`[{value,label}]`；`pointStyle`返回`{count,alpha,diameter,color,dotPalette}`，缺失配色按blue读取。1.13的classic保留原蓝/青/绿/黄/红中高色阶LUT，不作整条LUT通用主题对比度校正；明暗主题的稀疏足迹/轮廓只覆盖真实事件位置，重叠保留较高密度权重，不插值制造事件。原prepare分箱、平滑、`densityMax`及`sampleDensity`数值保留；1.16的classic ceiling显示约定已于1.19.1被独立未平滑nearest-count颜色路径替代，仅保留历史意义。此前classic事件footprint保留的描述属于旧阶段；当前light classic统一采用标准242×232、`preview:true`、默认字体布局的thumb点层，side≈166并随轴标margin确定；native256占用格落入side后取最高rank，任意输出nearest-center放大同一ranks。标准thumb样式保留，主图轴与门使用主图分辨率，颜色分级不变。dark classic及其他图型保持既有足迹；旧visible512像素结果仅作历史验证，不代表当前整图精确FlowJo复现。Canvas、fallback及SVG内嵌PNG共用显示样式；`draw().highlight_count`仍为父mask内有限高亮事件数，含范围外事件。显示修改不改数值、事件位置/数量、ranges、mask、分母或统计；对应历史专项与HTTP观察见[1.14验证](workbench114-validation.md)，不能推定1.15、未执行浏览器或文件重开已通过。

可创建逐点多边形、手绘多边形、矩形、原生椭圆和直方图范围门，也可在精确边界编辑器中输入几何参数。选择模式支持拖动已有门/多边形顶点、调整矩形与范围边界、缩放或旋转椭圆。多边形可双击边加点、Alt+单击顶点删点（至少保留3个）。

- `freehand`/“手绘”（快捷键 F）：在二维图按住指针拖一笔，松开自动闭合为 polygon，写入当前组 plan。轨迹按相邻点至少2 CSS px采样，使用 Ramer–Douglas–Peucker（RDP）1.5 px容差简化，最多2048轨迹点；达到上限而仍需新增点时取消本次轨迹并提示重画，过短/不足三个有效点的轨迹不建门。像素参数仅用于采集几何顶点，最终按显示映射转为声明空间的门坐标，不是事件抽样，也不改变统计事件数。Esc、指针取消等取消未提交轨迹，完成后保留手绘工具以便继续。

- `quadrant`/四象限：悬停时保留经过指针位置、横纵贯穿绘图区的虚线参考线；点击交点新建四个显式`type:'quadrant'` sector门，初始`xTop=xBottom`、`yLeft=yRight`为普通十字。选中后上/下竖臂分别只水平移动`xTop/xBottom`，左/右横臂分别只竖直移动`yLeft/yRight`，拖中心平移全部阈值，中央连接段由确定性拓扑连接。普通/subset/UMAP/合并共同规则见下节。
- `range`/范围：在直方图建立有限区间。
- `bisect`/二分：在直方图悬停时显示贯穿绘图区高度的虚线阈值参考线，点击后按阈值建立两个不重叠范围门。
- 象限/二分的body命中与阈值线、控制柄编辑命中分开；选择模式双击body进入对应群体，阈值/控制柄继续联动编辑。精确数值按实际物理X/Y轴及门声明空间解释，min包含、max不包含；命中用几何不追加进SVG产生重复轮廓。
- 悬停参考线只是预览，不进入 plan、命中门或 PNG/SVG 导出；离开绘图区、取消或换工具时清除预览。
- 原生椭圆：从长轴端点 A 拖到另一端点 B，A–B 是**完整长轴**，中心为中点，长半径为距离的一半；默认短半径是长半径的 **0.45倍**，方向沿 A→B。选中后显示四个缩放方柄和一个旋转圆柄；移动、缩放和旋转保留门声明的原数据空间，既有 raw/comp 椭圆不会因显示变换而变成 transformed 门。
- 选中门后可在快捷名称框改名，无需打开几何 JSON；名称不得为空、重复或为 root。改名同步子门 parent、Boolean refs、统计/图形/表格中的门与分母引用。只改名不改变几何或解除四象限/二分联动；单独精确修改关联门几何时可能解除联动，应检查门树及实际边界。
- 建门、快捷改名、进入/返回群体后保留当前工具，不自动切到 select。任意绘图工具下，已选门的可见白色控制柄优先命中，可拖多边形顶点、矩形/范围边界、椭圆缩放/旋转及象限/二分交点；拖完不重置原工具。该优先级不扩大为任意门内部/线条抢占绘图，整体移动仍用选择工具；已有逐点草稿不抢交互。暗色主题强化门线、文字背景及白色控制柄对比。直方图和二维图工具需要兼容的图形类型；主动切到不兼容图形时可回到 select。
- “数值”位于圈门工具栏，保留按精确边界建门及已有门边界编辑。旧的“对所选门创建 NOT”入口由手绘“排除”（N）替换；已有 Boolean（包括 NOT）数据和其下游引用仍读取/计算/保存，不因升级删除或跳过。
- “排除”在活动面板当前群体 P 中一笔圈出要排除的区域 B，保留 `E = P & ~B`。plan 内使用同父级的隐藏辅助 polygon（`ui_internal:true, ui_exclusionFor:visibleId`）＋可见 Boolean NOT（`ui_exclusion:{boundaryId}, refs:[boundaryId]`）；数值引擎正常计算两个门，UI 的群体树/默认统计选择过滤显式辅助节点。虚线、稀疏斜线和减号标记圈内排除区域，标签/计数/比例对应可见 E，主比例为 E/P，不能把圈内 B 的 count 当排除门结果。边界使用普通 polygon 的判门规则；编辑可见排除门调整配对 polygon，删除可见门同时移除辅助及依赖，撤销恢复配对。

### 平移四象限：科学几何、联动与迁移（1.15）

普通FCS和通道subset的新门写各自plan，UMAP新门写run-local模型，合并新门写当前二维scope；四个sector仍是独立门，保留各自ID、名称、颜色、parent/局部层级与删除目标。普通/UMAP门有恰好两个通道`dimensions`，合并仍使用scope所绑定的X/Y；有限阈值按门声明空间解释，不存CSS像素、事件IDs或视窗裁剪多边形。

```text
type:'quadrant'
quadrant:{version:1,xTop,xBottom,yLeft,yRight,sector:'--'|'+-'|'-+'|'++'}
ui_group:{id,type:'quadrant',version:1}
```

`quadrant`是科学定义；`ui_group`仅为编辑联动，当前实际存在且上下文一致的成员才一起更新，不决定mask、不替代门身份，不补造已删/缺失成员。上/下竖臂的`xTop/xBottom`只接受水平位移，左/右横臂的`yLeft/yRight`只接受竖直位移；中心将相同dx加至两X阈值、相同dy加至两Y阈值。

连接段按阈值选择确定性拓扑：仅在`xTop>xBottom && yLeft<yRight`时选NE/SW接点，其余选NW/SE接点，再以有序半开测试和确定性对角规则处理边界；默认拓扑的连接段归`++`，NE/SW拓扑的连接段归`+-`。绘图多边形的闭合边界不替代这一分类规则。初始十字以`x>=threshold`/`y>=threshold`归正侧。分类独立于视窗，只有X/Y均有限的父群体事件进入sector；当四个sector均在时，每个有限事件恰属一个sector。非有限事件仍保留在既有父门/输入分母，故有非有限事件时四比例总和可小于100%；空分母保持null。删除一个sector后不再声称剩余门覆盖全部有限父群体。

共享`FacsQuadrant`（`quadrant.js`，页面/Worker/CommonJS）提供`normalize/classify/compile/segments/polygon/move`；Python `quadrant_geometry`提供`normalize_quadrant/classify_quadrant/quadrant_mask/quadrant_polygon`，使用同一分类与tie规则。普通组plan的`analyze`与workspace原FCS全事件复算支持显式新类型；UMAP/subset/合并的局部范围仍只由其HTML上下文承载。renderer仅为显示把臂、连接段或sector轮廓裁至当前范围；offscale有限事件仍按原spec判门，分母不变，不能把裁剪轮廓回写为科学几何。

旧普通`ui_group`联动矩形仅在**首次显式拖动**且元数据、轴、space、parent与几何一致时升级：保留稳定IDs、children、引用和已删成员状态，被动读取/恢复不迁移。旧独立UMAP/合并矩形继续按矩形读取，不自动建立联动；不把旧矩形仅凭相邻外观推断为新四象限。

Delete只删除显式目标sector及其本来应处理的子树/依赖，不连带删除兄弟，也不再生缺失成员。一次完成的联动拖动只产生一个undo；Esc、pointercancel、撤销前取消和上下文失效恢复拖前快照。开始与提交时核对group/plan/entry/source、subset branch/run或UMAP run/model/merge scope、revision和异步代次，过期手势不提交。精确四阈值编辑同样只更新当前既存联动成员，个别名称/颜色/删除仍独立。

schema-1保留编号但显式扩展`type:'quadrant'`；新读取器保留旧类型语义，旧读取器应拒绝未知类型。不能把新类型伪装成旧rectangle，也不能声称旧版忽略spec仍会正确执行。普通plan示例与全量计算边界见[分析方案](analysis-plan.md)。

### Delete焦点与删除边界（1.13保留）

Delete按事件所属焦点解析目标；文本输入/可编辑控件保留原编辑行为。

| 焦点 | 动作 |
| --- | --- |
| 样本列表 | 删除选中逻辑entries，保留原FCS/内嵌事件 |
| 面板卡片或标题 | 仅清空该面板，不删群体或样本 |
| 普通FCS/subset画布 | 仅删除当前上下文中显式选中的可见门；无显式目标则无操作 |
| 右侧群体列表 | 删除当前显式统计选择对应的population，不读取画布的旧选择 |
| UMAP画布 | 由本地owner消费事件，不冒泡触发普通群体或面板删除 |

空白画布点击清除显式门目标，不把当前父群体默认为删除对象。生物学删除只移除目标自身子树及其必要配对/依赖清理，不扩大到父群体或无关兄弟；subset限定当前branch。普通渲染、恢复、引用清理和删除目标共用上下文解析，按自身group/entry/source/branch与时效核对，不借用活动图旧状态。

### 追踪群体（T）

选择“追踪”或按 T，在活动面板按住手绘并松开，创建当前组 plan 中的真实 `type:'polygon'`、`tracking:true` 门，`parent` 是创建时当前群体，坐标空间为 transformed。采点/简化沿用手绘规则，支持正常门树、统计、改名、边界编辑和撤销。

`state.ui.trackingGate/trackingEnabled` 是活动编辑上下文；各面板自己的追踪选择/开关存入 `panel.ui`，激活时恢复，workspace 组 view 仍保留兼容字段。可选择该组追踪门并开关高亮；关闭仅停显示，不删门。开启后返回祖先或分析 root、改变显示通道时，Worker 使用该追踪门的 mask 高亮**同一物理 source 的相同内嵌事件索引**，不会按表达字段值匹配或识别 cell type，也不把不同 FCS 的行号当成同一细胞。换样本是对其内嵌事件按同组门几何重新计算，不声称跨样本追踪细胞。

plan保存追踪几何、parent、通道与tracking标记，不保存事件IDs；HTML保存面板UI与组view，重开/编辑后重新判门。历史`tracking:true`门可以是旧版支持的其他有效几何，不因新建工具只生成polygon就隐藏或删除。内嵌事件可能是原FCS固定子集，追踪不增加原始事件或重复。

“高亮所选”（`backgate`）和追踪（`trackingEnabled`）共用一个互斥策略：启用任一个将另一个关闭，关闭不自动启用另一项；两者都false合法。界面控件只投影保存UI，不能在DOM默认checked或非活动图渲染中另造开关。`trackingGate`可在关闭时保留有效选择，selected仍由面板选择逻辑管理。

纯模块 `FacsHighlightMode`（`highlight-mode.js`）不修改plan、几何或传入UI，返回新的三个字段，由宿主合并进完整UI：

| API | 规则 |
| --- | --- |
| `normalize(ui,plan)` | 返回`{backgate,trackingEnabled,trackingGate}`。先核对保存ID确属该plan实际`tracking:true`门，再解决双true；有效追踪启用优先，无效追踪关闭、保留原backgate。被动恢复绝不另选首门。 |
| `set(ui,{mode:'selected'|'tracking',enabled,trackingGate?},plan)` | 用户意图入口。开追踪时按显式有效ID、有效保存ID、首个真实追踪门选择，无门报错；关任一模式不自动开另一模式。 |
| `target(ui,plan)` | 有效启用追踪ID，否则backgate启用时的ui.selected，否则null；活动图、非活动图及Worker请求采用同一目标。 |

普通组view和subset分支view均保留backgate；panel restore需先取得自身plan再normalize，不能在无plan时丢弃双true中的selected高亮。旧tracking门及其下游依赖继续读取/计算/保存，不用迁移清理换取UI互斥。

### 物理通道显示标签与补偿上下文

`FacsDisplayLabels`（`display-labels.js`）是纯UMD模块，可用于页面/Worker或CommonJS；无DOM、活动组全局状态或数值补偿。统一基础标签为`PnS (PnN)`，PnS空白或与PnN相同则只用PnN；选项值、plan引用、detectors、匹配键和源metadata始终是原实际PnN，不把显示前缀写回ID。

| API | 规则 |
| --- | --- |
| `compensationState(plan)` | `{compensated,kind:'none'|'embedded'|'custom'|'already_compensated',label}`；优先读取已补偿data_state，再embedded/矩阵对象，其他为none。不因存在SPILL自动开启。 |
| `channelLabel(channelDescriptorOrPnN,plan,{space='transformed',physical?}={})` | 物理通道在有效补偿的comp/transformed空间加一次`comp-`；already_compensated即使raw仍加，uncompensated raw不加。默认除UMAP1/2外physical=true；count/density等非物理纵轴调用时必须明确physical:false。 |
| `axisLabel(sample,plan,pnn,options?)` | 按精确PnN取样本descriptor再格式化；PnS仅显示，不参与模糊匹配。 |

补偿上下文中的**所有物理轴**都采用上述前缀，包括FSC/SSC/Time；前缀表示该视图的数据状态，不声称每根轴都在矩阵detectors中。UMAP1/2坐标及事件数/密度纵轴不加前缀，计数、UMAP坐标及数值计算不因标签变化。

普通活动/非活动面板、树卡/batch各用自身普通组或branch.plan；补偿对照的“当前”与“候选”分别用各自快照，不能用候选标签覆盖当前。merge与异步PNG/SVG取已完成不可变快照，切换active组不改已冻结导出；保存UMAP的marker/CSV标签用run.provenance中启动plan/space及通道描述，不重读当前组plan。后续变补偿可使run历史，但不能改写其保存值或把历史标签套当前图。

### 显示范围与变换保护

直接点击图中 FSC-A、SSC-A 等 X/Y 通道标签按钮，打开对应轴的通道、显示变换和 min/max 设置弹窗，不需要图下额外一排轴 controls；标签按钮可用键盘聚焦，直方图只提供适用的 X 轴入口。坐标轴的显示 min/max 只裁剪视窗，不筛除事件，也不改变门几何或判门；视窗外事件仍参加其适用的门与统计。复位显示范围也不是删门或重算补偿。门树缩放是独立操作，不改这些数据轴 ranges。

页面新建几何门使用 `transformed` 坐标。某通道已有 `space=transformed` 门时，替换该通道变换会改变门含义，因此界面阻止直接替换；可只修改显示范围，或先移除相关门再调整变换并重新建立/审阅门。不要通过导入修改过的 plan 绕过语义检查。已有 raw/comp 门保留其原数据空间，不因换显示刻度就改写门坐标。

### 群体的定义视图与同层视图

新建普通门仍记录组共享 `gateViews[gateId]`：X/Y、图型、独立ranges、配色/直方图模式及transforms签名；进入群体后恢复保存的定义视图。**主卡与附加卡的预览都计算卡片自身population mask**，不是父群体事件加自身边界。各卡使用自己的保存视图；1.19批准约定为叠加自身兼容边界和匹配显示轴的直接子门边界（含quadrant），父卡同一quadrant组只绘一次，叶卡保留自身矩形或自身sector轮廓，屏幕与导出一致；排除门卡显示保留的圈外population，而非被排除区域的计数。旧门缺创建记录时仍用标明derived的推导视图，不伪造历史范围、不用旧快照覆盖当前方案transforms。

在同一群体中换轴、图型或显示范围后首次创建子门，`recordParentView`将唯一且未使用的主显示快照原位更新、保留稳定ID；**ROOT与其他population适用同一规则**。已有显示分支使用，或当前组UMAP通过显式parentDisplayId、null主视图回退、provenance关联依赖旧视图时，保留旧快照，按签名复用/新增附加视图。subset只处理自身branch.view，不借用普通组挂载或改写其他分支。此更新不改生物学门几何/parent、创建时gateViews、count或分母。其他不同有效显示仍形成附加视图卡。1.19批准清理范围仅为未被引用的空继承显示快照；已被子门父显示关联、UMAP等有效引用使用的视图，以及真实有效视图必须保留。空继承显示不等于零事件生物群体，不据此删除生物门或零事件群体。**附加卡与主卡是同一个 population，处于同一生物学深度**，使用相同 mask/count/分母，不增加门、重复或新的群体层级。主卡与附加卡都显示自身事件，所保存的轴/范围/图型可不同；子门连到创建时所用的父显示身份，但 `gate.parent` 始终指向原来的生物学父群体。

普通组view或独立subset branch.view保存 `populationViews={version:1,items:[{id,populationId,view}],gateParentView:{childGateId:displayId}}`；显示id稳定，去重依据解析后的显示轴、有效范围、图型与相关变换签名。子门创建前捕获**父群体当时完整显示快照**，`ensure`取得/复用该显示id，`link`核对其populationId正是子门真实parent，再记录gateParentView；不得只复用上一次ui.activeViewId，因实际轴可能已变。同population的其他视图与面板不覆盖这份快照，子门连到对应显示branch，真实`gate.parent`、判门与分母不变。

`FacsPopulationViews.project`的1.19批准预览契约为自身mask＋自身兼容边界＋`matchingChildren`直接子门边界；`matchingChildren`包含quadrant，自身边界单独处理，不以`gateId:null`排除自身轮廓。绘制父卡时同一quadrant组只绘一次，叶卡显示自身矩形或自身sector轮廓，屏幕与导出一致。具体请求字段以Main最终实现为准。**root拥有depth 0真实“全部事件”卡**，普通一级门从其实际父显示连出；用于子门的root附加视图同在生物学depth 0。标题区紧凑root导航不能替代卡片。这保留own-population预览，取代1.6 compact-only root语义。

`activeViewId`只在其population、解析后的X/Y、范围和图型签名与当前实际视图一致时有效；改轴/范围后重新匹配或清空，不能保留错误id。导航恢复快照时再校验ID与实际轴一致，subset使用自身branch而非普通组视图。旧门缺创建记录用derived且不伪造历史范围。

| population-views.js API | 约定 |
| --- | --- |
| `normalize(model,gates,gateViews?,options?)` / `ensure(model,populationId,view,gates,gateViews?,options?)` | 返回新模型；ensure返回`{model,id,created}`，以有效显示签名复用/新建快照。 |
| `link(model,childGateId,displayId,gates)` | 仅能把子门挂到其真实parent population的显示ID；不修改gate.parent。 |
| `project(model,gates,gateViews?,options?)` / `viewKey(view,options?)` | 返回nodes/edges及显示签名；node包含displayId/populationId/parentDisplayId/view与own-mask预览请求，生物学depth独立于列表缩进。 |
| `rename` / `prune` | 改population引用保留显示ID、清除失效显示关联；不删生物门或重写旧几何。 |

### 预览尺寸、完整轴标题与样本导航

门树普通群体、root、同群体视图及UMAP卡使用 `FacsPlot.previewSize()`的 **242×232 CSS px**画布，`preview:true|{fontScale}`启用预览专用布局：绘图区保持方形，独立tick/axis字体与边距，空title/subtitle不占虚拟标题区。默认tick为10px、axis为12px；树缩放可传 `fontScale:1/scale`补偿可读性（模块夹在0.5–3），只调整文字/边距，不缩放事件或几何。批量卡按可用容器大小使用同一preview绘图规则；不是把每个batch容器强制为242×232。

1.10轴标题按绘制时**实际字体**进行像素测量，沿标签中心到画布可用边界的实际余量拟合；不因绘图区窄而忽略两侧空白。有空间优先保留完整通道名及原字体，空间不足才逐步缩字/省略；旋转Y轴同样按实际可用方向判断。Canvas/SVG共享拟合指标，SVG优先用可用的Canvas字体测量，无测量能力时才采用确定性估计；完整原文保留在SVG `<title>`及元数据。标题适配不改变绘图坐标、数据范围、mask或门几何。

`FacsPlot.draw(...).axisLabels`返回`{x:metadata|null,y:metadata|null}`。metadata包含`text/fullText/fontSize/fontFamily/font/availableWidth/center:[x,y]/width/rotate/color/bounds/measurement`；隐藏/无文字/过小画布可为null，measurement为canvas或estimate。主控轴点击层直接复用已绘的text、fontSize、fontFamily、center、rotate及可用宽度，fullText用于title/aria，不另以默认ctx字体测宽；命中padding也须限制在可用边界内。尺寸均为CSS px。

面板前后样本按钮采用40 CSS px，粗指针设备46 CSS px，位置计数为14px；最终面板题头以两行grid放置标题/菜单及样本导航。1.10曾在1600×1000/1100×900、DPR1的sixteen页面检查导航和溢出，并在1280×720生产Canvas QA确认长轴标题/fullText；具体数字与操作边界见[1.10历史验证](workbench110-validation.md)。1.11新增工具栏与quad图体后，实际布局、标题、高DPR、触屏及各浏览器行为须另行验收，不能把这些历史截图写成本版观察。

### 导航、完整分支树、批量检查与统计表

1.14群体badge同时显示N、比例与分母scope：普通群体注明父门/内嵌root，UMAP注明run或local parent及来源投影，subset注明本source分支root/父门。批量图为当前视图可见、轴匹配的直接子门显示N/比例，按所属群体mask及对应分母计算；不拿绘点抽样或裁窗N作分母，不计内部辅助门，不扩展到原FCS全量；空分母/错误保留null与提示。

- 单击底部门树缩略图/标题或“进入群体”、几何选择模式双击都会发起进入对应population和所选视图：默认在活动面板进入；多图开启autoFillSubplots且向前进入不同群体时，按上文空位规则保留父图并激活新子图，满格整次no-op。主卡恢复门定义视图，附加卡恢复自身轴/范围/图型；仅创建/选择门与同population换视图不触发自动填图。事件集合与显示身份分别处理。
- “返回上级”、面包屑/恢复历史优先使用该面板记录的有效完整返回视图；没有可用历史时，回退该子门有效`gateParentView`所指创建父显示branch，再回退父population主视图。创建父显示不能覆盖用户已有的有效返回历史；旧版导航/返回/隔离结果仅属于对应历史记录。恢复后`activeViewId`与实际轴/范围/图型签名一致，不因另一个同population视图曾显示就覆盖此分支。只导航，不删除门/分支，`gate.parent`与分母不变，同父换轴创建的门仍是兄弟。普通/各subset分支及每面板的历史相互隔离。
- **右侧列表按父显示关系排列**：用`parentDisplayId`构造分支顺序、缩进与虚线祖先导线，同population的附加视图以轴标签区分；不能只按生物学depth把所有兄弟/多视图平铺。root及其附加显示仍代表同一root，列表的显示缩进不改变判门层级。single单击进入该行对应population及视图；多图单击只更新统计选择、count、比例与强度，不改面板群体/轴/范围/图型、编辑选中门或高亮。多图双击或“进入群体”才发起进入，并遵守本版autoFillSubplots及满格no-op规则。
- 底部以cards与Bezier分支连线展示当前组完整可见门树；1.19批准应用默认`top-down`，并可选`left-right`，方向存全局`state.ui.treeOrientation`，缺失或无效按`top-down`。纯树`layout`默认`lr`保持兼容，应用显式传方向；布局缓存键含方向，PNG沿用当前方向。root用depth 0真实预览卡，标题区“全部事件”仅作快捷导航，分析root、`%total`和分母仍保留；显式内部辅助门不显示成群体。节点显示自己的轴及计数/父门比例，排除门显示配对边界和圈外结果；折叠按钮的 `+N` 表示隐藏的可见逻辑后代总数（含深层，不含辅助）。支持逐枝折叠、展开、高亮路径和门树PNG导出。显示树还接入UMAP run/本地门节点；导出遍历显示节点，包含root和同群体视图，不假定节点均存在于plan.gates。
- 门树沿用scale及内部scroll坐标，无可见滚动条。普通滚轮/触控板按pixel/line/page单位归一化，围绕指针锚定缩放10%–250%，不要求Ctrl/Meta；空白左键拖动及方向键平移，Esc/指针取消结束抓取。适应/聚焦、滑杆和加减按钮共用相机边界。缩略图与标题使用同一份捕获的plot config拖入面板，实际拖动后抑制单击导航，控件保留自身交互。相机只改变卡片比例和内部位置，不改变事件坐标、门几何、显示变换或数据轴ranges。
- **拓展画布（1.20.0）**：仅`top-down`显示`#tree-canvas`按钮，`aria-controls="tree-viewport"`、`aria-pressed`反映展开态。当`layout.height × 当前scale + 2`大于视口当前高度时按钮可用，提示目标像素；点击把`tree-viewport`的CSS高度设为该值（布局自带24px上下留白），整树纵向范围一次显示，内部不再需要纵向滚动；再点“收起画布”移除内联高度，恢复`clamp(...)`原高度。展开/收起时保留当前缩放、左侧滚动与顶部位置，`changed()`只在缩放变化时重算高度；`left-right`隐藏按钮且不设内联高度。展开期间`body.tree-canvas-expanded`使`.plot-toolbar`改为`position:static`，圈门工具不再冻结覆盖树卡片；画布已覆盖整树、视口没有纵向滚动余量时，空白拖动/方向键改为滚动页面（横向仍有溢出时同时滚动画布），收起后恢复原行为。状态为可选全局`state.ui.treeCanvasExpanded`，旧HTML缺失按false，随草稿/完整HTML保存；不改`layout`、`scale`范围、fit/focus、门、计数、统计或门树PNG。
- batch 检查跟随活动视图：普通FCS用当前组方案，UMAP用同一run各source投影，subset用同一branch.plan及各source验证root mask。UMAP的范围/marker色标/cluster标签共用全组拟合，既有run未声明的新增/移入entry标“本次未计算”，不重复运行。只涵盖本次内嵌或UMAP子集，不把错误或未参与样本补0。
- table 汇总当前组逻辑entry，可选群体、指标、通道并导出CSV/复制TSV。只有 `percent_reference`（%指定分母）显示、启用并读取分母选择，需分母包含分子；`percent_parent/percent_total`沿用固定父门/root分母。Median/Mean/SD/CV/Robust CV/分位数/geometric_mean及count均忽略旧列残留的自选denominator；非比例强度请求用root作协议分母，不因不相干兄弟门使有效强度变null。此规则是表格列的请求规范化，不取消显式比例的包含校验。每次计算/导出冻结plan、entry、列、数据空间与subset mask；失败null保留error，不填0。
- 精确门编辑在提交时校验当前组/plan 与弹窗状态；关闭或取消弹窗、切换方案后，过期异步校验不再提交，避免旧门修改写入新组。撤销/重做先取消尚未提交的手绘/拖动并回退预览，再应用历史；取消的操作不额外生成门。这些是编辑状态保护，不改变数值或数据空间规则。

## 当前组共同 UMAP 与高维 k-means++

“UMAP分析”由 `FacsAdvanced`（`advanced.js`）打开参数；父门/root及右侧附件用 `openRun(runId)`主动查看保存结果。新运行覆盖**当前组全部逻辑entries**，搜索/多选不缩小范围；先按物理source去重，逻辑副本复用同一批高维行。单entry组同样保存v2组级run。UMAP仍是分析附件，UMAP1/UMAP2不是FCS通道，不进入普通plan.transforms、MFI或普通门几何；cluster选择本身不建门。

专用Blob Worker由内嵌 `vendor/umap-js.min.js`（上游 **1.4.0**）、`group-umap.js`与 `umap-worker.js`组成；工作台软件版本为1.19.0，组run协议仍为v2，局部embeddingGates的cluster模型为v2并兼容旧v1几何读取。无CDN/上传，不依赖Python optional包；缺Worker/模块时明确失败，不回退在线服务。

### 共同输入、兼容性与总抽样上限

输入父门默认当前群体，可选当前组有效门/root；每个物理source都按**同一个启动组plan**的补偿/变换及门计算。默认非FSC/SSC/Time实际PnN只是候选，不按波段/机器名自动认定marker。按精确PnN逐来源校验选中通道、PnS/已知采集设置与补偿/data_state；已知冲突或缺必需通道阻止整次运行，不静默丢source。元数据未知给warning并须复核记录，不作生物学可比证明；来源SHA与内嵌事件表示须保存。

| 参数 | 默认与边界 |
| --- | --- |
| `maxEvents` | **全组物理去重后总cap=3000**；UI 200–20000，不是每source cap，不要求每门至少200事件。 |
| `nNeighbors` | 15；2–100且小于联合有效行数，不静默改参数。 |
| `minDist` | 0.1；有限0–1。 |
| `nEpochs` | 200；50–1000。 |
| `seed` | 42；安全整数，随机序列使用uint32形式并留档。 |
| `standardize` | 默认true，联合抽样rows共同逐marker z-score，ddof=0，记录mean/std与常量列处理。 |
| K | 默认10，1–100且不超过联合有效/不同高维行数；不足拒绝，不缩小K。 |
| 聚类 | k-means++＋Lloyd；一次初始化、最多100次、tolerance=1e-6，独立带种子序列；保存收敛标记/中心/标签/计数/inertia。 |

UI请求启动方案的 **transformed空间**（raw采集预处理 → 明确补偿comp → 各marker变换），然后可选z-score；不按图的显示min/max筛行。每source先判输入门、排除任一输入通道非有限的行，固定seed取得候选rows，再由 `FacsGroupUmap.sampleRows`按物理source平衡配额：小source不足配额时用尽，余额分给其余来源；结果顺序确定并保留内嵌索引。联合至少3个有限事件、有效neighbors，全部常量通道拒绝。零行source仍留来源/成员与原因，不在事件数组伪造点；总cap较小时个别source可能配额为0，应看allocations，不承诺每个来源都有点。

provenance保存逐source `selected_count/finite_count/excluded_nonfinite_count/report_embedded_count/total_count`及allocation和共同 `embedding_count/max_events`。组总数按去重source累加，副本不放大输入或n；抽样改变输入组成，不校准批次。UMAP与高维聚类共用同一处理后联合marker rows，**聚类不在二维UMAP坐标上计算**。空簇修复不减K，迭代未收敛照实记录，不宣称全局最优。

### v2 run身份与纯模块API

```text
state.embeddings[] = {
  version:2, scope:'group', id, groupId, planSignature,
  sourceId,entryId, // 仅启动代表，用于兼容显示
  sources:[{id,event_count,total_count,channels,source,representation,...}],
  entries:[{entryId,sourceId,name}],
  coordinates, eventSources, eventIndices, markerValues, clustering, provenance
}
provenance.sources/entries = 对应启动快照
provenance.channelLabels = [{pnn,pns},...]
provenance.gate/plan/planSignature = 共同输入门与启动组方案
```

`coordinates/eventSources/eventIndices/markerValues/clustering.assignments`逐行严格对齐，唯一事件身份为 **`[eventSources[i],eventIndices[i]]`**。跨source相同index合法，同一source重复index拒绝；index是该source**零基内嵌**事件顺序，不能当原FCS行号。顶层代表sourceId/entryId不能用于重建全组身份。SHA、representation、事件数和通道用于匹配确切的已内嵌表示；不按文件名猜测。

`FacsGroupUmap`（`group-umap.js`）可在页面和UMAP Worker使用：

| API | 语义 |
| --- | --- |
| `isGroupRun(run)` / `validateRun(run)` | 识别/严格验证v2组级格式、行对齐、成员和身份对；旧v1保持固定source读取。 |
| `sourcesOf/entriesOf/identitiesOf(run)` | 返回来源/成员快照及逐行 `{sourceId,embeddedEventIndex}`。 |
| `sourceMask(run,sourceId)` | **联合run行顺序**的来源投影mask，长度为run rows；不能直接索引完整source列。 |
| `project(run,sourceId)` | 投影所有逐行数组，记录 `projection:{sourceId,runRowIndices,runRowCount}`；`plotOptions`保留全组范围/markerRanges/source色序。 |
| `channelLabel(run,pnn)` | 用保存的PnS/PnN、`run.provenance.plan/space`调用FacsDisplayLabels；有效启动补偿时加comp-，不读active组。PnS空/同名则PnN，实际匹配始终用PnN。 |
| `sampleRows(inputs,maxEvents,seed)` | inputs为 `{sourceId,values,eventIndices,provenance}`；物理去重、确定性平衡配额，返回aligned values/eventIndices/eventSources/allocations。UI总cap限制见上。 |
| `validateSources(run,sources)` | 返回available/missing/mismatch/unverified及逐source状态；已知矛盾不能降格为“未知”。 |

legacy v1缺version或version=1仍按其固定source/entry读取，**不伪造eventSources或新增组成员以冒充联合运行**；相应兼容adapter不改变其来源边界。旧run缺marker/cluster则提示缺值；缺representation不能重新生成source mask。

### UMAP运行窗口、真实进度与结果查看（1.11）

参数校验并接受任务后，设置dialog**保持打开**，显示实际任务的准备/标准化/聚类/邻接图/优化阶段及可用进度；header中的`#analysis-job-host`反映同一任务。不用伪造百分数或固定耗时表示完成。关闭/Escape/背景只隐藏窗口，切样本或组也不取消运行；重开显示同一任务的当前状态，不能重复启动另一份计算。

显式“取消”与关闭独立，终止Worker、淘汰旧代次，不保存未完成run。本controller同时一个任务，参数/来源成员/父门/plan固定在启动快照，结果归属不随界面变化。完成更新已开窗口、任务条和附件，不另弹新窗口；失败保留实际错误供查看。附件/查看入口可打开结果。关整页不保存可恢复的运行中Worker，持久化仍仅指已完成run另存HTML。既往生命周期结果见[1.11历史验证](workbench111-validation.md)；1.15相关UMAP专项结果已填1.15历史验证，终版任务条合成DOM布局检查已完成，未运行UMAP计算，不替代真实运行生命周期，不承诺响应时限。

结果窗口支持cluster、保存marker、sample/group上色，sample按物理来源着色并显示对应逻辑名称，单组group仅一种颜色；cluster值为探索编号，不认cell type。单击点/图例选整个cluster，Ctrl/Meta切换多选、空白清除；统计是保存的transformed marker中位数（z-score前），不是新plan的强度。整组选择比例以本次联合run输入为分母，CSV每行输出实际source/index及UMAP/cluster/marker，JSON保存完整provenance，PNG保存当前图。

主动查看的结果dialog保留平移/滚轮缩放/复位及所选导出；常规面板隐藏这套复杂controls，使用外层工具栏/右侧统计。1.13由plot共享保存散点绘制helper供`advanced.js`与`umap-view.js`使用，消费已有坐标及保存的marker/cluster颜色，不重拟合、不改run身份、数值协议或任务生命周期。颜色、缩放、选择不重算UMAP或聚类。`advanced.js`结果窗口CSV的marker标题使用保存的通道标签，索引列仍为source_id/event_index。

### 样本投影、typed UMAP面板与批量检查

```text
{kind:'umap', runId, gateId:null|localGateId, sourceId,entryId,groupId,
 viewport:{xRange,yRange}, colorBy, marker,
 origin:{runId?,groupId,planSignature,sourceSignature,...}}
```

`FacsUmapView.createConfig/resolveRun/render`按不可变runId及启动origin解析；v2所选entry/source必须为run声明成员，并且当前仍在原组。原v1固定source，不能选择另一个source。面板、右侧/树附件、batch只取该source进入**同一次联合运行**的行，共用全组x/y范围、marker色标及cluster标签，不对每个样本重新标准化或重跑降维。同源副本显示同一投影，不复制计算。batch当前组新成员若不在启动成员快照，显示“本次未计算”；原成员中配额0是已参与但无抽样行，应与新成员区分。

每次编辑验证run/来源SHA/表示、group启动plan签名和索引边界；stale/缺来源/旧run缺representation保留坐标与marker仅查看，不重建source mask；已知来源冲突或错误成员明确invalid，不回退active source。完成/非stale且valid/editable的附件才提供可编辑拖拽标记，提交时再次检查上下文。来源/普通组plan改变不自动重跑。门树/PNG都按当前source投影呈现共享run。

`FacsUmapView.create(...).mount(container,config,{mode:'panel'|'single'|'dialog',onEnterSubset,onEnterClusterSubset,onOpenNumeric,...})`返回`setTool/selectGate/deleteSelected/openNumeric/getConfig/getSnapshot/render/exportFigure`及下列选择/求值接口。panel/single为轻量普通散点，仅保留必要公共控制及选择计数，不生成完整marker统计、结果大工具栏、legend/summary/local-list；细节控制与全部marker中位数仅在dialog或明确details请求中取得。多图不拦wheel，固定run的rows/eventSources/eventIndices/坐标范围和保存颜色不变，不重新拟合。

| 轻量接口/回调 | 约定 |
| --- | --- |
| `getEvaluation({full=false}={})` | 默认返回run行mask/计数；明确full:true才走旧完整求值契约，不让普通panel被动请求所有source完整mask。 |
| `getSelection({details=false})` | panel/single默认轻量，含clusterIds、rowIndices、身份与count/total/percent，不带全部marker medians；dialog可用details:true取详细统计。 |
| `onEnterClusterSubset({runId,parentGateId,clusterIds,entryId,sourceId,groupId})` | 传保存cluster成员选择与来源上下文给主控，不直接写模型/branch；主控准备候选并原子提交。普通几何门仍用onEnterSubset。 |

cluster单击只选中，Ctrl/Meta可调整多选；双击通过onEnterClusterSubset进入普通FSC/SSC/荧光通道subset，成员精确为保存assignments中的所选cluster与当前local parent mask相交。不用凸包、二维包络或重新聚类近似成员；点击选择本身不创建门。相关旧版自动化与浏览器范围见[1.11历史验证](workbench111-validation.md)，不沿用为1.15结论。延迟提交对run身份及run/model完整内容作启动/提交边界比对，阻止等待期间assignment被改写后提交，不把完整比较放在绘图热路径。passive render继续支持compact/title/subtitle/preview与source投影。

### UMAP局部门与进入普通通道分支

```text
state.embeddingGates[runId] = {version:2,revision,nextId,gates:[geometryOrCluster,...]}
// 旧version:1几何模型仍读取；新cluster门按保存assignments判成员
state.embeddingAttachments = {version:1,items:[{id,runId,entryId,groupId,sourceId,
 parentGate,parentDisplayId,label,detached,detachReason?}]}
state.subsetAnalyses = {version:1,items:[{id,runId,gateId,groupId,label,plan,view,revision}]}
```

- 局部门支持矩形、多边形/手绘、椭圆、排除、四象限、几何/改名/删除与嵌套parent；坐标为UMAP1/UMAP2、space=umap，保存几何及run内parent，排除只在local parent内取补集。不跨run引用，不把普通plan Boolean refs或追踪带进来。旧嵌套模型和显式 `enterGate`本地导航继续保留。
- **普通面板“进入群体”默认进入正常通道subset分析**，通过 `onEnterSubset({runId,gateId,entryId,sourceId,groupId})`回调；双击局部门同样进入。不是把主图改成只有更少UMAP点。可换FSC/SSC/荧光通道并按普通规则继续圈门、统计、batch及同分支合并；可返回原UMAP检查边界。dialog没有回调时仍可做本地UMAP导航。
- 1.11增加精确`type:'cluster'`局部群体，保存父gate和clusterIds，按保存的clustering.assignments与当前parent交集判成员，不写近似polygon，不修改run坐标/颜色/marker。`FacsEmbeddingGates.ensureCluster`返回候选模型，选择本身不写全局state；候选cluster模型、subset branch与目标面板须在同一校验成功的事务提交。容量不足、来源/成员过期或错误不留闲置cluster门/branch，已有模型/branch不受失败污染。旧v1几何模型继续读取，几何编辑不把cluster门转成近似轮廓。
- 主app为首次进入的run/gate/group建立独立分支：复制启动补偿/变换，清空普通gates/statistics/plots，保留有效普通通道view。`FacsSubsetAnalysis.ensure`按run/gate/group复用已有branch，不覆盖已编辑plan/view；branch共享于这些逻辑成员，不是per-entry普通门override。分支修改不写普通组plan或其他branch，分支plan不含UMAP轴/几何。
- `FacsEmbeddingGates.evaluate(run,model,{source?,sources?,sourceId?})`先在联合run行顺序判几何，返回masks/counts及每gate identities；v2另给 `sourceMasksBySource:{sourceId:{gateId:fullSourceMask}}`及 `countsBySource`，v1的sourceMasks接口保留。只有来源验证通过才生成完整source顺序mask。`FacsGroupUmap.sourceMask`只是联合行mask，不能替代这个展开步骤。
- `FacsSubsetAnalysis.normalize/ensure/find/evaluateContext`只处理独立模型；`evaluateContext(branch,run,gateModel,{sources,sourceId,groups?,planSignature?})`要求完整run而非投影，返回 `{rootMask,identity,runCount,subsetCount,sourceId}`。rootMask长为source.event_count、0/1内嵌顺序，identity含run/gate/model与branch revision/来源表示及签名；UMAP边界或分支变更重新校验/隔离缓存，不把原FCS行号解释成内嵌索引。
- 数值引擎 `evaluate/view(...,options)`及 `summary(sample,rawColumns,plan,stats,options)`接受 `subset:{id,rootMask,revision?}`；view/summary/validate的Worker协议透传同字段。引擎保持完整raw/comp/transformed列与内嵌eventIds，只将root限制为验证mask；缓存按subset id/revision及精确mask位隔离，等计数不同mask不能混用。主app负责来源/plan时效，数值层不凭二进制mask猜来源。未传subset保持普通全内嵌root。
- 整组局部门顶层比例为 `% run`，嵌套为 `% local UMAP parent`；样本投影/countsBySource使用**本source**的run/局部父门。通道分支root只是该source进入run且在局部门中的事件，普通%total以subset root为分母，%parent沿branch门层级；空分母null。这些都不能冒充原FCS全量阳性比例。UMAP marker取保存值，分支普通强度在branch.plan声明的raw/comp空间计算。
- 树为“普通父群体/父显示 → UMAP run → run-local门”，v2挂载可留启动代表source但过滤按run成员；每source显示是投影，不复制run。父门改名更新挂载而不改启动provenance；删除后detached/tombstone保留，不因同名新门自动接回。历史run可从结果列表查看，旧本地几何仍随完整HTML保存。
- UMAP活动面板 `exportFigure`固定run/config/局部门/选择/尺寸快照后输出PNG；SVG通过 `<image href="data:image/png;...">`内嵌该PNG，**不是矢量散点/门**。结果dialog仍是CSV/JSON/PNG接口。完整HTML另保存group run/marker/聚类、局部门/挂载、独立subsetAnalyses与typed面板；普通core plan/workspace不能复算这些子集。

### Prepared context与run行mask（1.11最小接口）

`FacsEmbeddingGates`先验证并快照run/model/来源，准备深冻结context，在联合run行顺序求局部门mask及计数；视图/选择消费行结果，不为每次重绘生成全部source长度数组。只有进入普通通道或明确完整请求时，才将一个source/gate的run成员按该source内嵌索引展开为完整mask；run行号不能当原FCS行号。

| API | 合同边界 |
| --- | --- |
| `prepare(run,model,options={})` | 准备验证快照与深冻结run/model上下文；revision、来源身份/SHA/representation变化时必须重建，不绕过来源校验。 |
| `evaluateRows(prepared,options={})` | 返回run行masks/counts及来源状态，不默认构造完整source mask。 |
| `projectRows(prepared,sourceId)` | 在准备context上取得指定source的run行投影，保留全组范围/保存颜色及行身份。 |
| `expandSourceMask(prepared,sourceId,gateId='root')` | 按需展开单一source/gate的完整内嵌顺序mask；不可验证时不能伪造mask，完整展开缓存限一项。 |
| `ensureCluster(model,{parent?,clusterIds,label?},run)` | 从保存assignments和parent准备可复用cluster候选模型v2，返回`{model,id,gate}`供主控事务使用，不写全局state。 |

`FacsGroupUmap.prepareRun`承担run身份/投影准备；公共context/result深冻结，缓存仅在确定不可变身份下复用，不能对可变对象作不安全全局“已验证”标记。普通`evaluate(run,model,...)`的默认完整返回契约保留，旧调用不因新轻量API丢失sourceMasks/identities等字段。轻量row结果不含sourceMasks字段；旧版自动化/Node测量见[1.11历史验证](workbench111-validation.md)，不作为1.15性能结论，不承诺固定帧率、延迟或标签页峰值内存。

UMAP/cluster/subset是探索性结果，事件和逻辑副本都不构成独立n。JS与Python UMAP实现/初始化不同（此处记录umap-js-random），不承诺同seed同坐标；应保留实际输入/实现/参数。第三方声明见 `assets/report/vendor/THIRD_PARTY.txt`及原文件：umap-js 1.4.0 package.json标MIT、LICENSE正文为Apache-2.0，两份原样保留，如实记录矛盾，不替原作者判定覆盖关系。

## 合并绘图 v2（原合并分析）：共享组/群体输入、手动显示轴与平级局部门

“统计表”后的“合并绘图”由 `FacsMergeAnalysis`（`merge-analysis.js`）挂载；“高级与详细结果”和“数据范围与兼容性说明”现在是常展开的静态区域（不再折叠），与“比例 · 输入群体”之间有分隔线和额外间距，输入列与结果列也加大了列间距。app提供workspace、初始化上下文、同群体视图、验证subset输入、Worker、undo与保存；模块不切active组/样本，不修改普通plan、branch.plan或追踪。全局 `state.ui.mergeAnalysis`使用v2：

```text
{version:2,revision,groupId,populationId,viewId,viewSignature,view,
 branchId:null|id,runId:null|id,
 rows:[{rowId,entryId,sourceId,color,visible}],
 x,y,transforms,ranges,bins,histMode,maxPoints,seed,gates,selectedGateId,
 needsReview,legacy?}
```

### 共享输入、手动显示轴与至少两个不同entry

所有行共享**同一group、population与有效plan**；subset输入另共享同一branchId/runId，各source使用自身验证root mask。行内不能独立选组或群体，颜色/visible只改显示；不要求行匹配已保存的viewId。初始化用 `getInitialContext() => {groupId,populationId,view,viewId?,branchId?,runId?}`继承入口显示，旧viewId/viewSignature仍兼容保存。1.14界面左侧方形绘图区、右侧共享输入/行/工具栏；“模式”直接选二维叠加或直方图，X/Y手动选择，直方图Y=null，无view selector。`setDisplay(patch)`更新合并显示view/viewSignature并清空viewId，不写普通组/分支plan。变换参数、精确JSON和详细结果可展开，默认中性配色。UMAP1/2不能作物理合并通道，应先进入普通通道分支；merge v2及共享输入校验保持。

1.20.0布局：`.merge-workspace`为CSS grid区域`figure/sidebar/results`。图表`.merge-analysis-chart`宽高封顶为`--merge-plot-size: clamp(360px,46vh,520px)`并水平居中，保持1:1，画布/overlay仍绝对铺满；不再随绘图列拉满整行。`figure-pane`放工具、图和图例；`sidebar`放共享输入/行、显示、所选局部门与导出；新增`.merge-results`放逐样本比例、高级与详细结果及兼容性说明。容器≥760px时两栏（`figure`＋`sidebar`，`results`整行），≥1180px时三栏（520px图表＋300–360px控制＋1fr结果），更窄时依次堆叠。布局只改DOM容器与CSS，不改变快照、门、比例、CSV/PNG/SVG导出尺寸与交互命中计算。

默认建立两行并尽量选择该组两个不同entries，`+ 添加行`扩展，上限64；草稿可暂留一行或未选行，**有效运行至少2个不同entries且全部行均有效**。同一个entry不能重复选择，不能将坏行/隐藏行静默过滤后继续；隐藏行也参与共享轴和兼容检查。同source的不同逻辑entry可显示，但不是新生物学重复。

每行entry须仍属共享group且source一致，population存在；普通输入使用同一group.plan。子集必须有 `getInputContext(model,entry) => {plan,parent,subset:{id,rootMask}}`回调，为各source验证同一run/局部门/branch；parent须等于共享population，不得回退普通全source输入。两类plan均以私有快照判输入，再在comp值上应用统一显示变换，不为合并改写原plan.transforms/补偿/门。

X/Y候选为**全部所选行**精确实际PnN交集，不用PnS/别名或相似字符串猜通道；轴无交集、身份/plan/source失效或某行失败阻止运行。直方图模式保存Y=null、使用共享bins，二维模式选择实际PnN作Y。入口view提供初值，之后各行统一使用本次手动显示轴/变换，不需要原保存视图一致；改X/Y/变换更新显示签名和局部门scope，显示裁窗不改变判门范围。

已知panel/PnS、补偿/data_state、仪器/PnV/PnG/PnE/PnR等冲突阻止运行；未知采集字段标 `unknown`并列缺项，**不因缺字段一律拒绝，也不把unknown称为兼容验证通过**。不能跨组/不同population/不同branch运行；缺元数据不是绕过这些明确身份限制的理由。共同显示不做校准、批次矫正或组间检验。

### 局部门与分母

二维局部工具含选择、矩形、多边形/手绘、椭圆、排除/象限，一维含选择、范围、排除范围/二分，另有名称/删除/精确几何。所有门为平级局部显示门，不进入子门、不追踪，不写普通或分支plan。scope绑定共享group/population/branch/run、plan/subset签名及X/Y/显示变换；换上下文保留但标不适用，不误套旧几何。parent/Boolean refs/tracking拒绝。

合并画布选择只接受当前完成快照中scope有效、可见且命中的局部门，保存到既有selectedGateId。空白点击清除该目标；Delete仅删除此显式目标，无目标、过期/不适用scope或文本编辑焦点均不借用旧门。事件由本地owner消费，不冒泡删除普通群体、分支或面板；切输入/轴/方案及迟到响应不得恢复旧目标。

对行r：`inputCount=sum(inputMask_r)`，`finiteCount`为共同显示变换后有限行数，`nonfiniteCount=inputCount-finiteCount`。局部门count=`inputMask ∩ finite(X[,Y]) ∩ geometry`（排除为几何补集），比例=`100*gateCount/inputCount`；**分母包含输入非有限事件**，空输入null，不改成有限行数/全表总数。subset时input已限制在该source branch root/群体，不能扩展到全部原FCS；区间下界含、上界不含，非有限不进入普通或排除局部门。

计数与分箱遍历全部内嵌输入，仅二维绘点固定seed reservoir（默认每行maxPoints=6000，最高20000），不是统计cap。显示范围只裁图/分箱，范围外事件仍判局部门且单列；HTML本身若抽样则仍描述该内嵌子集。直方图共享bins/边界，density=`binCount / 全部有限输入数 / binWidth`，裁窗后面积可小于1；不校准强度/补偿，也不以峰高归一。

### v1迁移、快照与保存

旧v1保存到 `legacy`快照。旧行同组同population可提取共享上下文，仍须满足v2全部行/至少2个不同entry等检查；跨组或不同群体标 `needsReview`，明确选择共享group/population后才可运行，不静默丢行或继续旧跨组默认。旧scope局部门保留作历史，不假装已经属于当前v2共享输入。

`refresh()`冻结共享上下文、行、plan、来源表示和subset，generation/context变化淘汰旧响应与手势；缓存区分source/branch/subset。1.14合并出版SVG/PNG保留**方形绘图核心**，图例/文字在核心外排布。可选所选有效局部门的逐行比例图例及同快照CSV；比例沿用gateCount/inputCount，包含输入非有限事件，不改成有限/绘点/裁窗N，空分母null。

导出开始同时冻结**已完成且当前有效的数据、所选门、图形选项、尺寸、标签与样式**；异步PNG编码或CSV生成不得重读活动组、当前选择或变化后的选项。快照保留共享输入、plan/subset、来源表示、逐行inputCount/finiteCount/nonfiniteCount/gateCount/比例及compatibility，CSV沿用同一身份与范围，未执行项不伪造0。更新中/过期拒绝导出。SVG由直方图折线、二维显示点及几何组成，PNG由同一快照编码；不能把这个SVG语义套到UMAP内嵌栅格SVG。`FacsMergeFigure`提供纯`geometry/render/svg/exportSize/csv`接口；控制器`setExportOptions({includeProportionPanel:boolean})`保存可选figureOptions，`exportFigure('svg'|'png',options?)`冻结该选项、selectedGateId、width及selectedGateEmphasis，`exportCSV()`读取同一已完成数据快照。未指定includeProportionPanel时为true；这些显示字段不升级merge v2。

完整HTML保存merge-v2及依赖的sources/普通组/subset分支；重开仍按共享身份验证。普通plan/workspace与Python `workspace-analyze`不复算合并局部门或UMAP子集；图像是显示快照，继续编辑需另存HTML。

## 数值与统计约定

| 项目 | 约定 |
| --- | --- |
| raw | FlowKit 采集预处理后的值；无补偿，无显示变换。 |
| comp | 在 raw 上按 plan 补偿；不补偿时与 raw 相同。 |
| transformed | 在 comp 上按通道显示变换；门保留其声明的数据空间。 |
| 默认强度 | 补偿启用时用 comp，否则用 raw；不默认在显示 Logicle 坐标上算 MFI。应写明 median 或 mean。 |
| count / %parent / %total | 对内嵌事件计数；范围门下界包含、上界不包含；父门、总事件及指定分母不能混用。 |
| 指定分母 | `%指定分母/percent_reference`必须包含分子门事件；空/无效分母比例为null。表格非比例指标忽略自选/残留denominator，使用root作请求分母；CV/Robust CV的百分号不表示群体比例。 |
| 非有限值 | raw 中保留；强度统计只使用门内有限值并记录 n_finite/n_nonfinite，不把 NaN/Inf 变成0。 |
| 空群体 | count 可为0；没有有效强度值时 mean/median/分位数等为 `null`。失败门的 mask/count 为 `null`，与成功的空门不同。 |
| geometric_mean | 有任一有限值≤0则为 `null`；不加伪计数，不取绝对值。 |
| SD、CV、Robust CV | SD 用样本标准差（ddof=1，少于2个有限值时为NULL）；CV=`100*SD/mean`，要求 mean>0；Robust CV=`100*IQR/1.349/abs(median)`，median=0时为NULL。 |

矩形、多边形、椭圆和 Boolean 按所属组 plan 及父门逻辑计算；Boolean NOT 的定义是父门内排除引用门，结果始终受父门约束。每个门的统计需核对分母。临界边界点与浮点误差可能影响计数，不承诺所有厂商软件完全一致。

### 工作台统计绘图与组间比较（1.32.0）

`统计绘图`标签跨工作区全部分组取数（使用各分组的普通组/逐样本方案，不使用 UMAP/subset 分支），一次比较一个群体和一个指标。指标包括 `%父门`、`%总事件`、`事件数`、`Median`、`Mean`、`Geo. mean`、`P25`、`P75`、`SD`、`CV`、`Robust CV`；比例与事件数直接取自 `counts`，强度取自 `statistics`，不在 Logicle 显示值上计算。

- **范围**：默认“当前组样本”，只取活动分组；逐样本表的“分组”列可填任意名称，相同名称把重复样本合并到同一个 x 类，未填的样本各自成柱。此范围不做组间检验。切到“跨分组条件”后才跨全部分组按条件聚合并检验。
- **多指标**：指标可多选。`分图`为每个指标一张独立图（各自坐标轴、图型与检验）；`同图`把多个指标放进同一坐标系，柱/点按指标分组，混合百分比/强度/事件数等不同量纲时按各指标自身范围归一化到 0–100，并在副标题和图注写明；箱线图/小提琴图不支持同图，自动改为分图。汇总表按“条件 × 指标”列出，检验表带指标列，逐样本表每个指标一列。
- **图型**：柱+个体点、点图、箱线图（Q1–Q3 箱体、1.5×IQR 须、中位线、个体点）或小提琴图（高斯核密度、中位线、个体点）。柱/点可选中位数/均值与 IQR/SD/SEM；箱线图和小提琴图隐藏中心/误差控件。数据全为正时纵轴从 0 开始，不再出现负刻度；数据含负值时才保留跨 0 的范围。
- **条件**：默认取分组名；逐行可改，空值回退分组名。条件相同的条目进入同一组，因此分组本身不必等于实验条件。
- **副本与冲突**：以 `sha256`（缺失时 `sourceId`）识别物理来源。同来源同条件只计一次并标“同源副本已去重”；同来源出现在多个条件时全部标冲突并排除，不能当作独立重复。
- **配对**：只有两个条件时可用。逐行填配对键，同一键必须在两个条件各出现一次；缺一侧的 pair 整体剔除。配对完整数 `<3` 时不检验。
- **最小样本数**：每个条件至少 3 个独立条目才做检验；不足时只显示描述统计并写明原因。`n` 是独立条目数，不是事件数或副本数。
- **检验**：两组非配对默认 Mann-Whitney U，可选 Welch t；两组配对默认 Wilcoxon 符号秩，可选配对 t；三组及以上非配对用 Kruskal-Wallis，两两 Mann-Whitney 并做 BH 校正。配对的三组及以上本版不支持。
- **精确与近似**：Mann-Whitney 在无并列且每组 ≤20 时用精确 DP；Wilcoxon 在无并列且非零差值 ≤25 时用精确 DP；其余用带并列校正的正态近似；Kruskal-Wallis 用卡方近似；t 检验用 t 分布。结果表显示 `method`，不把近似写成精确。常量组/零方差返回 `p=null` 并提示。
- **多重比较**：BH 只校正当前一次两两检验集合。反复换指标/群体属于探索性分析，不累积校正。
- **一致性提示**：所选群体的门定义在不同样本/分组间不一致时标“不可直接比较”；强度空间混用 `raw`/`comp` 时标“空间不一致”；内嵌事件被抽样（`event_count < total_count`）时标 `*` 并提示为抽样估计。
- **导出**：`数据 CSV` 含条件、配对、排除、值、事件数、范围、空间与错误；`检验 CSV` 含检验、统计量、df、p、p 校正、效应量、n、方法与说明；图可导出 SVG（矢量）或 PNG（2×）。
- **保存**：条件/配对/排除写入 `state.ui.statsDesign`，显示选项写入 `state.ui.statsOptions`，随草稿和另存 HTML 保存；它们不写入 plan，也不改变门或现有统计。
- **边界**：本版的所有检验在浏览器端完成，不依赖 Python；因此只代表报告内嵌事件范围。需要原始全事件确认时仍用 `workspace-analyze` 导出 `statistics.csv` 后按实验设计另行分析。本版不做多群体小多图/热图、饼图、UMAP 分支比较或 Friedman。

### Logicle `W=0` 的近零差异

HTML 引擎在 `W=0` 时用解析极限计算。当前本地 FlowUtils 对部分极接近0的输入可能返回迭代失败哨兵 `-1`，例如测试中的 `x=1e-12`；HTML 保留相应的有限解析值，不复制该失败哨兵。常规参数与输入的数值对拍按明示容差验收，不能因此概括为 bit-identical。门位于这类极端值附近时，应单独检查 Python 与 HTML 结果，而不能声称两者无条件相同。

## 保存、导出与全量复算

### 选择保存或导出的格式

- **另存为 HTML**保留可继续编辑的分析状态，以及工作区条目和保留的 UMAP 运行引用的事件。未被引用的来源、其事件块和构建失败清单会被省略，已保留来源的本机路径清空。**完整归档 HTML**保留所有已登记来源与原追溯信息，供本机归档和恢复内嵌样本。两种 HTML 都含对应事件，分享时会一并分享数据。暂停或失败的导入队列留在当前会话，HTML 保存已提交结果。
- **当前分析方案 JSON**使用 core schema-1，附 `html_scope` 标明分组或逐样本范围、来源标识和必要的显示设置。普通 FCS 的门、变换、补偿及已有出图与统计定义可随方案保存。UMAP、子集和合并状态存于 HTML。导入前校验所有适用来源。Python `analyze` 由调用者指定输入文件，需按方案里的来源 SHA256 核对。
- **全部分组方案 JSON**使用 `facs-workspace-1` v2，保留分组、逐样本门、逻辑条目和来源引用。浏览器回导需要已加载对应来源。`workspace-analyze` 读取 v1 和 v2，按条目实际方案使用原 FCS 全量复算。抽样和 UMAP 子集的浏览器结果需从原报告读取。曾裁掉检测器的来源按留存检测器应用内嵌 SPILL 子矩阵，并记录复算说明。
- **PNG/SVG**提供当前图或当前组图视图。组图 SVG 与 PNG 使用相同输出范围，图内部分数据层和门叠加层可能为位图。圈门树 SVG 含缩略图。合并 SVG 的元数据只含来源和统计摘要，合并 CSV 提供表格结果。
- **统计 CSV**中的 `source_scope` 描述内嵌来源是否抽样，`analysis_input_scope` 描述实际计算范围，`analyzed_events` 是此次分析根群体事件数。UMAP 通道子集还附分支、运行及选区标识。空白表示缺失或未定义。
- **浏览器草稿**只记录状态和来源指纹。缺数据时，先导入相同字节和通道表示的 FCS，再恢复原条目和视图。另一标签页的草稿不会被本页直接覆盖。需要保留事件时使用另存 HTML。

```powershell
# 只列当前组 manifest 中的精确源文件，先核对各文件 SHA256
& $py -I "$skill/scripts/facs.py" analyze '<当前组源文件1.fcs>' '<当前组源文件2.fcs>' --plan '<任务目录>/current_group_plan.json' --out '<任务目录>/current_group_full_run'

# 推荐：全部分组及副本按各自 plan 对原 FCS 全量复算
& $py -I "$skill/scripts/facs.py" workspace-analyze --workspace '<任务目录>/exported_workspace.json' --out '<任务目录>/full_workspace_run'

# 原路径缺失或浏览器来源无绝对路径时，在明确 root 内按 SHA256 定位
& $py -I "$skill/scripts/facs.py" workspace-analyze --workspace '<任务目录>/exported_workspace.json' --fcs-root '<相关FCS目录>' --out '<任务目录>/relocated_workspace_run'
```

### workspace bundle 格式

`format` 为 `facs-workspace-1`，读取 `version` 1 或 2。v2 的分组有 `gatesApplyToAll`，逐样本组的各条目保存有效 `plan`。Python 复算需要非空 entries。以下仅示范结构，名称/路径以及全0 SHA256 都不是可用于真实复算的来源记录，正式使用工作台导出的真实值：

```json
{
  "format": "facs-workspace-1",
  "version": 1,
  "groups": [
    {"id": "group_a", "name": "分组 A", "plan": {"schema_version": 1}}
  ],
  "entries": [
    {
      "id": "entry_a",
      "sourceId": "source_a",
      "name": "样本显示名",
      "groupId": "group_a",
      "source": {
        "path": "data/sample.fcs",
        "sha256": "0000000000000000000000000000000000000000000000000000000000000000"
      }
    }
  ]
}
```

- 每 group 需要非空 `id/name` 和内嵌 core schema-1 `plan` 对象。先用 `core.load_plan` 校验**全部组**（包括暂未有 entry 的组），补齐核心默认值；不从当前组借用或替换另一组的 plan。
- 每 entry 是一个逻辑样本，需要唯一非空 `id`，以及非空 `sourceId`、显示 `name`、有效 `groupId` 和64位十六进制 `source.sha256`。`source.path` 为本地路径字符串，也允许浏览器导入的空字符串；省略 path 时必须有文本 `source.name` 作为浏览器来源记录。可选 `size` 必须是非负整数。导出器保留 name/size/relativePath/representation；这些不替代 SHA256。`sourceId` 可重复，同一 source 的不同 entry 可使用不同组方案；`copyOf` 仅记录逻辑关系，不产生事件或独立重复。
- 重复 group id、重复 entry id、缺失 group、缺失/无效 SHA256、无效 plan、未知 format/version 都是命令错误。普通 schema-1 plan 不能作为 workspace；bundle 也不能伪装成普通 plan。`analyze --plan` 和 `html --plan` 收到 workspace/格式对象会明确要求 `workspace-analyze`，不会静默补出一个空门树再跑整批。

### 来源定位与只读约束

1. 优先读取 `source.path` 指向的本地 `.fcs`，先核对真实 SHA256。相对路径以 bundle 文件所在目录为基准；Python API 直接传 dict 时相对当前工作目录。路径存在但不是 FCS 或 SHA256 不符，记该 entry 失败，**不静默改用其他来源**。HTTP/其他 URI 不下载、不当作本地路径或 root 回退请求。
2. 原路径缺失**或浏览器来源 path 为空**且提供 `--fcs-root` 时，只在这个明确的目标目录内递归枚举 FCS 并比较原字节 SHA256；不读事件建全盘索引，不跟随通向 root 外的链接/目录。name/relativePath 相同不是匹配依据；单个匹配才使用。同 hash 出现在多个路径属于歧义，明确 entry failure 并列出候选，不随意挑第一个。缺 root 或无匹配也记失败；不能从 HTML raw 列反建原 FCS。
3. 每 entry 单独使用所属组 plan 调用 `core.analyze_sample(path, plan, sample_out_dir)`，不通过每组 `run_batch` 遍历整目录。门与统计使用原 FCS **全部事件**；显示散点仍可按 plan 固定 seed 抽样。同一 source 的多个 entry 各自复算且输出隔离，不因源路径相同而丢失某个方案。
4. 原 FCS 全程只读；分析前后校验来源 path/SHA256/size/mtime 指纹，即使分析抛错也尝试后验检查。来源变化或后验不可验证的 entry 不进入汇总；已写出但未通过指纹检查的 result.json 不留作有效结果。先查看 failures 和 manifest，再解释成功结果。

### 输出、manifest 与退出码

`--out` 必需，接受新目录或已存在的空目录，拒绝非空目录/覆盖已有运行；不要把它指到原始数据目录。`--fcs-root` 可选，提供时必须为存在的目录。参数及来源细节同样适用于程序 API：`workspace_batch.load_workspace(path_or_dict)` 和 `workspace_batch.analyze_workspace(workspace, out_dir, fcs_root=None)`。

| 输出 | 内容 |
| --- | --- |
| `workspace.json` | 已校验、补齐默认值的 bundle 副本，各组计划完整保存，不改原 bundle。 |
| `summary.csv` | `group_id/group/name/entry_id/source_id`、sample_id/file/replicate，以及 core gate/parent/count/parent_count/percent_parent/percent_total。`name` 是逻辑 entry 显示名。 |
| `statistics.csv` | 同样的身份列，加 core 的 gate/channel/pnn/space/denominator/percent_reference、n/有限值计数与 mean/median/std/分位数/min/max/geometric_mean。 |
| `failures.json` | 逐 entry 的组与来源身份、期望 SHA256、plan hash、错误和可得的前后指纹/歧义候选；失败 entry 不补0进入 CSV。 |
| `manifest.json` | 软件 versions、workspace format/version/hash、各组 seed 与 plan SHA256、逐 entry 期望来源 SHA256和实际前后指纹、requested_count/success_count/failure_count、成功样本和失败明细、`all_events_for_statistics=true`、绘图抽样说明和副本/组检验声明。plan hash 使用校验后的 plan JSON：键排序、紧凑分隔符、UTF-8、ensure_ascii=False。 |
| `samples/entry_<entry-id-sha256>/` | 按逻辑 entry ID 的 SHA256 独立目录；成功时有 result.json，按 plan.plots 生成 PNG。相同来源、同名样本、跨组副本互不覆盖。 |

退出码沿用 batch 计数模式：**0** = 全部 entry 成功；**2** = 一个或多个 entry 失败，**包括全部 entry 都失败**，仍写汇总表头、failures 和 manifest；**1** = bundle/plan 校验、参数/输出目录或其他命令级错误。这与 `html` 打包全部失败时退出1、不生成报告的规则不同。命令级错误不承诺产生完整运行文件；已有输出不会被自动覆盖。

manifest 明确记录：**逻辑副本来自同一生物学样本，不自动成为独立重复，事件也不是生物学重复；不做组间检验**。重复来源的 entry 可保留不同门策略，但其多个结果不能当作独立 n。`all_events_for_statistics=true` 指成功复算的每个 entry 使用原 FCS 全事件，不表示所有 requested entries 都成功，必须同时检查 success/failure 计数。

## 1.16验收边界与1.15历史冻结记录

1.16配色与设置行专项、终版构建及2400/1280/390浏览器布局检查已完成；既有整板预算控制器源码未改，由既有board自动化覆盖，full01完整回归exit 0：614 collected、613 passed、1 skipped、0 failed，539.98s，见[1.16验证记录](workbench116-validation.md)；本节以下冻结与回归数字仅属于1.15。

1.15增加显式quadrant类型、四阈值/sector、既存成员UI联动及显式首次拖动迁移；schema-1扩展不代表旧读取器可以执行新几何。紧凑header尺寸为批准目标，实测需记录具体构建、视口、DPR与浏览器。1.14的linePalette枚举/保存位置、稳定ID、merge v2共享输入、手动显示轴、直方图Y=null、局部门scope及同快照导出/分母约定继续保留；1.13共享几何、引用、焦点删除和UMAP绘制亦保留。

专项实际结果已填[1.15历史验证](workbench115-validation.md)：几何15项pytest及JS/Python 6561格点/972多边形用例核对，数值37项pytest（含7项Node），普通14项Node＋1项包装/旧UI22项，UMAP新增11项Node与既有36/23/8项及1项包装，合并12项Node＋1项包装，header33项专项，harness35项pytest。各范围按汇报原计数分别记录，含包装/内部检查，不合计成全量通过数；截至这些专项汇报无未解决产品失败。产品源码已冻结，release_final构建/资产与语法核对完成；full02为608 passed、1 skipped、0 failed（609 collected，517.47s，exit 0），win32/Python 3.13.2/pytest 9.2.0，唯一跳过为test_workspace_batch.py的Windows符号链接创建权限限制。失败、跳过和人工停止继续按实际记录，文档静态校验不替代运行证据。

完整HTML承载局部分析，普通plan/workspace只承载普通组全FCS复算；这两条保存协议不互换。历史run/缺来源只读、已知矛盾invalid、detached不因同名新门接回；每次提交还要验证来源/方案上下文。

HTML不直接编辑WSP，不承诺WSP往返，不提供AutoSpill、SSM、光谱解混或组间检验；逐样品门方案自 1.31.61 起由浏览器 state 承载，1.31.72 的 workspace v2 同样可保存和复算。不同普通门策略仍通过同源副本放入独立组表达；副本、附加视图、UMAP子集和合并多行均不增加独立重复。原 `view`、Python/WSP、PCA/k-means/可选UMAP、阈值/叠图/事件导出接口保留。

打开与导入分别依赖浏览器Worker、Blob、DecompressionStream、CompressionStream、Web Crypto、目录枚举、原生dialog、Canvas、下载与剪贴板等能力；local file权限与存储策略会不同。文件自包含描述资产/数据无需联网，不等于所有浏览器或 `file://`双击已验收。

1.14历史HTTP预览/终版窄屏检查、DOM/Worker保存恢复与异步冻结导出见[1.14验证](workbench114-validation.md)；当时file双击及浏览器下载HTML重开因浏览器接口不支持而未执行。历史出版PNG由实际SVG渲染后主代理逐图查看，视觉评审provider两次不可用，不声称独立视觉模型验收。1.15专项实际结果与限定标题栏预览已填[1.15历史验证](workbench115-validation.md)，full02结果为608 passed、1 skipped、0 failed（609 collected，517.47s），不从历史结果推定通过；尚未向Gitea/团队发布。[1.14](workbench114-validation.md)、[1.13](workbench113-validation.md)及更早记录保持原样。性能不承诺固定延迟；共享包不含真实FCS、报告或本机绝对路径。

## 逐样品门方案与显示开关（1.31.61）

- 数据模型：`state.workspace.entries[].plan` 是可选覆盖，`state.ui.gatesApplyToAll`（默认 true）决定分组方案是否统一生效。逐样品模式下 `WS.bind/activate` 解析条目方案并在首次使用时从分组方案克隆，`WS.saveActive` 把当前方案写回活动条目；`WS.isolate` 同时隔离分组与条目方案的引用；`duplicateEntry` 复制条目方案；`checkWorkspace` 校验 `entry.plan`。
- 解析点：`boardContext`、`layoutPlanFor`、`renderBatch` 的逐样本循环按条目取方案；其余使用 `analysisPlan()` 的路径跟随活动条目。切换样本、建门、删门、统计与组图缩略图因此在逐样品模式下各自独立。
- 开关语义：多图工具栏最左的“分群应用到所有样品”默认勾选。取消勾选时给活动条目克隆一份方案，后续编辑不再写入分组；重新勾选时先用 `snapshot()` 记录撤销点，再把活动条目的方案写入分组方案并清掉该组所有条目方案。两种切换都只产生一次撤销记录。
- 保存：条目方案随 `state` 进入另存 HTML 与 localStorage 草稿，撤销/重做恢复方案与开关本身；旧文件缺字段按“统一”处理。workspace v2 保留有效逐样品方案，Python `workspace-analyze` 按各条目的方案复算。
- 显示开关：`state.ui.showPopulationBadge`（多图工具栏“显示门信息”，控制 `.population-badge`）、`showSampleRail` / `showPopulationRail`（设置里的“显示样本栏/显示群体栏”）。栏位开关只作用于 `.workbench` 的网格与左右 aside，全屏组图覆盖层 `.layout-fullscreen` 在 `body` 下、其群体栏节点被移入 `.layout-fullscreen-rail`，因此不受影响。
- 头部：quad/focus/九图/十二图固定“标题行 + 控件行”，样本下拉按内容宽度显示完整文件名；单图保持 150 px 与一行头部，20/25/36 图保持单行紧凑头。详见[1.31.61验证](workbench13161-ui-validation.md)。
