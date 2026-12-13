# facs-analysis 1.33.0

1.33.0：统计绘图界面与多指标收口。支持当前组样本/跨分组条件两种范围；指标可多选，分图每指标一张独立图，同图按指标分组并在混合量纲时归一化到 0–100。新增箱线图、小提琴图；全为正的数据纵轴从 0 开始；图表放大、白色卡片与合并绘图一致，布局为左图右参数、下方并排结果和整行逐样本表。组名旁“已补偿/N 个门”等大右对齐、不同补偿不同颜色，可拖到其他分组单独应用补偿或整套门并做通道/检测器校验。合并绘图的高级/说明区域常展开，输入与结果列间距加大。见[1.33.0验证](references/workbench1330-stats-drawing-validation.md)。

1.32.0：工作台新增“统计绘图”标签，离线完成跨分组的描述统计与组间比较。选群体和一个或多个指标后按条件汇总全部分组；多指标可分组或同图，每图可画柱+个体点、点图、箱线图或小提琴图（柱/点可选中位数/均值与 IQR/SD/SEM；数据全为正时纵轴从 0 开始；同图混合量纲时按各指标 0–100 归一化），在浏览器内完成 Mann-Whitney U、Wilcoxon 符号秩、Welch t、配对 t、Kruskal-Wallis 及两两 BH 校正，显示效应量、p/p 校正、检验方法和 n。条件默认取分组名并可逐行编辑，配对键可填；同源副本自动去重，跨条件同源标冲突；n<3 只出描述统计；门定义/强度空间不一致、内嵌抽样时明确提示。支持数据 CSV、检验 CSV、SVG、PNG 导出，设计与选项随草稿和另存 HTML 保存；统计绘图默认范围是当前组样本：在下方“分组”列给重复样本填相同名称，x 轴就按该分组汇总，未填分组的样本各自成柱；切到“跨分组条件”才按条件聚合和做组间检验。不依赖 Python、网络或 CDN。同版本把组名旁的“已补偿”“N 个门”改成等大、右对齐的可拖动标签：不同补偿按内容着色，拖到另一组可单独应用补偿或整套门，通道/检测器不一致、目标已补偿或启用逐样本方案时明确拒绝。见[1.32.0验证](references/stats-summary-1320-validation.md)、[组标签验证](references/group-chips-1320-validation.md)。

1.31.73：三处修正，都针对 $PnN 不是染料名的导出（Thermo/Attune）。补偿矩阵表头与自动补偿的目标检测器改为显示「PnS (PnN)」，通道颜色在 $PnN 认不出染料时回退到 $PnS 标记名（有界参考表内的整词/相邻整词，最长匹配优先），并在提示里注明依据；不从产品名数字猜波长。坐标轴等通道下拉不再假设散射通道在采集顺序最前，Time/FSC/SSC 归入分隔线上方的前块。浏览器导入的单批内存预算由 1 GiB 提高到 5 GiB。见[1.31.73验证](references/attune-channels-13173-validation.md)。

1.31.72：另存 HTML 只打包被当前分析引用的来源。完整归档 HTML 保留全部已登记来源。方案 JSON 按单组或单样本限定范围，工作区 JSON v2 保存逐样本门和组设置，并可交给 Python 逐条目复算。统计 CSV 区分原文件、内嵌事件和实际分析范围。组图按当前模板或全部样本视图导出，合并 SVG 的元数据只保留摘要。

1.31.71：先读 FCS 元数据，再确认通道、命名和分组。整批沿用确认结果，逐份校验并导入。样本栏区分成功数、已处理数及失败项，支持终止、继续和重试。统计表和 CSV 按条目取有效方案，删门只清理相关组图，撤销按全工作台操作顺序。密集看板优先计算活动图和可见图，可在当前图位放大并返回。符合条件的缩略图在 Worker 内聚合。另存 HTML 时检查是否仍有文件在导入，另存副本使用独立草稿身份。

1.31.70：浏览器导入时，大文件在独立 Worker 中读出事件值。线性 32/64 位浮点 FCS 优先使用内联的 Rust/WASM 解码，其他格式及不支持 WASM 的浏览器使用 JavaScript。事件列直接流入 gzip，省去整份事件缓冲区的重复打包。保留现有确认、进度和另存 HTML 流程。后台批量导入保留当前视图并报告实际成功数。维护内核可用 `scripts/build_fcs_wasm.py`，普通运行与生成报告无需 Rust。

1.31.69：同一文件 + 同一通道子集再次导入不再报错（按 1.31.57 新建逻辑条目），并修掉连带缺陷：通道子集导入后分组方案残留被裁掉通道的变换、以及导入后样本栏在空白图位态下不重绘。导入进度从对话框移到样本栏：一行弱化文字 + 2px 进度细线 + 静默“终止”，只在点“导入”之后出现。见[1.31.69验证](references/workbench13169-subset-reimport-rail-progress-validation.md)。

1.31.68：五项修正。拖文件进已有分组时不再被「面板必须完全一致」的校验挡住（第一次导入取消过通道的分组，之后任何文件都被拒且确认框不弹）；文件通道是分组面板超集时改为在通道对话框里按该分组预勾选。样本能拖到目标分组末尾（新增组尾投放区）。导入改为逐文件落地：确认后其余文件后台导入、完成一个显示一个，进度框非模态且可「终止导入」。切换分组时多图板跟随（每组各自保存布局与图位）。FCS 内含 SPILL/SPILLOVER 时默认应用内置补偿（Python `facs.py html` 与浏览器导入一致，`--compensation none` 可关闭）。见[1.31.68验证](references/workbench13168-import-drag-boards-validation.md)。

1.31.67：多图图位标题的样本名不再压住控件、也不再和 P 编号分家。20/36 图的紧凑头里名字紧跟 P 编号（7px 间隔）左对齐、在单元格边缘省略；所有布局的名字都收在标题单元格内（单图改为相对单元格定位），长文件名在“活动 / 抓柄 / 菜单 / 样本下拉”前就省略。见[1.31.67验证](references/workbench13167-header-name-flow-validation.md)。

1.31.66：两处修正。自动编号不再重复：`001_/002_` 前缀是整份报告唯一的编号，以前每批导入从 001 重新数，第二批的 `001_新文件` 会和已有 001 撞号（移动到新分组后再导入也一样）；现在从已有最大编号继续，移动分组不改号也不撞号。编号与样本名分开展示：样本栏与图位标题里的 3 位编号改成独立的圆角小标签（等宽数字、主题色浅底、活动样本加深），后面的真实文件名保持原样。见[1.31.66验证](references/workbench13166-sample-index-chip-validation.md)。

1.31.65：两处修正。图位不再接受其他分组的样本：图位的分组由已有内容的图位决定，样本栏仍列出所有分组，但把别的分组的样本拖到图位上没有落点高亮，松手时提示“样本在分组 X，当前图位属于 Y”，图位内容与布局不变（旧版会静默切到那个分组并清空同板其余图位）；图位里的样本下拉也只列该图位所在分组的样本。群体列表的行悬停提示补上该门的坐标轴：二维门显示“名字 · x × y”，一维范围门只显示 x，象限扇区用所在象限门的轴；换过图位坐标后旧门仍显示自己被定义时的轴。见[1.31.65验证](references/workbench13165-group-isolation-axis-tip-validation.md)。

1.31.64：修复多图图位的居中样本名被裁掉一半、窄窗口下整段消失。样本名是 15px、行高 1.5 的行框（22.5px），却挂在 19.5px 高的标题单元格里，而该单元格带 `overflow:hidden`；focus / 九图 / 十二图还把名字钉在 `top:7px`，于是每行底部 10px 被切掉。现在名字在单元格内垂直居中并允许越过单元格边缘（仍在表头第一行内）；`max-inline-size:min(60%,100% - 200px)` 在窄单元格里会算成负数（1280px 窗口的九图/十二图/20 图/36 图），把名字压成 0 宽，改为带 8px 内缩的百分比上限，名字始终有可测宽度并正常省略。单图、quad 与 20/36 图的头部高度与位置不变。见[1.31.64验证](references/workbench13164-header-name-validation.md)。

1.31.63：修复逐样品模式下非活动图位仍按分组方案渲染：`allSamples()`/`groupSamples()` 返回的是从 workspace 派生的样本记录，只有 id/name/groupId、不带 `plan`，原来的取值函数在这些记录上永远找不到该样品自己的方案，于是退回分组方案；只有点进那个图位（走活动面板的 `state.plan`）才对。现在按条目 id 回查 `workspace.entries[].plan`，图位缩略图、批量检查与组图（`layoutPlanFor`）都按各自样品取方案，无需先激活。

1.31.62：设置对话框里新增的两个复选框（“显示样本栏”“显示群体栏”）原本继承了对话框输入框的整行块级布局，复选框被拉成整列宽、文字掉到下一行，两行文字与方框对不齐；现在这两项改为一行“方框 + 文字”的 flex 布局，方框 13 px 垂直居中。仅样式改动，设置项本身、保存与全屏组图行为不变。见[1.31.61验证](references/workbench13161-ui-validation.md)。

1.31.61：多图图位的样本下拉在有空位时按内容宽度显示完整文件名，quad / focus / 九图 / 十二图头部固定为“标题行 + 控件行”，居中样本名不再和下拉框重叠（单图与 20/36 图保持原样）；多图工具栏「同步切换」右侧新增“显示门信息”（默认勾选），控制图内门统计条；组图右侧“组图”栏的收起箭头改为向右，全屏与常规一致；设置新增“显示样本栏”“显示群体栏”，只影响常规工作台、不影响全屏组图的右栏；多图工具栏最左新增“分群应用到所有样品”（默认勾选），取消后每个样品可保留自己的门方案，重新勾选时用当前活动样品的方案覆盖整组并清掉其它样品的方案，建门、切换与这个开关都可撤销，逐样品方案随另存 HTML 与草稿保存（workspace 导出仍按分组方案）；工具栏“图形：”“配色：”“纵轴：”“布局：”补冒号，四个下拉统一为同一枚细雪佛龙并贴近文字。见[1.31.61验证](references/workbench13161-ui-validation.md)。

FACS 1.31.60：修复组图“加文字”后所有图一起变小、以及批量导入编号不按文件名顺序。“全部样品”视图里每块图位按模板内容边界缩放，新文字原先放在当前视口中心，常落在模板内容之外，边界随之扩大，整版样品块同时缩小；现在新文字落在模板内容中央，不改边界和缩放。撤销/重做后，组图在自动适应模式下重新对齐恢复的内容，不会停在缩小后的视图。批量导入（选择文件或拖入文件夹）先按文件名自然顺序排序再编号，`_2` 排在 `_10` 前，不再跟着系统返回的选择顺序。同版本还包括组图三项：模板视图显示随样品变化的文件名（可拖动、改字号/字体/颜色、隐藏扩展名或分组名，首次进入模板自动补一个，全部样品模式每块显示自己的文件名）；“全部样品”的样品网格新增行距/列距；“应用”后样品块按模板内容原始尺寸铺设，行列数只改变位置与间距，不再把图片和文字一起缩放。见[1.31.60验证](references/layout-addtext-import-order13260-validation.md)、[组图文件名与网格验证](references/template-sample-name-grid-native-validation.md)。

1.31.59：修复“关闭工作台再打开后点‘恢复草稿’没反应”。草稿只存方案/视图、从不存事件，空白工作台里页面导入的 FCS 一关闭就没了，旧代码让整个草稿在校验时抛出 `Workspace: entry references missing physical source`，点击后既不恢复也不报错。现在恢复前先剔掉来源已缺失的条目（连同其副本）与指向它们的图位，其余门/视图照常恢复，并在横幅和状态栏写明缺了哪几个样本、需要重新导入或打开另存 HTML；恢复失败会回滚到文件版本而不是留下半套状态。同时 `恢复草稿` 清空后状态栏不再被 PlotBoard 的“entryId must be a nonempty safe string”盖住，草稿写满 localStorage 时按最旧其它报告草稿腾空间并如实告知（无望写入不会删别人的草稿）。见[1.31.59验证](references/draft-restore13259-validation.md)。

1.31.58：工作台顶部“流式工作台 离线文件”旁显示本文件的构建版本（如 `v1.31.58`），悬停可看 Python/flowkit/flowio 版本；旧报告无版本记录时隐藏。见[1.31.58验证](references/version-badge13258-validation.md)。

1.31.57：同一个 FCS 可以重复导入到同一分组或不同分组：再次拖入已登记来源会新建逻辑条目（复用来源与事件，名称按前缀序号顺延，如 001_ → 002_），不再被当作重复跳过；不重复注册来源、不算生物学重复，可撤销。见[1.31.57验证](references/duplicate-import13257-validation.md)。

1.31.56：修复活动子图样本名不随主题色变化（复用活动卡片未更新主题色变量），auto/青绿/柔紫/玫瑰已实测跟随。见[1.31.56验证](references/theme-color-sample13256-validation.md)。

1.31.55：样本名改为相对整张图位水平居中（绝对定位），各布局一致；保留活动框上缘间距、15px 字号、活动主题色。见[1.31.55验证](references/header-name-true-center13255-validation.md)。

1.31.54：活动图位蓝框上边缘不再被工具条盖住；样本名恢复居中并放大到 15px；活动子图样本名使用主题色（原“圈门主题色”改名“主题色”）。见[1.31.54验证](references/header-ring-centered13254-validation.md)。

1.31.53：修复四图头部：P 编号与样本名靠左，样本下拉固定 150px，翻页/返回上级/菜单同行，不再压缩标题或拉满下拉。见[1.31.53验证](references/quad-header13253-validation.md)。

1.31.52：修复单图模式顶部信息条错位：P 编号与样本名靠左，控件保持同一行右侧，不再折行。见[1.31.52验证](references/single-header-layout13252-validation.md)。

1.31.51：修复焦点在下拉框等非文本控件上时 Ctrl+Z 无效；只在文本输入、textarea、可编辑区或打开的对话框让行。见[1.31.51验证](references/shortcut-focus13251-validation.md)。

1.31.50：修复删除群体后撤销无效：清理失效图位不再额外写入撤销快照，撤销可同时恢复门与图位，redo/undo 可反复切换。见[1.31.50验证](references/undo-after-gate-delete13250-validation.md)。

1.31.49：撤销/重做栈只按分组记录，不再按底部抽屉标签拆分；置顶工具条恢复文字选择并锁定划选时的页面滚动；撤销/重做后补一次画布重绘；保存/导出按钮去掉下拉箭头。见[1.31.49验证](references/undo-title-export13249-validation.md)、[工具条与重绘验证](references/dock-select-repaint13249-validation.md)。

1.31.48：顶部群体路径旁的计数不再重复当前门名，只保留 N、% 父门与父群体；置顶工具条的镜像区禁止文字选择，避免划选时页面自动上滚。见[1.31.48验证](references/header-count-selection13248-validation.md)。

1.31.47：图位标题的 P 编号固定在左侧，样本名与门名居中并以低饱和蓝/紫区分，编号后的中点去掉；切换分组时保留组图布局并把第一个子图设为活动子图。见[1.31.47验证](references/board-title-group-focus13247-validation.md)。

1.31.46：浏览器导入 FCS 时若取消部分通道，内嵌 SPILL 只保留已导入检测器的子矩阵（不补 0），并在来源与补偿矩阵提示被忽略的通道；旧报告启动时同样修复。补偿预览样品下拉改用不可打印分隔符比较条目 ID。见[1.31.46验证](references/spill-submatrix13246-validation.md)。

1.31.45：切换图型（伪彩/等高线/点图/直方图）、调色板或范围只更新当前展示，不再为已有下级的群体新建派生展示行；只有更换坐标轴对才新建派生展示。删除派生展示行只删除该展示，保留群体、门与其他视图，并可一次撤销恢复。见[1.31.45验证](references/derived-display-fixes13245-validation.md)。

1.31.44：群体列表里的象限扇区按编号 Q1→Q4 排列（Q1 左上、Q2 右上、Q3 右下、Q4 左下），不再按创建顺序；只改列表显示顺序，门 ID、几何、方案与统计不变。见[1.31.44验证](references/quadrant-list-order13244-validation.md)。

1.31.43：象限扇区按流式惯例显示编号——Q1 左上（x− y+）、Q2 右上（x+ y+）、Q3 右下（x+ y−）、Q4 左下（x− y−），门 ID 与方案不变；删除任一扇区会连同该象限组四个扇区及子门一起删除，一次撤销可恢复整组；移除 1.31.42 的“补齐象限”。见[1.31.43验证](references/quadrant-q-labels-delete13243-validation.md)。

1.31.42：多图（组图）布局下单击右侧群体列表只切换统计对象，不再改动画布中任何图的门、父群体或坐标；活动图位为空白时也在统计区显示所选群体在活动样本上的事件数、比例与强度，切换活动样本自动重算，显示图像改由拖入图位或“进入群体”触发（多图双击不再导航）。见[1.31.42验证](references/population-click-stats13242-validation.md)。

1.31.41：组图选项栏的收起/展开按钮改成与群体栏一致的 26×26 SVG 折角按钮；画布拖动元素或样品块时按住 Shift 锁定为水平或垂直方向；最大缩放从 3× 提到 8×。见[1.31.41验证](references/layout-shift-zoom13241-validation.md)。

1.31.40：修复“原点边距”看起来不起作用：模板画布在 (边距, 边距) 显示一个原点十字，调整数值会跟着移动；导出 SVG/PNG 的四周留白也改用这个值，不再固定 24 px。见[1.31.40验证](references/page-margin-visible13240-validation.md)。

1.31.39：组图画布的开关区新增“网格线”，默认关闭；打开后画布的点状网格换成与“网格 px”同间距、随缩放平移对齐的网格线，只影响编辑视图、不参与导出。见[1.31.39验证](references/canvas-grid-lines13239-validation.md)。

1.31.38：全屏群体栏折叠后的按钮改用 SVG 折角图标；收起时不再保留细长的栏体外框，按钮独立浮在顶部，展开/收起时图标旋转。见[1.31.38验证](references/rail-collapse-icon13238-validation.md)。

1.31.37：组图工具栏去掉收起按钮；全屏时折叠群体栏的按钮改到群体栏右上角，并修复退出全屏再进入后按钮消失的问题；“全部样品”始终可用，点击时自动把当前模板样子套用到全部样品并切换，移除“应用到分组 / 清除样品排列”；“排列”选项卡新增样品网格，输入行或列后另一项按样品数实时计算，点“应用”按该行×列重新铺满全部样品块。见[1.31.37验证](references/layout-rail-collapse13237-validation.md)。

1.31.36：组图顶部工具栏改成真正的一行（状态提示与收起按钮回到同一行，不再另起一行）；移除工具栏的“群体栏”开关，普通视图下群体栏始终显示（全屏里仍可在栏内折叠）；“清除样品块”更名为“清除样品排列”，悬停说明它就是删除“应用到分组”生成的样品排列、回到模板视图。见[1.31.36验证](references/layout-toolbar-single-row13236-validation.md)。

1.31.35：修复无限画布下父子连线因负坐标校验而消失；拖入群体后群体栏蓝色选中跟随被拖入的门并保持滚动位置；组图选项面板把开关改为 2×2、连线开关同行、模板名称与保存同行、导出按钮与 PNG 缩放同行，并限制输入框宽度。见[1.31.35验证](references/layout-connectors-inspector1335-validation.md)。

1.31.35：组图工具栏只保留一行视图工具；对齐/排列/输出改为右侧选项栏里的选项卡。见[1.31.35验证](references/layout-toolbar-tabs13235-validation.md)。

1.31.34：组图工具栏拆成“视图 / 对齐 / 排列 / 输出”四个选项卡；新增六种对齐与水平/垂直等距分布，模板元素与样品块都可用，按钮随选中数量启用。见[1.31.34验证](references/layout-toolbar-tabs1334-validation.md)。

1.31.34：组图右侧选项栏的返回箭头、标题、组图选择器与新建/重命名/删除/适应窗口合并到同一行。

1.31.33：修正补偿预览范围那一行（两个复选框、样品下拉、按钮）的垂直对齐。

1.31.32：补偿矩阵角落显示所选行列的通道名；预览范围改为“全部通道对 / 全部样品”两个默认不勾的复选框，未勾选时只画一个样品并可下拉切换。见[1.31.32验证](references/comp-preview-scope13232-validation.md)。

1.31.31：浏览器导入内存预算由 512 MiB 提高到 1024 MiB（1 GiB），其余估算与拒绝策略不变。

1.31.30：组图改为无边界画布（相机平移缩放、导出按内容包围盒裁切）；新增浏览器内全屏与工具栏/组图选项栏/群体栏折叠。见[1.31.30验证](references/layout-infinite-fullscreen1330-validation.md)。



1.31.30：导入内存预算报错改为显示本文件需要多少 MiB、批次还剩多少 MiB，并说明处理办法。

1.31.29：拖入文件夹改用 File System Access handle 读取；file:// 下 Chrome 禁止旧式 entry 读取时给出明确提示。见[1.31.29验证](references/folder-drop-fileurl1329-validation.md)。

1.31.29：精确建门的形状下拉可选；悬停门显示圈门坐标。

1.31.28：门与百分比标签分离——百分比可单独拖动，位置按画布比例保存，圈门树缩略图与组图同步。见[1.31.28验证](references/gate-label-drag1328-validation.md)。

1.31.27：修复群体列表拖拽——拖动群体行时图区重新显示粉色虚线高亮，松手可放入当前图位或组图画布。见[1.31.27验证](references/population-drag-fix1327-validation.md)。

1.31.26：完整圈门树改为导出 SVG（卡片、文字、连线为矢量，缩略图为内嵌位图），不再是 PNG。见[1.31.26验证](references/tree-svg-export1326-validation.md)。

1.31.25：补偿预览改为先画可见格子、再在后台补各来源范围；样本多时改一个补偿数值不再卡。见[1.31.25验证](references/compensation-preview-perf1325-validation.md)。


1.31.24：样本名过长时悬停/选中会横向滚动显示全名；导入确认框新增“删除样品名中相同的部分”勾选项（默认不选，自动识别本批次公共片段，如 Specimen_LSR_）。见[1.31.24验证](references/name-scroll-import-strip1324-validation.md)。

1.31.23：坐标轴通道下拉在对侧轴的通道前显示一个淡淡的 x / y 标记（Y 面板标出 X 轴用的通道，反之亦然）。见[1.31.23验证](references/channel-axis-mark1323-validation.md)。

1.31.22：通道下拉列表在 FSC/SSC 与荧光通道之间加一条浅色分隔线（支持 customizable select 的浏览器；不支持的保留原生菜单）。见[1.31.22验证](references/channel-divider1322-validation.md)。

1.31.21：主图工具栏第一行右侧空位新增浮动停靠条：滚到圈门工具栏吸顶后，原顶部“数据来源/补偿设置”与“返回上一级/群体路径/分组样本”两行内容的控件在此复现，点击仍驱动原控件，滚回顶部即隐藏。见[1.31.21验证](references/toolbar-dock1321-validation.md)。

1.31.20：组图父子连线改为大半径平滑转角，先经父图外框出口、再垂直接入子图边框，并优先走无刻度的上/右边；修复 PNG 连线路径解析。见[1.31.20验证](references/layout-connector-curve1320-validation.md)。

1.31.19：组图模板模式可直接拖动坐标轴标签；圈门比例字号/颜色可调。

1.31.18：组图新增“图周围白底”开关（页面白底与 gate 名字开关保留）。

1.31.17：组图页面新增“白色背景”和“显示 gate 名字”两个开关。

1.31.16：切到单图只显示活动子图，不再改变多图面板顺序。

1.31.15：从多图切回主图（单图）时显示此前的活动子图。

1.31.14：群体列表改用指针拖拽，删除门后仍可拖入组图；清空圈门在主图工具栏。

1.31.13：主图工具栏新增独立分隔的“清空圈门”，组图工具栏不再提供该按钮。

1.31.12：恢复“合并分析”（仅限当前组内不同样品）；子图去掉分组选择，补偿/UMAP 也只列出当前组。

1.31.11：删门即删除对应组图元素；分组面板隔离；撤销/重做按分组与组图/非组图分开。

1.31.10：批量检查与组图显示分群比例；删光样品恢复到空白工作台；重复导入取消勾选可保留原名。

1.31.9：群体坐标派生展示：改轴自动生成、群体列表跟着选中、窗口关闭即消失。

1.31.8：补偿“应用至当前组”移到预览操作行右侧，底部只保留取消。

1.31.7：导入 FCS 确认框新增默认勾选的“删除样品名末尾 _001、_002 等编号”。

1.31.6：布局保留 9 图（3×3），并新增 3 行 4 列的 12 图模式。

1.31.5：修复切换活动子图后其它子图永久停在“正在绘制…”。

1.31.4：样本行任意位置都可拖到主图/其他分组，不再只能抓最左侧抓手；组图“全部样品”里的样品名也可拖动整块。

1.31.3：修复批量检查渲染、组图/样本栏 FCS 拖放与群体拖入目标、自动填充子图期间 FSC-W/H 坐标轴标签的可见性。

1.31.2：修复组图拖入载荷类型、拖动预览和指针捕获；空白子图选门后立即绘图，子图返回父级恢复相应视图；组图页面默认铺满工作区，网格与参考线吸附生效，调整设置栏复选框和字号。

1.31.1：组图元素和样品块只能等比例缩放；未应用到分组前“全部样品”原生灰色禁用，应用后解除、清除后恢复模板模式。

1.31.0：组图默认画布完全铺满主体区域，右侧设置栏加宽；父子连线终点连接到子图真实坐标轴/绘图区边界，屏幕、样品块和导出保持一致。

1.30.0：进入组图时自动创建当前分组的首个空白组图；父子连线从父图中子门轮廓出发，经过图外避障路由连续连接到子图边框；修复屏幕、样品块、SVG、PNG 的连线层级和绘制顺序。

1.29.0：组图统计显示独立于科学绑定，强度统计显示通道名；支持隐藏门名、自定义标签、动态/固定显示、小数位、颜色和字号；组图固定填满工作区、放大保留滚动、拖动对象显示抓取光标、支持双击编辑文字和面板字母，页面设置更紧凑。

1.28.0：版面编辑器改为默认框选，按住空格在版面与圈门树画布中平移；滚轮以鼠标位置为中心缩放；批量样品无默认框并按顺序排列，支持样品块多选移动；图和统计量按样品块上下文渲染；父图真实子门轮廓连接到子图边框；SVG/PNG 同步输出连线。

1.27.0：新增“版面”标签（第 5 个抽屉页），自由拼图：左侧页面画布、右侧版面选项。从右侧群体栏拖入群体即建图，拖入统计行即建统计量；图可移动、八向缩放、调层级、锁定/隐藏；坐标轴标题可拖动偏移并单独设字号与颜色，刻度字号与颜色可改；可加自由文字、按阅读顺序一键加 A/B/C 面板字母、给图加统计标注（百分比/事件数/Median/Mean/CV 等，贴附在图上时随图移动）。同一对父子群体图同时出现在画布上时按门颜色画贝塞尔或折线连线。页面支持 A4/A3/Letter/方形与自定义尺寸、边距、网格吸附与参考线；支持多选对齐、等距分布、统一尺寸、方向键微调、复制/删除与撤销。可把模板套用到分组全部样品：一张画布、每样品一块、自动网格排开，块内锁定，块整体可移动/缩放/调层级；重新应用保留块位置。版面随 HTML 保存与恢复，删除分组时一并清理。导出 SVG（轴/文字/门/标注/连线为矢量，密度与点图为内嵌位图）与 PNG（1×/2×/3×）。新增 Node 版面模型契约 9 项、工作台契约 2 项；全量回归 342 passed、1 skipped、1 failed（既有）。见[1.27验证](references/workbench127-layout.md)。

1.26.4：从圈门树/群体拖动图形时，多图布局的每个图区与单图主图都显示很淡的粉色虚线高亮，指针悬停的图区会稍加深，提示该区域可放入，拖动结束或放下后自动清除。多图布局的“自动填充子图”默认勾选，并会在单图/双图/四图等布局之间切换时保留勾选状态。生成的 HTML 不再沿用方案里旧的“自动填充子图”开关值，统一按当前默认（开）呈现。

1.26.3：范围门（一维范围）绘制与拖动调整——悬停、圈选和选中时都显示贯穿上下的虚线，指示边界落在数据的哪个位置；拖动门时左右改变范围，上下移动标记横条的位置（只影响显示，不改变统计），新门按落点高度放置标记。全量回归 342 passed、1 skipped、1 failed（既有）。


1.26.2：批量检查缩略图补全信息——标题显示完整样品名（不再被截断成 `001_…`），批量页右上角标注一次所属分组与当前门，事件数 `N=…` 移到缩略图左下角；拖放导入对 `getAsFile()` 返回大小不可靠的拖放来源回退到目录 entry，避免误报“文件缺失”。全量回归 342 passed、1 skipped、1 failed（既有）。

1.26.1：修复工作台导入与分组行为。带空格的真实文件名（如 `HEK CRISPR A_AH_001.fcs`）此前拖入报 URI/Data URL 错误，现普通文件改用同步 `getAsFile()`，只有文件夹才遍历 entry；分析条目删除后再次拖入同一文件会重新挂回为新条目，不再静默跳过；删除某分组全部样品时分组一并删除，工作台删空后不再显示空分组占位。真实 Chrome 原生拖放验证三份 HEK FCS；全量回归 342 passed、1 skipped、1 failed（既有）。见[1.26验证](references/workbench126-shell.md)。

1.26.0：新增 `shell`（别名 `workbench`）命令：把 skill 内置的空白工作台复制成新文件，约 1.47 MB、无事件/无网络、双击可用。内置副本用摘要校验，assets 改动后自动重建。副本是普通工作台，可圈门、导入 FCS、存草稿和另存 HTML；每次复制使用不同 `report_id`，多份副本的浏览器草稿不会互相串。空白工作台不显示预置空分组，第一次导入时才创建分组；所有 `html` 报告与导入样本的显示名带 `001_`、`002_` 三位前缀；拖入 FCS 时样本栏和目标分组会浅色高亮；右侧群体统计栏桌面端吸顶，坐标轴弹窗句柄避开滚动条边界，W/T/M 可在有门时调整；从 root 的 FSC-A/SSC-A 进入下一级默认 FSC-W/FSC-H，缺通道回退 FSC-A；任何圈门工具下都可直接拖动门边界或选中门内部来移动门。测试源从186个精简为23个。`shell` 只导入标准库，未装依赖时可用系统 Python 3.11+ 直接运行。见[1.26验证](references/workbench126-shell.md)。

1.25.0：坐标轴弹窗打开时在页面正中间，切换Logicle等内容扩展后保持自身中心；高亮所选群体与追踪改为不透明高亮色覆盖原事件点并绘制在最上层，直方图高亮覆盖对应柱；M数值步进改为0.1。见[1.25验证记录](references/workbench125-validation.md)。

1.24.0：共享弹窗边缘缩放命中与光标对齐可见外框，滚动时缩放标记留在窗口边缘并避让原生滚动条；轴弹窗在切换Logicle后自动按内容扩展，受可用视口限制。轴参数与范围使用短小数显示，未编辑值保留原始精度，W编辑统一两位小数。保留实时预览、transformed门保护及缓存优化。见[1.24验证记录](references/workbench124-validation.md)。

1.23.0：单图普通主图门边界加粗，选中区域新增默认6%的淡色填充（设置0–20%，排除门独立斜线不变）；默认主题颜色保持原样。非FSC/SSC新通道默认Logicle，Time纳入，新旧显式方案保留。坐标轴弹窗使用独立草稿实时预览，应用才提交，取消/关闭恢复；T/M/W受transformed门保护时回填原值，并增加参数含义及示意。追踪不再用固定灰蓝覆盖点图/直方图基础配色，二维追踪改为独立轮廓叠加，Canvas/SVG一致。内存换速度优化保留。完整回归628通过、8既有失败、1跳过。见[1.23验证记录](references/workbench123-validation.md)。

1.22.0：设置新增圈门主题色（网站蓝、青绿、柔紫、玫瑰），每套含独立浅色/深色值；统一门边界、编辑手柄与绘制中的半透明填充。普通图与UMAP图内改为加粗百分比，门名保留于列表/树卡标题。门树预览使用专用紧凑边距并限制低缩放字体补偿，扩大实际方形绘图区；默认预览与经典密度数值契约保留。工具栏在主图区内吸顶，到图片区末端停止，不覆盖下面的结果区。圈门配色随草稿、HTML和撤销重做保存；1.21的64来源/192 MiB缓存、扫描不淘汰与数值复用完整保留。见[1.22验证记录](references/workbench122-validation.md)。

1.21.0：工作台更快、界面更紧凑，数值结果不变。切换样本、改门、切换批量/表格页更快（本机两份示例脚本化操作主线程合计HEK −24%、immune −34%）；批量/表格扫描不再挤掉已缓存的来源。视图标题/脚注行不再预留额外高度，四图面板头单行，窄单图面板头由三行减为两行；输入框边框、主色文字和悬停按钮对比度提高，补偿警告加“!”标记。修复两处问题：启动或“恢复草稿”提示未处理时不再用文件版本覆盖未保存的草稿；合并分析导出图例整数计数不再被四舍五入。事件、补偿、门、统计和导出格式不变。见[1.21验证记录](references/workbench121-validation.md)。

1.20.2：首次交付工作台时，默认同时给出本批导入/事件/补偿状态，以及3–5条可继续委托的自动化功能提示和自然语言示例。包括固定方案批量统计、普通组门对原FCS全量复算、对照阈值与敏感性分析、WSP复现、叠图和事件导出等，按本批条件选取。提示不额外执行分析，不阻挡工作台交付。

1.20.1：默认先交付自包含离线 `report.html`。直接运行既有 `html` 命令，无方案时由代码读取实际通道、自动生成基础显示 plan；不先让 LLM 查机器资料、逐通道解释或手写 JSON。已有方案保留，具体圈门/统计继续按问题完成；参考资料、inspect 和环境自检改为按需使用。HTML入口30项pytest通过，构建耗时与范围见[验证记录](references/default-startup1201-validation.md)。

1.20.0：上下走向的圈门树新增“拓展画布／收起画布”。当前缩放所需高度超过原视口时按钮可用；点击后树视口加高到整棵树的纵向布局范围（含上下留白），不再需要内部纵向滚动，再点一次恢复原高度。只改显示画布高度并保持缩放和顶部位置，门、计数、统计与门树PNG不变。展开期间绘图工具栏取消吸顶，不再浮在门树卡片上；画布已完整显示、没有内部滚动余量时，按住空白拖动或方向键改为滚动页面。合并分析图改为紧凑图表：宽高以`clamp(360px,46vh,520px)`封顶并居中；输入/显示/导出、图表、比例与详细结果改为三栏，中等宽度为两栏加整行结果，窄屏依次堆叠。见[验证](references/tree-canvas-merge-layout120-validation.md)。定向7项pytest通过；完整回归616 passed、8 failed、1 skipped，失败项为1.19.9既有的多图单击/面板事务/分组删除路径，与本次界面改动无关。

1.19.9：自动填充子图在满图时替换当前活动图；UMAP 门可拖动时显示移动光标；绘图工具栏吸顶；面板分组与样本拆成两个下拉；群体列表聚焦门可按 Delete 删除；移除“边界”按钮；同步切换时同组面板的翻页/返回按钮共享色调；清除选择进入未选样本态（无蓝色选中、隐藏群体面板与图）；分母下拉只列包含所选门全部事件的群体（祖先与重叠分支），漏掉事件的群体不出现。删除分组最后一条样本时同时移除该分组（空工作区保留一个组容器）；点击右侧群体行会把该群体的活动视图载入当前面板；所有图位清空时圈门树仍显示当前分组。定向测试通过。

1.19.7：密度图统一为细点 native 形式并删除“大点”选项；样本翻页改为 26px 居中 SVG 箭头，返回上一层级移到样本下拉框之后；门树始终显示“全部事件”根卡片，未继续圈门的象限不占下一层，缩略图≥60% 时带对比底色显示子门 %parent；多图自动填充默认开启、切换布局不重置、按从左到右从上到下取空位；当前圈门工具跨活动子图保持；单条选中随分页跟随，不再残留两个蓝色选中，“已选”与删除/清除同排；面板 ⋯ 菜单和保存/导出层外部关闭，样本分组折叠保持展开。定向 29 项 pytest 通过。

1.19.6：补偿通道色统一按参考发射峰，未知染料回退明确滤光片中心；UV/NIR用黑色色块，仍未知为灰。文字保持可读性，色块独立保留光谱近似色且边长10.5px。Qdot605橙、APC红、AF700按719nm深红、APC-Cy7黑色NIR。FCS与浏览器导入保留有效PnF bandpass中心；不改事件或补偿数学。见[配色验证](references/emission-colors1196-validation.md)。

1.19.4：补偿通道名放大至0.9375rem（默认15px）、700字重并增加同色色块；矩阵改为112px数据列、168px行标题列，不随弹窗拉满。左上角明确行是串色来源、列是扣除串色的目标，从列信号扣除行贡献，多通道联立求解。预览标题增高至58px。补偿数值与方向不变；最终5项相关pytest通过，浏览器检查列宽和标题均无裁切。

1.19.3：补偿矩阵整格点击、对角线参与柔和三色热图；矩阵及预览标题灰底通道色字、预览列标题原生冻结且去显示comp-前缀，增加X轴×Y轴提示；改进当前/候选点与背景，弹窗最外缘缩放。补偿数值和统计不变。见[界面验证](references/compensation-ui1193-validation.md)。

1.19.2：图型选择新增“伪彩密度（细点）”，恢复标准缩略图放大之前的native256直接画布点阵；现有“伪彩密度”大点保持默认。两者颜色分级相同，仅浅色classic点阵覆盖不同；选择随视图、面板、subset和HTML保存，图形导出继承。门与比例不变。详见[显示形式验证](references/density-style1192-validation.md)。

1.19.1：classic保留50级HSV蓝→红色表，`classicColorScale(m)`另建固定256×256 nearest-count grid用于颜色：归一化坐标按`ix=floor(x*256+.5)`、`iy=floor(y*256+.5)`取最近格并裁至0–255，图像行号为`255-iy`。未平滑格计数采用FlowJo native非log的float32 budget/ties分级，默认50级，N为有限父事件数；严格筛选`>float32(0.005)`后升序按格值逐格扣减每级`N/50`预算，仅`budget<0`推进，等于0不推进。最低同值组为蓝，后续同值组取首格扣后颜色，全tie可全蓝；不使用smooth插值上色或ceiling强制红端，替代先前sqrt经验拟合及平滑场适配。

独立固定投影验证在两张既有FlowJo合成校准导出的未平滑设置下，3330＋559个落点完全吻合、无漏点/额外点，色阶100%匹配，无拟合配准；不泛化到全部FlowJo设置或真实样本。原prepare的grid/smooth/`densityMax`和`sampleDensity`保留，gray/viridis/contour/dots及dark classic保持原样。当前light classic统一使用标准thumb点层：按242×232、`preview:true`、默认字体的布局得到绘图区side≈166（随轴标margin），将native256占用格落入side，同格取最高rank；任意输出边长n都以nearest-center放大同一ranks点阵。标准thumb保持此前样式，主图点层复用该图像，坐标轴与门仍按主图分辨率绘制；稀疏点沿用thumb可见性，颜色规则不变，不人为增加蓝色或事件。此前native256直接铺满512的像素一致结果仅作历史验证；当前约定保证thumb/main点层使用同一图像；实测用户认可的旧thumb 166×166→906×906 nearest放大后，与当前主图点层820836像素RGBA全部相同（mismatch 0）。不宣称整张PNG精确复现FlowJo。事件mask、门和统计不变。实际JS色阶100%匹配，直接读取`FLOWJO_CLASSIC_LEVELS`后上述落点RGB也100%一致、最大通道误差0；旧足迹阶段raw定向测试为Node 19/19、15/15、7/7及3项pytest通过（31.63 s，包装与内部检查不相加）；排除这3项包装的其余回归已617 passed、1 skipped（477.04 s）。当前统一thumb点层的3项包装专项待补，包含约166→500/906的exact RGBA检查；其余617 passed、1 skipped仅列为基线，最终分批合计由主代理补充，暂不作当前全套通过结论。验证及100000事件性能结果见[颜色映射记录](references/classic-color1191-validation.md)。

1.19.0：按已批准约定更新群体视图清理、预览边界及树方向文档；Main已提供PV、overlay、树方向与手势专项通过结果，所有产品源码已冻结；终版静态核验及批准的浏览器检查已完成，full02完整回归退出0：620 collected、619 passed、1 skipped、0 failed，469.52 s（0:07:49），win32/Python 3.13.2/pytest 9.2.0，唯一跳过为workspace_batch的Windows符号链接权限限制；浏览器原生文件/下载往返未执行，具体范围见本版验证记录。1.18.0已发布至main；以下1.15–1.18数字及记录仅作各自版本历史证据。见[1.19验证记录](references/workbench119-validation.md)。

- **群体视图**：只清理未被引用的空继承视图，保护已引用视图和真实有效视图；不删除生物门，不改gate.parent、mask、count或分母。
- **预览边界**：卡片使用自身mask，并叠加自身兼容边界与匹配的直接子门边界；`matchingChildren`包含quadrant，另有自身边界。父卡每个quadrant组只绘一次；叶卡仍显示自身矩形或自身sector轮廓。屏幕与导出遵循同一约定。
- **树方向**：应用默认`top-down`，可选`left-right`，全局`state.ui.treeOrientation`缺失或无效时按`top-down`；完整HTML、草稿及undo/redo保存，不写组、面板或subset字段。纯树`layout` API默认`lr`保持兼容，应用显式传`top-down`；缓存键包含方向，fit/聚焦及0.1–2.5缩放范围保留，PNG与当前方向一致。

1.18.0：圈门树缩放下限改为10%（上限仍250%）；所有布局共用单图/双图/四图的工具栏排列，圈门工具独立成行，其余设置在空间足够时同排，窄屏自然换行。最新改动32项定向测试通过；1.17完整回归615 passed、1 skipped仅作历史证据。见[1.18验证记录](references/workbench118-validation.md)。

1.17.0 当前状态：实现终稿已确认，源码已就绪；主代理已提供绘图专项通过、真实HEK图像对照及preview02原生CUA双击操作证据，导航专项62/62内部检查及pytest包装测试通过；源码已冻结，release_final02两份报告资产、干净状态、事件不变及语法核对通过，full02完整回归为6 failed、609 passed、1 skipped（616 collected，505.97 s），受影响六个包装测试经授权修正旧测试设置后已6 passed（2.80 s，exit 0），产品源码未变，full03完整回归exit 0：616 collected、615 passed、1 skipped、0 failed，476.45 s（0:07:56），win32/Python 3.13.2/pytest 9.2.0；唯一跳过为workspace_batch的Windows符号链接权限限制；见[1.17验证记录](references/workbench117-validation.md)。以下按已确认的源码实现记录；实际证据及浏览器操作的版本与范围限制见验证记录，不推及未执行的场景。

- **浅色classic显示**：1.17当时仅浅色主题classic密度显示采用该事件样式，以用户FlowJo HEK截图为参照；事件数N≥10000时约1 CSS px，较低N保留可见性，无halo。该逐事件足迹现已在1.19.1 light classic中被统一标准thumb点层替代：native256占用格先落入标准thumb的side，同格取最高rank，主图nearest-center放大同一ranks；dark classic及其他图型不因这次浅色足迹调整改变。轴采用黑色1 px完整边框、向外主刻度；K标签按实际数值格式化，相邻主刻度间按五等分生成次刻度，仅间距≥7 px时绘制。公开ticks接口不变。该1.17历史改动保留了数值、事件mask、密度grid/smooth/`densityMax`及当时的显示ceiling、补偿和变换；1.19.1已用独立nearest-count颜色路径替代classic的ceiling上色，原prepare数值仍保留。
- **所有工具双击进入已有门**：普通FCS、通道subset与UMAP中，各工具下双击已有门可发起进入，并保留当前工具。仅在已有门body上的点击建门冲突中，polygon（无草稿）、quadrant、bisect及UMAP cluster的单击创建等待500 ms；绘制拖动立即开始。有实质内容的草稿优先闭合；上下文校验与取消保护避免过期提交及额外建门。合并分析保持平级局部门，不新增进入子门行为或其他功能。

以下1.16内容及其验证数字保留为历史记录，不构成1.17通过结论。

1.16.0文档已更新至批准约定；主代理已提供密度与工具栏专项通过结果、2400×1100限定预览、终版构建静态核对及2400/1280/390布局几何结果（tracking仅临时DOM压力检查），full01完整回归exit 0：614 collected、613 passed、1 skipped、0 failed，539.98s；实际范围见[1.16验证记录](references/workbench116-validation.md)。专项、批准范围内的浏览器布局检查及完整回归已有实际记录，尚未发布。

- **classic密度显示上限（1.16历史约定，已在1.19.1被替代）**：当时只调整classic伪彩密度的显示归一化上限，取真实有限事件位置的`sampleDensity`最大值；优先使用距绘图区各边至少3个grid cells的内部事件，无可用内部事件时回退全部真实有限事件的最大值，不用空网格峰值替代事件取样。当时grid、smooth、`densityMax`、mask及counts保持不变。本段仅保留历史意义，ceiling红端约定不再适用于当前classic；1.19.1改用独立未平滑nearest-count分级，不保证最高计数必为红色。50级HSV 240°→0° LUT保留，其他palette和图型不变；颜色仍依赖各population及绘图范围，不能作跨图绝对密度比较。
- **限定工具栏与整板预算（1.16批准约定）**：仅`single/dual/quad`中`#gate-tools`独占一行；图形选项、自动填图/同步切样本及高亮/追踪、计时/重置在放得下时共用另一行，窄屏自然换行，不为隐藏控件预留空间、不缩小字体。其他布局保持原样。按真实测得的header、工具栏、导航、间距及可用视口计算整板预算，自动利用节省出的额外空间；single/dual/quad维持相同整板总高，quad两行共同分配该高度，不预设额外固定扣高。

以下1.15功能和验证数字均为历史记录，不构成1.16通过结论。

1.15.0平移四象限与紧凑标题栏专项验证已执行，结果见[1.15验证记录](references/workbench115-validation.md)；产品源码已冻结，release_final已构建并核对资产/语法，full02完整回归exit 0：609 collected、608 passed、1 skipped、0 failed，517.47s，尚未发布。1.14实际证据保留于[1.14验证记录](references/workbench114-validation.md)，不推定为1.15通过。

本地读取 FCS 与 FlowJo WSP，让 AI 直接讨论流式事件数据并执行可重复的批量分析。不建立全局目录索引，不修改原始数据。

1.13批准功能已实现，但终版未发布、完整验收未确认；历史运行为526 passed、1 failed、1 skipped，已知失败涉及group-drag fixture，不作为产品通过结论。[1.13记录](references/workbench113-validation.md)及更早记录保持原样、仅覆盖各自版本。多图导航、点图配色、父显示分支、高亮互斥、补偿快速预览、共同UMAP、独立subset分支与Python/WSP接口继续保留；embeddingGates v2及旧v1读取、merge v2等容器版本号保留，1.15显式新几何类型的扩展与读取器限制见下文。

完整使用约定见 [SKILL.md](SKILL.md)；机器参考见 [references/instruments.md](references/instruments.md)；方案字段和 API 见 [references/analysis-plan.md](references/analysis-plan.md)；自包含离线 HTML 工作台见 [references/html-workbench.md](references/html-workbench.md)。

## 既有功能

- FCS 元数据/事件读取、按实际通道与 panel 精确匹配、四机器光路参考。
- 显式补偿及数据状态、Logicle/Hyperlog/FlowJo biex/asinh/linear/log10；无效参数与非有限值保护。
- 多级矩形、多边形、椭圆、Boolean、一维范围门、四象限；Python 分析用原始全事件计数与强度统计。
- 批处理、共享bins叠图、散点/密度图、全量直方图、阈值建议与敏感性分析、探索圈门建议。
- 原 `view` 本机交互服务：框选/套索、精确边界、JSON 修改、保存方案、全量批量运行。
- `html` 自包含离线工作台：事件/资源全内嵌、无CDN/上传；独立分组、同源逻辑副本、删除/撤销及恢复；最多36个可编辑面板，支持普通FCS、共同UMAP的样本投影和UMAP圈选事件的通道分析分支。当前组补偿保留百分数精度、有符号热图、全逻辑行的焦点快速预览与原生单染选择；补偿状态由已提交plan显示在组名旁，通道标签由各自plan/snapshot格式化。组级UMAP共用高维标准化/k-means++/坐标及marker色标。合并分析共享同组/群体/方案，子集输入还须共享分支；绘图模式与X/Y可手动设置，不要求匹配已保存视图。浏览器严格全量导入FCS，另存HTML保留事件和分析状态。常规门使用全部适用内嵌事件；UMAP及通道分支只涵盖本次run子集。
- `workspace-analyze` 对导出的全部分组与逻辑副本按各自组 plan 逐 entry 复算原 FCS 全事件，校验来源 SHA256、拒绝歧义定位，保存逐 entry 来源与方案指纹。副本不是新增生物学重复，不自动做组间检验。
- WSP 原门树/补偿/变换导入、缺失/同名样本检查、全量重算、逐门原count对比、门内强度与离线门图；提取策略后编程编辑。
- PCA、k-means、可选 UMAP、指定门与通道事件 CSV 导出、安全 ZIP 提取。
- 每次独立输出、SHA256与方案/软件版本留档、不覆盖已有运行、错误明细。

## 快速开始

首次缺少环境时运行 `pwsh -File scripts/setup.ps1` 安装核心依赖；可选 Python UMAP 才加 `-Optional`。环境可用后，给出 FCS 路径默认直接生成离线工作台：

```powershell
$skill = Join-Path $HOME '.agents/skills/facs-analysis'
$py = Join-Path $skill '.venv/Scripts/python.exe'
& $py -I -B "$skill/scripts/facs.py" html '<FCS或兼容目录>' --out '<任务目录>/report.html' --compensation none --max-events 100000 --title '流式分析工作台'
# 有已确认方案时沿用它，不附加 --compensation none
& $py -I -B "$skill/scripts/facs.py" html '<FCS或兼容目录>' --plan '<方案.json>' --out '<任务目录>/report_with_plan.html'
```

无 plan 时由代码读取实际 PnN/PnS、按 PnR 配置荧光 Logicle 并选择初始坐标轴，不要求先确定机器或由 LLM 手写 plan。doctor/inspect/机器参考只在诊断或具体解释需要时使用。默认不补偿，有 SPILL 未启用则提示；已确认内嵌补偿可显式指定 embedded。交付先核对样本数、内嵌/原始事件数及失败/warning；具体圈门、对照阈值和正式全事件统计继续按问题执行。

## 单文件 HTML 工作台

1.15.0历史新增约定如下，接口及证据边界见[工作台参考](references/html-workbench.md)与[分析方案](references/analysis-plan.md)。

- **平移四象限**：普通FCS、通道subset、UMAP及合并二维视图新建`type:'quadrant'`门。选中后，`xTop/xBottom`对应上/下竖臂的水平移动，`yLeft/yRight`对应左/右横臂的竖直移动；拖中心同时平移四阈值。中央连接段与边界归属采用确定性规则，四个sector恰好分割父群体的有限X/Y事件；非有限事件不进入sector，但仍保留在既有父门/输入分母。
- **保存与兼容**：普通/UMAP门有两通道`dimensions`，合并沿用当前scope轴；科学几何保存`quadrant:{version:1,xTop,xBottom,yLeft,yRight,sector}`，sector为`--/+-/-+/++`。`ui_group:{id,type:'quadrant',version:1}`仅联动当前实际存在的成员，不生成缺失门。schema-1扩展了显式新类型，旧读取器应拒绝不支持的`quadrant`；版本号沿用不代表旧版可以正确执行新几何。Python普通组plan与workspace全事件复算使用同一分区规则，UMAP/subset/合并仍受各自保存与输入范围限制。
- **迁移与交互**：旧普通联动矩形仅在首次显式拖动且元数据/几何一致时升级，保留稳定IDs、children及引用；被动恢复不升级。旧UMAP/合并矩形不自动分组。Delete逐门删除，兄弟sector不连带删除或再生；完成一次拖动只记一个undo，取消恢复拖前快照，上下文变化使未提交手势失效。共享`FacsQuadrant`与Python `quadrant_geometry`供分类、命中及绘图使用，renderer裁剪只影响显示，offscale事件判门/分母不变。
- **紧凑标题栏**：桌面自然内容高度目标约64 CSS px，粗指针控件目标44 CSS px；标题21px、副标题13px，响应式标题18px。不设强制定高，保留换行与可访问控件。仅标题栏预览（1.14 runtime＋1.15 CSS）在1280×720测得header高64px、标题21px/副标题13px、按钮高36px；宽850px时header高64px、标题18px且中部信息隐藏，宽390px时自然高102.49px、标题18px。终版release_final在1280×720另测得相同64/21/13/36px且无header溢出；390×844、DPR1时header102.4921875px、标题18px、设置/导出14px，文档宽375<390且导出按钮展开后无裁切。终版850×720、DPR1合成任务条DOM布局检查：header从64px自然增至135.9921875px，任务条360×69.5px，36px按钮均在header内且无横向溢出；未执行UMAP计算。粗指针44px仅经CSS结构核对，未做浏览器媒体模拟。

1.14线条配色、计数显示、合并界面和出版导出继续保留，历史证据见[1.14验证记录](references/workbench114-validation.md)。

- **线条配色**：等高线/直方图使用`linePalette:'auto'|'blue'|'teal'|'purple'|'orange'|'gray'`；旧记录缺失按auto读取，所有适用面板/视图、组view与subset branch.view及完整HTML保留显式值，不改稳定ID、数值或门几何。
- **计数显示**：样本选择条14 CSS px；群体badge显示N、比例与分母scope，batch显示可见直接子门的N/比例，空分母null，抽样/子集范围如实标明。
- **合并界面**：左侧方形绘图区、右侧输入/工具栏；共享输入及手动模式/X/Y控件替代视图选择器，直方图Y=null；变换参数、精确JSON和详细结果可展开，默认采用中性配色。
- **局部门选择**：合并画布可选择当前有效scope内的门；Delete仅删该显式目标，空白清除目标，过期或无选择不删门。
- **出版导出**：合并SVG/PNG保留方形绘图核心，可选所选门比例图例及同快照CSV；导出同时冻结图形选项、标签与数据，分母仍为各行输入N、包含非有限事件。
- **兼容**：merge v2及其同组/群体/分支、至少两个不同有效entries限制不变；旧1.13共享层、ROOT稳定显示、UMAP绘制、焦点删除、树交互和整板等高行为继续保留。

空活动面板、Add容量限制、精确cluster子集、prepared run行计算、UMAP关窗继续及三区工具栏继续保留；旧证据见[1.11历史验证](references/workbench111-validation.md)。

以下四项既有行为保留；[1.10历史验证](references/workbench110-validation.md)不作为1.15验收结论。

- **进入群体自动填空位**：全局 `state.ui.autoFillSubplots=false` 默认关闭，只在多图显示选项。开启后，仅显式向前进入不同群体时，保留父图的配置/UI，将子群体放入当前可见的空子图并激活。按实际视觉位置**先列后行**取空位，排除P1和当前活动格；不扩布局、不覆盖已有图、不使用隐藏格。无可用空位时整次进入为no-op，群体、选中、历史及分支均不提交。建门、仅选择/统计、返回/面包屑、同群体换视图不触发。UMAP进入通道subset时，分支建立/复用与填图须原子提交；无空位不新建分支。
- **同步切换样本**：全局 `state.ui.syncSampleSwitch=false` 默认关闭。开启后，只匹配切换前可见且与发起图**同groupId、同逻辑entryId**的面板，将它们一次切到同一个目标entry；逐图按身份、来源及run成员预检，任一失败整批不提交。不同逻辑副本即使同source也不跟随，其他样本、其他组和隐藏格不变；显式跨组选择只改变发起图。面板按钮/下拉、键盘和左侧同组切换共用此行为。
- **轴标题与导航**：标题使用实际绘制字体的像素测量与可用画布边界，有空间显示全称，放不下才缩字/省略，完整标签保留在提示/元数据。样本前后按钮为40 CSS px、粗指针为46 CSS px，位置计数14px；窄屏可换行。1.14曾检查1440×900合并布局及390×844终版窄屏；具体尺寸和边界见[1.14历史验证](references/workbench114-validation.md)，不作为1.15实测。
- **稀疏点与独立配色**：点图按有限父群体事件数调整alpha/直径，稀疏点更清楚；`dotPalette`可选`blue/teal/purple/orange/gray`，与密度`colormap`及等高线/直方图`linePalette`独立。配色入口按图型显示对应选项，UMAP保持保存的marker/cluster颜色。Canvas、fallback和SVG图像嵌入须共用样式，不改数值、范围、事件位置、mask或分母。

两项开关存全局UI，不进入组plan或组view；完整HTML与undo/redo保留它们。`dotPalette`按图/视图保存，旧缺失读取为blue；`linePalette`旧缺失读取为auto，不强制补写。显式值随面板/currentView、gateViews/views/populationViews、组view、subset branch.view及HTML/undo/redo保留，不因配色改变既有显示ID或父显示关联。软件版本为1.19.0；embeddingGates v2及v1读取、core schema-1、workspace-1、plotBoard v2、populationViews v1、组UMAP v2、embeddingAttachments/subset v1和merge v2保留版本号，同时显式扩展`type:'quadrant'`及其version-1 spec；旧类型读取不变，旧读取器拒绝不支持的新类型，不能把schema号相同称为新几何可向后执行。

```powershell
$skill = Join-Path $HOME '.agents/skills/facs-analysis'
$py = Join-Path $skill '.venv/Scripts/python.exe'
# 明确不补偿；若已确认应使用 FCS 内嵌矩阵，改为 --compensation embedded
& $py -I "$skill/scripts/facs.py" html '<FCS或兼容批次目录>' --out '<任务目录>/report.html' --compensation none --max-events 100000 --seed 42 --title '流式分析工作台'
# 保留已有方案的补偿和变换；0 表示全量内嵌
& $py -I "$skill/scripts/facs.py" html '<FCS或兼容批次目录>' --plan '<方案.json>' --out '<任务目录>/report_full.html' --max-events 0
```

没 plan 时默认补偿 `none`，有 SPILL 也不自动启用并给 warning。CLI支持 `none`/`embedded`，plan可带显式矩阵；页面支持 `none`/`embedded`/`custom`，通过**两位小数百分数单元格**编辑；矩阵全部行纵向展开，纵向滚动由外层对话框承担，矩阵内仅保留横向滚动。输入 `1.23` 表示1.23%，编辑值除以100保存；未修改格保留原完整系数，显示/聚焦/失焦不舍入，空白或未完成数字不补0。可用方向键、Enter/Shift+Enter跨格及Esc撤回本格编辑。本地矩阵文件和plan仍使用系数（0.01=1%）、唯一精确实际PnN，保存S并按 `comp=raw @ inv(S)` 应用。编辑内嵌来源矩阵形成独立custom草稿，原元数据不变；柔和热图以青绿/淡紫区分正负，对角线中性，色深不改数值。

补偿概览始终覆盖**当前组全部逻辑样本行**，不受左侧筛选影响。有矩阵时默认以所选单元格的行sourcePnN为X，Y覆盖各来源全部可用荧光PnN并集的其余通道，所选列target优先显示；不限于矩阵detectors。点击/键盘聚焦只改预览选择，不改系数、provenance或undo；同一行换列只重排/标记已有pair。“全部通道对”切回当前/候选detectors并集的全部无序对，none对none展示全部可用荧光通道；无矩阵可聚焦时保留此all视图，一个通道用直方图。**all切换仍使用快速抽样，页面不再默认全事件精确概览**；无焦点/无`preview`参数的旧模块与Worker协议分别保留all-pairs/全内嵌精确计算兼容。

页面固定每个物理source最多3000个内嵌事件、seed=42；先在raw内嵌索引上确定性reservoir抽样，再将同一索引的全部raw列送原精确 `comp = raw @ inv(S)` 与变换，不先补偿全量再抽显示点。两侧共用该抽样的root有限交集；纳入/排除、median、extents与范围外计数均只指抽样K，同时列内嵌N与原始total，不能推成完整来源的非有限数或median。焦点/上下文变化时汇总全部物理source的抽样extents并冻结每列前后共享范围；改候选系数保留范围和上次有效图并标pending，显式“重新适配预览范围”才重拟合。可见区/overscan按48 bins、放大128 bins显示，不新增事件或改门。每controller最多一个数值请求在途及一个最新待处理代次；独立有界raw抽样缓存和当前态数值缓存避免暖源反复落入普通完整来源LRU（1.21起≤64份、192 MiB软预算），冷源仍可能先解压完整内嵌块，预算淘汰或过大不缓存会再次变冷，不承诺固定耗时。

草稿不写方案；显式“应用至当前组”仍对每个物理source的全部适用内嵌事件精确验证，全部通过才一次提交。普通view/summary及单染control-data也不使用该3000抽样；Python原FCS全量复算不变。已有门几何保留并需复核，`already_compensated`只允许none；切组/plan/来源变化、关闭/取消或过期校验不得提交旧结果。

单染候选使用**显式阳/阴门控中位数差法**。对照组、目标实际PnN用原生下拉/多选选择，无需detectors JSON；逐主PnN选择阳性来源/门和可信阴性来源/门。只读未补偿、采集预处理后的raw线性值，允许合适管内阴性。每目标检测器须完整对照行；默认每群至少100事件、稳健分离≥3、cond∞≤10⁶，均为工程保护值，不是实验合格证明。同source阳阴不得重叠；已知采集设置冲突阻止候选，缺元数据需依据采集记录复核。非有限值、弱分离或缺行失败，不自动清洗/分群，不截负系数或补单位行。审阅后将候选送入custom百分数草稿，再显式Apply；生成结果保留 `gated-median-difference-v1` provenance，后续改格用 `manual-edit-v1` 保留派生链和原值/新值。此实现不含AutoSpill、SSM或光谱解混，不证明跨批适用。完整公式、限制与provenance见 [工作台参考](references/html-workbench.md)。

`--plan` 保留既有补偿/变换，冲突 flag 报错。无 plan 时非 FSC/SSC/Time 通道默认 Logicle，不自动加生物门；HTML 仅支持 linear/log10/asinh/logicle，遇 hyperlog/biex 明确拒绝，原 Python 分析支持不变。

CLI 打包默认每样本100000内嵌事件，`--max-events 0` 全量；固定 seed 抽样后保持原事件顺序。每列与 float64 完全无损往返才用 f4，否则 f8，小端连续字节 gzip/base64 内嵌。SHA256、软件版本、抽样量、warnings/failures 随报告保存；原 FCS 只读、输出不覆盖。不兼容样本明确失败；部分失败退出2，全失败不生成有效报告。

页面“导入 FCS”或文件/文件夹拖入目前**只导入全量**：FCS2.0/3.0/3.1 单 list-mode、I无符号8/16/32位（可混合）、F32或D64；小端 `$BYTEORD=1,2`/`1,2,3,4`，大端 `2,1`/`4,3,2,1`。必需关键字、位宽、偏移和长度严格校验；不猜格式，不支持多数据集、ASCII、bit-packed、补充 TEXT 或压缩包。采集预处理遵循 FlowIO/FlowKit raw 规则，不自动补偿。默认导入预算1024 MiB（1 GiB），按文件字节＋两份 float64 raw 工作集估算并检查批次；超限拒绝，无导入抽样开关，也不保证整个标签页峰值内存。

默认新建独立组/none；拖到已有组先校验 panel、PnS/PnR、通道、补偿/变换与门，全部暂存验证、用户确认及 Worker 注册 ACK 后一次提交。来源记录 name/SHA256/size/relativePath/representation，path可为空；同 SHA同表示跳过，原子集与新全量表示不互相覆盖。新事件只追加，撤销移除逻辑条目并保留事件供 redo。另存 HTML 包含更新 meta、所有原有/新增事件块及 state；全量复算对无路径来源用 `--fcs-root` 按 SHA256 找原 FCS。

HTML 提供伪彩密度、等高线、点图和直方图。组名用浅蓝色区分，摘要元数据与名称紧凑同排，窄时换行且保留名称/字体可读性，不固定占高第二行；旁边补偿badge只反映该组已提交plan：embedded/custom为已补偿，already_compensated为数据已补偿；none即使含SPILL也不显示已补偿，未应用草稿不改badge。顶部按钮始终仅写“补偿设置”，状态与未启用矩阵的warning保留在title、aria-description和对话框，`refreshStatus`仍检查上下文是否失效。分组可折叠，点击组名原位改名，Enter/失焦保存、Esc取消，兼容输入法组合；不常驻“改组名”按钮。样本专用 grip 拖到目标组：拖已选 entry 时全部选中项一起移动（可跨来源组），拖未选 entry 只移动该项，统一使用目标组方案；组 grip 可上下排序。**同组共享可编辑 plan/门树，各组相互独立**；移动不是复制，不改原 FCS。batch 检查和统计表针对当前组。

样本列表普通单击单选，Ctrl/Meta+单击切换选中状态，Shift+单击按当前可见顺序选择连续范围，Ctrl/Meta+Shift+单击把范围并入已有选择；被筛除或仍折叠不可见的样本不新加入范围。多选集合与 active 分析样本分开，当前显示样本不必在集合中；选中数以14 CSS px紧凑计数条显示，原数据份数与逻辑分析条目数另行区分，“复制所选”只复制选中项，空选择时禁用。单条行的复制/设置按钮在桌面 hover 或键盘 focus 时出现，触屏仍可操作；Ctrl/Shift 提示不常驻，保留 sr-only 无障碍描述。

批量复制将同一来源组的选中样本一起放入同一个新独立组；跨来源组则分别新建组并克隆各自原 plan/视图，不套用当前 active 组方案。单条复制也默认新建独立组。所有 copy 复用原 source 和事件，不复制原 FCS，不算生物学重复；不同策略通过独立组表达，不做 per-entry override。

“删除所选”只删除逻辑 entry，可撤销/重做，保留原 FCS 和 HTML 内嵌 source/事件。全部删除后显示空工作区，可撤销，或从内嵌来源恢复分析样本；恢复来源不会重建已删副本的全部历史组别关系。

组名旁的弱化删除按钮用于删除整个分组：空组直接删除；有样本时显示该组全部逻辑条目数，明确确认“删除分组及样本”后才移除组和这些条目，不受当前筛选或多选影响。原FCS、source和内嵌事件块保留，整次操作可撤销/重做。删除最后一组后显示空工作区，内部空恢复组暂时隐藏；恢复内嵌来源或新增实际分组后重新显示可用分组。要恢复已删组的原方案和条目关系，用撤销或此前保存的HTML。

布局使用原生 `select`，依次为 `single`、`dual`（双图，两等宽列一行；可见面板2、子图slot 1）、`focus`（左1大图跨两行＋右2小图）、`single`；`dual`、`focus` 仍在代码中但菜单隐藏；`quad/nine/twelve/twenty/thirty-six`（等大4/9/12/20/36格）。single/dual/quad按实际可用视口保持整板总高相同，quad两行纳入总高；header按内容排布，focus/dual 隐藏但仍可读取；quad/nine/twelve/twenty/thirty-six及窄屏可读fallback保留。支持customizable select的浏览器显示内嵌SVG布局图标，其余保留原生文字下拉及键盘行为。每格可就地激活编辑，共享画布/工具栏跟随；single隐藏活动强调。全局 `state.ui.plotBoard` 仍为version:2、最多36个稳定id面板，配置区分 `kind:'fcs'|'umap'|'subset'`；UMAP格保存run及所选entry/source/group，不复制或重跑降维，subset格保存独立branchId/runId和普通通道视图。普通FCS格可明确选择其他组；UMAP/subset样本循环限定该run已声明且仍在原组的成员，并参与搜索筛选。排序抓柄、仅清空/放入当前图的菜单、菜单外轻关闭、可见空位容量反馈保留；缩小布局保留隐藏配置，失效身份明确提示。

下述“组plan/组view”指普通FCS上下文；UMAP通道subset复用这些工具，但写独立branch.plan/view且受subset root限制。“手绘”（F）一笔闭合 polygon，按2 CSS px采点、RDP 1.5 px简化，最多2048轨迹点，无效轨迹取消。“追踪”（T）创建真实 `tracking:true` polygon，几何写组plan或当前branch.plan；选择/开关写面板UI，保留组view兼容字段。“高亮所选”backgate与trackingEnabled互斥，启用一个关闭另一个，两者可以都关，关闭一个不自动开另一个。旧state先验证trackingGate：双true且追踪有效则追踪优先，无效追踪关闭并保留原backgate；恢复不自动换追踪门，明确开启时才可选有效保存门/首个真实tracking:true门，无门报错。历史tracking:true门不因几何类型或升级隐藏、删除。返回祖先/root或换轴后按同source内嵌索引高亮，不自动认cell type、不存事件IDs、不声称跨FCS追踪。“排除”（N）圈出 B，保留当前活动群体 `E=P & ~B`：隐藏辅助 polygon＋可见 Boolean NOT，UI 过滤辅助，标签/count/%指向圈外 E；配对编辑、删除与撤销。旧 Boolean/NOT 及下游数据仍读取、计算、保存，旧创建按钮已替换。工具栏“数值”保留精确建门；象限/二分预览、椭圆控制柄、快捷改名、白柄优先命中及工具保持行为保留。

普通主卡与附加卡的缩略图都显示**卡片自身population的事件mask**，沿用各自保存的轴/范围/图型；1.19批准约定为叠加自身兼容边界与匹配轴的直接子门边界（含quadrant），父卡同一quadrant组只绘一次，叶卡保留自身矩形或自身sector轮廓，屏幕与导出一致。进入活动面板仍恢复相应定义/附加视图；保存的gateViews描述创建视图，不要求预览父群体。附加视图与主卡同群体、同深度、同mask/count/分母，不增加门或重复。`populationViews`保留稳定显示id、完整轴/范围/图型快照与`gateParentView`创建父显示关联。返回上级优先恢复面板有效完整返回历史；无可用历史时回退该子门创建父显示，再回退主视图，创建父显示不能覆盖有效用户历史。`activeViewId`必须与恢复后的实际轴/范围/图型签名一致，换轴后不沿用不匹配id，也不拿另一同population视图覆盖该分支。生物学`gate.parent`、判门和分母不变，同父换轴建门仍为兄弟。首次未使用ROOT主视图与其他population同样原位更新并保留ID，已有分支及UMAP依赖保护旧快照。**root及实际使用的root视图在depth 0显示真实“全部事件”预览卡**，取该来源全部内嵌事件；普通子门由root卡连出。标题区可保留紧凑root导航，但不能替代root卡。此语义取代1.6的父群体主卡预览与compact-only root。返回历史和activeViewId仍按面板保存；旧门缺记录标明derived。右侧列表按`parentDisplayId`排列显示分支并用虚线缩进，同population的不同视图用轴标区分；这不增加生物学层级。single单击进入，多图单击只切统计选择（活动图位为空白时也只在统计区显示该群体在活动样本上的结果，不改变任何图的群体/坐标）；多图双击不再导航，拖入图位、门树卡片或“进入群体”按钮才加载图像。普通面板和subset分支各保留自身历史与视图上下文。

底部完整分支树保留折叠、高亮、适应/聚焦；普通滚轮按归一化单位围绕指针缩放10%–250%，空白左键及方向键内部平移，无可见滚动条。缩略图与标题使用同一捕获配置拖图，实际拖动后抑制导航。树预览采用 **242×232 CSS px**画布、方形绘图区与独立刻度/轴字体，缩放时只调整字体可读性，不改坐标、mask或门几何；普通门、root与UMAP卡共用预览约定。root是真实预览卡，`+N`排除辅助门；UMAP按当前样本投影显示同一run。图内轴设置、异步表格/导出快照、过期校验及撤销前取消未提交拖动保留。统计表只有 `% 指定分母`读取分母选择；Median/Mean/CV/分位数等忽略残留分母，count及%parent/%total各用自己的固定含义。

对话框通过 `FacsDialogs.enhance` 支持拖动**完整标题栏及顶部空白/上边中部**，边/角缩放、视口/最小尺寸限制与复位继续保留；上边中部用于拖动，侧边与各角仍可缩放。标题和原控件保留，关闭/重置等按钮进入正常flex排版的action group，窄屏可换行，输入/选择/可选文本不充当拖柄。标题聚焦后Alt+方向键移动、Alt+Shift+方向键缩放、Alt+Home复位。保留原生dialog与 `closedby="any"` 渐进增强，背景须在矩形外按下并松开；Escape/背景走owner回调，补偿丢弃草稿、导入取消暂存、UMAP关窗口但任务继续。UMAP与补偿概览由各owner按尺寸/DPR重绘。

物理通道统一显示`PnS (PnN)`，PnS空/同名则PnN；有效补偿的comp/transformed显示加一次`comp-`，包含FSC/SSC/Time，前缀表示上下文状态，不表示每个轴都参与矩阵。uncompensated raw不加，already_compensated的raw仍加；UMAP1/2及count/density纵轴不加。普通/非活动面板、树、batch、补偿前后、merge与导出取各自plan或完成快照，已保存UMAP marker/CSV依启动plan格式化，不随active组改变。实际PnN、plan/detectors/轴选择值及计数不改；异步图像导出冻结本次标签与数据上下文。

群体badge显示N、比例及分母scope；batch标注当前可见直接子门N/比例，按普通父门/root或UMAP/subset实际范围计算，空分母null。普通门和强度统计使用全部适用内嵌事件，被抽样时不能当作原始全量计数。默认强度为 raw/comp，非 transformed 显示坐标；空群体、无效分母等用 `null`，不补假0。显示 min/max 不影响判门；已有 transformed 门所用变换受保护，需先移除相关门再改。Logicle `W=0` 近零解析值可能与本地 FlowUtils 的迭代失败哨兵不同，不笼统承诺 bit-identical。

工具栏或群体入口的“UMAP分析”对**当前组全部逻辑entries**启动一次共同运行，不受左侧筛选/多选限制。默认输入为当前群体/root及非FSC/SSC/Time候选实际PnN、启动组方案的transformed空间；按物理source去重，副本不重复加入高维行。各source先判同一输入门并排除所选通道非有限值，再按固定seed平衡分配**总cap=3000，UI可设200–20000**；小source用尽后余额分给其余source，不是每样本3000，也不要求每个source至少200。逐来源父门/有限/排除/纳入数留档，空输入仍保留来源身份。UMAP使用内嵌umap-js **1.4.0**；全组run rows共同拟合z-score（默认开）、固定K高维k-means++＋Lloyd与二维UMAP，聚类不使用二维距离。默认neighbors=15、minDist=.1、epochs=200、seed=42、K=10；neighbors及K不足明确拒绝，不自动缩小。

1.11参数校验并接受任务后设置窗口**保持打开**，显示来自实际任务的准备/标准化/聚类/邻接图/优化进度；页面header任务条继续反映同一任务。关闭窗口、Escape/点背景或切样本/组不取消；重开恢复同一运行状态，显式取消独立终止计算，未完成结果不保存。完成归属启动上下文，不另弹新窗口；已打开窗口和任务条反映完成/失败，附件入口可主动查看结果。详细结果dialog支持cluster/保存marker/sample/group上色、所选统计与CSV/JSON/PNG；marker中位数取保存的启动transformed值（z-score前），普通panel/single只取轻量选择计数，不替代普通raw/comp强度统计。

新run为 `version:2, scope:'group'`：`sources`保存去重物理来源及SHA/事件表示，`entries`保存逻辑成员，逐行 `eventSources/eventIndices/coordinates/markerValues/clustering.assignments`严格对齐。身份是 **`(eventSources[i],eventIndices[i])`**；不同source相同内嵌索引合法，重复身份对拒绝，代表性sourceId不能重建全组身份。保存通道标签为PnS（PnN），PnS为空或同名时用PnN。样本面板、树卡与“批量检查”只投影该source进入同一次run的行，沿用全组坐标范围、marker色标及cluster标签，不分别重跑UMAP或标准化。未参与该run的新增/移入成员标“本次未计算”。旧v1仍按固定source读取，不升级伪造多来源成员；来源缺失或旧run缺representation仅查看保存结果，来源冲突拒绝；启动普通组plan变化标历史，不重算坐标。

UMAP面板复用外层普通工具栏和右侧群体列表，画布不常驻大套按钮、图例与统计表，也不在多图中拦截滚轮缩放。矩形、多边形/手绘、椭圆、排除/象限及数值编辑形成run-local几何，存 `state.embeddingGates[runId]`；局部门模型保留嵌套parent、只描述run内事件，不把UMAP轴写进普通plan。**选门后“进入群体”或双击进入普通通道的subset分析分支**，可换FSC/SSC/荧光轴并继续普通圈门、统计、批量检查；不是只放大UMAP点云。`state.subsetAnalyses`为同一run/gate/group复用独立plan/view，分支以逐source验证后的内嵌mask为root，分母不扩展到全部原FCS；分支门/变换不改普通组plan或其他分支。修改UMAP边界后重新计算root mask并隔离缓存。全组/投影比例须区分：整组局部门以run/本地父门为分母，样本卡以该source的run/本地父门为分母，通道分支的%total以该source的subset root为分母；空分母为null。

“合并分析”保留 **merge v2**：共享groupId、populationId与有效plan，subset再共享branchId/runId及分支plan；至少2个不同有效entries，全部行必须有效。左侧方形绘图区、右侧共享输入及手动模式/X/Y控件，无view selector；初始化继承普通通道上下文，X/Y取全部行精确PnN交集，直方图Y=null。viewId/viewSignature保留兼容，手动显示更新view/signature并清空viewId，不要求匹配已保存视图。变换参数、精确JSON和详细结果可展开，默认中性配色。局部门保持平级，画布选择/Delete/空白清除只作用当前有效scope；不改普通组/分支门。count仅计有限显示坐标，比例分母仍为每行全部输入N、包含非有限事件，裁窗/绘点抽样不改统计。既有兼容校验、unknown提示、v1 legacy/needsReview及跨组/群体/分支限制保留。出版SVG/PNG保持方形绘图核心，可选所选门比例图例和同快照CSV；导出共同冻结图形选项、标签与完成数据。逻辑副本仍不增加生物学重复。

另存HTML保留更新meta、全部原有/新增事件块、组/逻辑副本、普通组plan和同群体视图、version-2的fcs/umap/subset面板、共同UMAP sources/entries/eventSources及坐标/marker/聚类、`embeddingGates`、`embeddingAttachments`、`subsetAnalyses`与merge-v2状态。当前组plan/workspace仅供普通组门在原FCS全量复算，**不承载UMAP圈选root mask、通道分支或合并局部门复算**；从UMAP/subset上下文导出plan仍是普通组方案并附提示，不能脱离subset上下文套到全部原FCS。`html_ui`附带显示字段不构成局部分析保存协议。UMAP活动面板SVG内嵌PNG栅格；普通FCS和合并图分别有自己的图像导出。undo/redo/localStorage不是文件保存。完整规则见 [工作台参考](references/html-workbench.md)。

## 全部分组全量复算

```powershell
& $py -I "$skill/scripts/facs.py" workspace-analyze --workspace '<任务目录>/exported_workspace.json' --out '<任务目录>/full_workspace_run'
# 原路径缺失或浏览器来源 path 为空时，在明确 root 内按 SHA256 定位
& $py -I "$skill/scripts/facs.py" workspace-analyze --workspace '<任务目录>/exported_workspace.json' --fcs-root '<相关FCS目录>' --out '<任务目录>/relocated_workspace_run'
```

输入为 `format: facs-workspace-1, version: 1` bundle，含 `groups:[{id,name,plan}]` 与逻辑 entries 的 `id/sourceId/name/groupId/source`；各组 plan 使用 core schema_version=1。source 必须有64位 SHA256，path可为本地路径或浏览器导入的空字符串；省略 path 时须有 name 来源记录，可保留 size/relativePath/representation。重复ID、缺组/有效SHA、无效plan和未知format/version拒绝，bundle不能冒充单个 `--plan`。每entry使用所属组plan，同源副本可用不同策略。

优先检查本地 `source.path` 和 SHA256，相对路径基于 bundle 文件目录；路径缺失或为空时在显式 `--fcs-root` 内递归按 SHA256 定位，不靠文件名/relativePath猜测、不全盘扫描、不下载 HTTP/URI。现有路径 SHA 不符即失败；root 中同 hash 对应多路径也失败，不任选。原 FCS 只读，分析前后检查指纹。输出目录须新建或为空，包含 workspace.json、summary.csv、statistics.csv、failures.json、manifest.json 及按 entry ID 哈希隔离的 samples 结果。CSV 带 group_id/group/name/entry_id/source_id 和 core 指标；manifest 保存来源 SHA/前后指纹、软件版本、各组 plan hash、requested/success/failure 数和 `all_events_for_statistics=true`，明确副本不独立、不做组检验。退出码 **0 全成功、2 有 entry 失败（含全失败）、1 命令错误**。先审阅 failures 和 manifest，再解释结果。

## 当前边界

WSP 不含 FCS 事件，需要相关原始文件。导入的 FlowJo 椭圆门由 FlowKit 近似为多边形，计数可能与原记录不同，必须看差异表。FlowJo biex/WSP log 策略当前不强行导出GatingML；不承诺WSP无损写回。`view` 与 `html` 编辑的是本工具 JSON 门，复杂 WSP 策略仍通过 FlowKit 对象修改。原 `view` 不支持鼠标拖动已有顶点，可JSON修改或删门重建；新 HTML 工作台提供拖点编辑。

HTML 不直接编辑 WSP，不提供 per-entry 门override、AutoSpill、SSM、光谱解混或组间统计检验。同一原样本采用不同策略时复制到独立组编辑，不增加生物学重复；同群体附加视图也不增加门或独立重复。原WSP、Python显式补偿、PCA/k-means/可选UMAP、叠图等接口保留；圈门/降维/聚类的生物学解释仍依赖真实panel、对照与实验背景。1.14专项自动化、实际应用DOM/Worker和HTTP预览作为历史分别记录，不作1.15或跨环境通过声明。

程序入口 `python -I -B scripts/facs.py --help`。测试使用隔离环境，pytest的basetemp、缓存、日志定向任务目录；1.15实际专项结果已填[1.15验证](references/workbench115-validation.md)，各专项计数含包装/内部检查且不相加；full02为608 passed、1 skipped、0 failed，609 collected，517.47s；win32/Python 3.13.2/pytest 9.2.0，唯一跳过为test_workspace_batch.py在Windows创建符号链接的权限限制。1.14的HTTP局部门/手动轴/配色/窄屏与DOM保存恢复结果见[历史验证](references/workbench114-validation.md)；当时file双击与浏览器下载HTML重开未执行，不能互相推定。尚未向Gitea/团队发布。[1.13](references/workbench113-validation.md)及更早历史记录保持原样；共享skill不含真实FCS、真实报告、虚拟环境或本机绝对路径。
