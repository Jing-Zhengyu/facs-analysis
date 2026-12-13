# 1.14.0 验证记录

证据：主实现执行日志与browser_acceptance114.json；本记录区分专项、完整回归、HTTP浏览器及未执行项。
终版release_final已构建，资产嵌入/事件/干净初始状态核对通过；未向Gitea或团队发布。
完整回归full03：exit 0；收集547项，546 passed、1 skipped，436.66s；win32/Python 3.13.2/pytest 9.2.0；任务目录相对日志`logs/pytest_full03.log`。

| 已执行范围 | 实际结果 |
| --- | --- |
| A合并控制器/旧用例 | 新增14、旧51项通过 |
| B出版图形 | 23项通过 |
| C配色保存 | 18项通过 |
| D等高线/直方图渲染 | 12项通过 |
| E布局样式 | 11项通过 |
| F实际app DOM/Worker | 14项通过，含保存/恢复与冻结异步导出 |

full01为16 failed、528 passed、1 skipped，涉及缺MERGEFIGURE资产fixture及早期编辑；F已修复对应fixture。
full02由主实现为浏览器发现的可读性修正主动停止，不记为测试失败或通过。
HTTP preview02，1440×900：图框495×495、内部绘区399×399，右侧栏300px、details默认折叠。
实际矩形局部门两行n=6512/6375，各输入N=10000；Delete后局部门0、普通门仍0。
直方图模式Y=null（preview01）；preview02等高线auto+五色，选purple后colormap=classic、dotPalette=blue不变。
preview02选择条14px、按钮高32px；终版390×844图框325×325、client323×323、核心约227.48方形、侧栏下置。
终版刻度12px、轴标题14px；图例client/scroll均325、文档宽375<390，无横向溢出。
终版1280×720的single/dual/quad整板均高346px、顶317.59375/底663.59375；quad单页可见（board_height114.json）。
主代理读取实际SVG渲染的3张合成PNG：方形直方图、散点+比例、16长样本名；分词换行修正后无重叠/裁字。
视觉评审provider初次及一次重试不可用，以上为主代理图像审阅，不是独立视觉模型结论。
file://双击及浏览器下载HTML重开：当前接口不支持，未执行；DOM保存恢复不能替代这两项。

merge保持v2，共享组/群体/方案及subset branch/run；手动模式/X/Y不要求匹配保存viewId，直方图Y=null。
linePalette=auto/blue/teal/purple/orange/gray随各视图/组/分支保存、不改ID；局部门选择/Delete限定有效scope。
SVG/PNG方形核心、可选所选门比例图例与CSV；选项/标签/数据共同冻结，比例分母输入N包含非有限事件。
1.13历史526 passed、1 failed、1 skipped（group-drag fixture），终版未发布、完整验收未确认；历史记录未改。
数值/DOM、HTTP浏览器和原FCS全量结果各有范围，不能跨环境或版本推定通过。
