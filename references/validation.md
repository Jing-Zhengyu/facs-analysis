# v1.0.0 验收记录

日期：2026-11-10。此文档仅记录软件验证，不构成实验结果解释。真实原文件与路径不打包进 skill。

## 环境

独立 Python 3.13.2 环境。FlowKit 1.3.2、FlowIO 1.4.0、FlowUtils 1.2.2。完整已验证依赖版本保存于 requirements-tested.txt；核心安装看 requirements.txt，UMAP看 requirements-optional.txt。`pip check` 通过。没有修改系统 Python 的科学计算依赖。

## 自动化数值与输入测试

完整随包测试 46 项通过（包括参数化用例）：

- 合成 FCS observed=true@spill 回算已知真实事件，验证 embedded 与 explicit 矩阵方向和检测器顺序。
- 精确 PnN、唯一 PnS、别名、重复 PnS 拒绝。
- 矩形半开边界、多边形、椭圆、Boolean、父门、空群体、参考分母与四象限不重叠全覆盖。
- 统计空间明确，显示变换不改变 raw；零/负值时几何均数不伪造。
- Logicle/Hyperlog 参数域校验；各种变换保持非有限输入掩码，不让NaN/无穷变成底层有限哨兵后误计入门。
- 60000全事件交互统计与30000显示上限、全事件直方图、方案无效不提交、保存、HTTP token/Origin防护。
- 候选门与PCA/k-means、候选与导出伴随文件不覆盖。
- 批次失败记录、原文件指纹不变、输出不覆盖、同名文件ID不冲突。
- ZIP仅提取FCS/WSP、路径穿越/盘符路径/重复目标/超大小拒绝。
- WSP字符串sampleID、缺FCS、重复basename、unsupported gate、非本地URI、DTD/entity拒绝。

额外只读数值审查复现并修复了非有限值变换与无效变换参数的静默结果问题，最终重新运行全部测试通过。混合批次验证：2成功+1损坏FCS，CLI退出2，失败清单1条；其余成功样本正常输出。

## 真实数据

1. 2019、2020、2022、2023、2024、2025、2026年不同批次共8个真实FCS：读取、全量统计批处理8/8成功；输入前后SHA256/mtime/size一致。
2. 真实报告通道的Logicle显示、散点/直方图、探索中心椭圆、Area/Height候选单细胞带、PCA/k-means均成功。
3. 独立正式环境执行真实FCS出图成功；UMAP按固定seed抽样300事件并附k-means成功。此为功能验证，不给出聚类生物学解释。
4. 真实ZIP提取21个FCS到任务副本目录，原压缩包不变。
5. 2019年WSP取1个样本：10000事件、3个门全部导入重算。root=10000一致；椭圆相关计数出现差异，明确保存，不强行拟合原计数。
6. 2026-09-27实验WSP：6/6样本成功，每样本20个门，共126个含root对照项；77项与历史计数一致，49项不同，0项未映射；绝对计数差最大24事件。WSP使用椭圆→多边形近似，不能声称所有门无损复现FlowJo。较早WSP中最大差46事件同样保留。
7. WSP已有门内强度统计成功；离线HTML保存4张代表门图成功，保留原补偿与变换来源。
8. 一个扩展名为.fcs的历史文件内容实际为FlowJo Workspace XML；现会明确报告格式不匹配并建议走WSP入口，不改名、不修复偏移、不当成事件文件。

## 浏览器端到端

Playwright/Chromium真实打开本地服务，60000合成事件：页面成功加载、无JavaScript错误；使用精确边界创建新门，全量计数30136（显示30000点），保存真实plan文件，按钮运行真实run_batch成功并生成结果下载列表。截图人工检查无主要图表裁切。另有40个端点/事件处理器回归检查，包括lasso以vertices圈门，即使显示选点数为0也不改用点ID。

浏览器测试服务在结束时shutdown/server_close，不保留后台服务。图形编辑仅支持新建/删除/JSON改门，不提供已有顶点拖拽。

## WSP/GatingML边界

- 原工作区不改写；支持标准FlowJo10节点的导入受FlowKit限制，unsupported节点明确报告。
- WSP椭圆导入近似会改变边界和下游计数，必须查看count_comparison，重要分析在FlowJo检查或确认所用策略后再采用。
- 以标准可导出变换的工作区fixture验证GatingML schema/解析及重新计算计数一致；Boolean也验证。导出时仅规范化ID/引用，记录名称路径映射。
- FlowJo WSPBiex/WSPLog和几何complement当前明确拒绝GatingML导出，生成failures sidecar，不静默写空变换或丢弃属性。原WSP分析本身不受此导出限制。
- JSON交互门与复杂WSP策略分开表示；WSP可以通过workspace_session提取FlowKit策略后编程修改，不强行翻译为简单JSON。
