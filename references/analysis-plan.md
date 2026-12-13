# 分析方案 schema 1 与程序 API（1.15.0）

1.15显式扩展`type:'quadrant'`及version-1四阈值spec，`schema_version`仍为1；旧类型语义保持，旧读取器应拒绝不支持的新类型，不能把schema编号相同称为新几何可向后执行。共享几何与数值专项已执行：几何15项pytest、6561格点及972多边形用例的JS/Python核对，数值37项pytest（含7项Node）通过；计数按各专项原范围记录，不相加。full02完整回归exit 0：609 collected、608 passed、1 skipped、0 failed，517.47s；唯一跳过为Windows创建符号链接权限限制，详见[1.15验证记录](workbench115-validation.md)；[1.14验证记录](workbench114-validation.md)保留历史证据。

## 最小方案

```json
{"schema_version":1,"compensation":"none","panel":{},"transforms":{},"gates":[],"statistics":[],"plots":[],"seed":42,"data_state":"uncompensated"}
```

`compensation=none` 是显式默认，不能据此认定数据无需补偿。`machine` 可选，值为机器 profile ID。`name`、`notes` 可用于记录对照和决策；未使用字段不影响计算。

## Panel 与数据空间

```json
{"panel":{"GFP":"FITC-A","CD4":{"channel":"BV605-A"}}}
```

panel 别名直达实际 PnN，不能链式映射。匹配顺序：显式 panel 后精确 PnN，再唯一 PnS；不会按大小写/部分字符串/波段模糊匹配。`instrument_context` 给出机器参考与 CYT 冲突/不确定性，不自动重命名事件列。

- raw：FlowIO/FlowKit 采集预处理后的值（gain、amplification、timestep），不是未缩放字节。
- comp：对 raw 应用一次 spillover 矩阵。none 时就是 raw；already_compensated 时数值来源已补偿，由使用者负责明确来源。
- transformed：对 comp 应用下列逐通道显示变换，其他通道保持 comp 值。

```json
{"transforms":{
 "GFP":{"type":"logicle","T":262144,"W":0.5,"M":4.5,"A":0},
 "RFP":{"type":"asinh","cofactor":150},
 "ratio":{"type":"linear","scale":1,"offset":0}
}}
```

另支持 hyperlog (T/W/M/A)、biex (negative=0,width=-10,positive=4.41854,max_value=262144)、log10 (offset=1)。log10 对非正输入产生 NaN并在统计中计数；不自动 clip 成正值。不能把同一真实通道通过不同别名定义两次变换。

补偿对象存的是 spillover 矩阵而不是其逆：

```json
{"compensation":{"detectors":["FITC-A","PE-A"],"matrix":[[1,0.12],[0.03,1]]}}
```

读取 embedded 时使用 FCS SPILL/SPILLOVER 的 detector 顺序。补偿仅作用于列出的通道，使用 FlowKit Matrix 语义，合成 FCS 验证 observed=true@spill 的回算方向。非方阵、重复通道、奇异矩阵或已补偿状态再请求补偿会报错。

## 门

```json
{"gates":[
 {"id":"cells","parent":"root","type":"polygon","space":"raw","dimensions":[{"channel":"FSC-A"},{"channel":"SSC-A"}],"vertices":[[100,100],[1000,100],[1000,1000],[100,1000]]},
 {"id":"GFPpos","parent":"cells","type":"rectangle","space":"comp","dimensions":[{"channel":"GFP","min":1000}]},
 {"id":"not_GFPpos","parent":"cells","type":"boolean","space":"comp","operator":"not","refs":["GFPpos"]}
]}
```

例子坐标只是格式展示。父门/Boolean引用必须先出现，id 唯一且不能为 root。每个子门始终 AND 父门。Rectangle 可一维或多维；min<=value<max，缺 min/max 表示该侧无界。Polygon 两维 >=3个有限坐标；FlowUtils points_in_polygon 判断全事件。Ellipse 两维，`center:[x,y]`、`covariance:[[...],[...]]`、`distance_square` 对 Mahalanobis 平方距离划界。Boolean 支持 and/or/not (not 恰好一个 refs)。

既有 `quadrants` CLI 或 `proposals.add_quadrants` 继续生成四个矩形候选：负值上界不含阈值，正值下界含阈值，四门不重叠；不静默改写旧矩形。NaN 对范围/多边形/椭圆不属于门；Boolean not 必须结合父门理解。

### 平移四象限（1.15显式扩展）

HTML普通FCS及通道subset新建四象限采用`type:'quadrant'`；UMAP局部门使用同样的两通道dimensions/spec，合并二维局部门的轴仍取既有scope，不把局部几何混入普通plan。单个普通门示例（阈值仅示范）如下，完整四象限用四个不同ID/sector和相同四阈值：

```json
{"id":"q_pp","parent":"root","type":"quadrant","space":"comp",
 "dimensions":[{"channel":"FITC-A"},{"channel":"PE-A"}],
 "quadrant":{"version":1,"xTop":1000,"xBottom":900,"yLeft":500,"yRight":600,"sector":"++"},
 "ui_group":{"id":"q_link","type":"quadrant","version":1}}
```

- `dimensions`恰好两通道，顺序为X/Y；门按声明的raw/comp/transformed空间判定，不保存CSS像素或显示裁剪轮廓。科学spec为`quadrant:{version:1,xTop,xBottom,yLeft,yRight,sector}`，四阈值均有限，sector只取`--/+-/-+/++`。
- `xTop/xBottom`是上/下竖臂的X位置，只作水平移动；`yLeft/yRight`是左/右横臂的Y位置，只作竖直移动。中心将dx同时加至两X阈值、dy同时加至两Y阈值。中央连接段仅在`xTop>xBottom && yLeft<yRight`时选NE/SW接点，其余选NW/SE，连接段和边界使用有序半开分类，默认连接段归`++`，NE/SW连接段归`+-`，不以显示多边形闭合代替tie规则；初始十字仍以`x>=threshold`、`y>=threshold`归正侧。
- 四个sector均存在时恰好分割父群体中X/Y均有限的事件，互不重叠；NaN/±Inf不属于任何sector。`percent_parent`与`percent_total`继续使用既有父门/root分母，包含其中非有限事件，不改成有限子集；空分母null。有非有限事件时四sector比例之和可小于100%，删门后不会再生该sector。
- `ui_group:{id,type:'quadrant',version:1}`仅为UI联动当前实际存在且上下文一致的成员；科学求值只依赖各门spec与parent，不靠联动id推断成员。逐门Delete不删兄弟，名称/颜色仍独立；完成拖动一个undo，取消恢复拖前快照，过期group/plan/source/branch/run/scope不得提交。
- 旧普通联动矩形仅在首次显式拖动且元数据/几何一致时升级，保留IDs、children、parent与引用；被动加载不升级，缺失成员不补造。旧UMAP/合并矩形不自动分组，旧类型照原规则读取。

共享`FacsQuadrant`/CommonJS `quadrant.js`的`normalize/classify/compile/segments/polygon/move`与Python `quadrant_geometry`的`normalize_quadrant/classify_quadrant/quadrant_mask/quadrant_polygon`采用同一有限分类和tie规则。Python `analyze`及普通组`workspace-analyze`按显式新门复算原FCS全事件；独立subset仍需其root mask，UMAP/合并局部门不因此变成普通全FCS协议。renderer裁剪仅影响显示，offscale事件继续按未裁剪spec判门，分母不变。

schema-1扩展以显式新类型防止旧读取器把新几何误算成rectangle：未知`quadrant`应拒绝，不能只保留旧矩形外壳、忽略四阈值后继续执行。完整交互/保存范围见[工作台参考](html-workbench.md)。

## 统计与图

```json
{"statistics":[
 {"gate":"GFPpos","channel":"GFP","space":"comp","denominator":"cells"}
],"plots":[
 {"name":"GFP_RFP","type":"scatter","x":"GFP","y":"RFP","gate":"cells","space":"transformed","max_points":30000},
 {"name":"GFP_hist","type":"histogram","x":"GFP","gate":"cells","space":"transformed","bins":100,"density":false}
]}
```

statistics 缺省时对 root 所有通道计算；有指定则仅输出指定项目。指标 n/n_finite/n_nonfinite、mean、median、sample std(ddof=1)、q01/q05/q25/q75/q95/q99、min/max、geometric_mean。空群体所有数值指标为 null；任何有限值<=0 时几何均数为 null。均数/中位数忽略非有限值并报告数量。`percent_reference` 分母必须包含分子事件；输出 `summary.csv` 同时给每门 count、parent_count、percent_parent、percent_total。

静态 scatter 以 hexbin 计数着色（log 色标），可固定seed抽样；histogram 与 overlay 使用全事件。二维门边界在同维度顺序同空间的静态图中叠加，交互页面还支持反转XY。跨样本图必须共享坐标/变换与定义；overlay 默认共享bins并归一化为概率密度。

## 样本标签

```json
{"samples":{
 "<absolute FCS path>":{"group":"control","replicate":"mouse01"},
 "<path-hash sample_id>":{"group":"treated","replicate":"mouse02"}
}}
```

优先完整路径，其次 path-hash sample_id；仅在 basename 唯一时使用文件名标签。`group`/`replicate` 被带入结果，不自动进行细胞级假设检验。机器/PMT设置、实验批次不一致必须先评估可比性，不自动标准化原强度。

## 脚本模块

- facs_core：load_sample, inspect_fcs, instrument_context, load_plan, event_space, resolve_channel, evaluate, analyze_sample, run_batch, overlay, propose_threshold, fingerprint。
- proposals：propose_geometry, add_quadrants。
- exploration：sensitivity, export_events, explore (PCA、可选UMAP，标准化后可选k-means)。
- viewer：ViewerState/ViewerServer/serve；本地token会话，统计共用core。
- wsp_tools：inspect_workspace/analyze_workspace/export_workspace_strategy/workspace_session；见模块文档与 `--help`。

每次批处理使用新的空目录。文件名包含路径hash防重名。manifest 保存输入文件 SHA256 和mtime/size、软件版本、plan hash、执行时间、seed、失败信息。中途中断可能保留部分文件，不能把存在目录当作全部成功；检查 manifest 和 failures。

## 底层官方参考

实现主要通过本机安装的 FlowKit 1.3.2、FlowIO 1.4.0、FlowUtils 1.2.2 源代码核对 API，并用合成已知答案与真实样本验证。

- FlowKit upstream: https://github.com/whitews/FlowKit
- Workspace tutorial: https://flowkit.readthedocs.io/en/latest/notebooks/flowkit-tutorial-part06-workspace-class.html
- Workspace API: https://flowkit.readthedocs.io/en/latest/workspace.html
- GatingStrategy: https://flowkit.readthedocs.io/en/latest/gating_strategy.html
- FlowIO: https://flowio.readthedocs.io/

Workspace 是只读导入器，可提取策略用于可编辑 Session。FlowKit 本身提供 Session.export_wsp，但本 skill v1 不将其承诺为对任意原 WSP 无损往返；当前正式导出为 JSON 方案、表格/图片和 GatingML。
