# 工作台 v1.34.0 易用性基线

核对日期为 2026 年 12 月 13 日。以下路径来自固定版本源码和竞品官方文档。表中的风险是待验证假设。真实用户的点击次数、耗时、成功率和偏好仍待采集。[工作台源码 8c41170](https://github.com/Jing-Zhengyu/facs-analysis/tree/v1.34.0/assets/report)

## 首轮优先验证的三处改进

1. **首次使用就能看到图。** 空白画布直接提供导入、拖放和合成示例，注明本地处理。分开记录示例首图和用户自带文件首图，只有后者计入 T1。
2. **改门前看清影响范围。** 在单图和多图都显示当前是整组共享还是逐样本调整。恢复共享前预览会被覆盖的样本与门，允许取消和撤销。用 T3 检查另外 23 个样本的计数是否保持一致。
3. **导出前能核对结果含义。** 预览范围、行数、门名、父群体和分母。七列 CSV 回退到 Gate 3 或 Gate 4 时，显式列出映射并允许改选。给缺少对应门的样本标出缺失原因。用 T5 核对导出值。

## 六项任务走查

| 任务 | v1.34.0 操作路径与已知行为 | 对照与试测重点 |
|---|---|---|
| T1 首次出图 | 空白页提示去左侧“导入 FCS”或拖放，检查通道后导入，单击轴标题换通道。解析器接受 FCS 2.0、3.0、3.1。 | Floreada 提供加号和拖放，也列出 3.2。速度对照统一用 3.1，另记格式失败。观察用户能否找到换轴入口并读对事件数。[打开文件](https://floreada.io/docs/opening-files) |
| T2 解释父门 | 画父门，进入该群体后再画子门，读出 N、父群体名和比例。多图中单击群体行只查看统计，双击或“进入群体”才切换图。 | 让用户指出下一道门将画在哪个群体上，并说明分母。用父门占全部事件比例明显低于 100% 的样例，区分父门百分比和总事件百分比。[Floreada 统计定义](https://floreada.io/docs/statistics) |
| T3 批量复核 | 同组默认共享门。打开“批量检查”找异常样本，切换多图后取消“分群应用到所有样品”再单独修改。重新勾选会用活动方案覆盖本组并清除逐样本方案，可撤销。 | Floreada 的 Pipeline 可按文件名自动纳入，应用共享门后仍能逐个调整。给出 24 个乱序文件，记录误分组、错改其他样本和恢复耗时。[Pipeline](https://floreada.io/docs/pipelines) |
| T4 孔板筛选 | 可通过样本列表、批量检查和统计绘图手工整理。此版本源码未找到原生孔板设计表导入入口。 | FlowMate 支持给孔位分配条件、标对照、记录排除原因和查看热图。先从 96 孔设计表中预置一个重复孔、一个缺孔和一个异常孔，记录外部步骤与误配。只有实现等价任务后再比较速度。[FlowMate 功能说明](https://github.com/flowmate-app/flowmate-app.github.io#what-it-does) |
| T5 交付图表 | “批量检查”导出整组 PNG，“统计绘图”生成分组图，“保存与导出”提供七列和完整统计 CSV。七列按样本汇总，BFP/GFP 优先同名门，分别回退至 Gate 3/4。 | 与参与者惯用的 FlowJo 加 Prism 流程比较，计入手工合表、复制和排版。用调换门顺序的样例核对标记。另问是否需要逐事件文件。Floreada 将统计和事件导出分开。[导出说明](https://floreada.io/docs/export) |
| T6 复用方案 | 新组导入下一批样本，拖放门与补偿标签，再在“组图”套用按门名匹配的模板。逐样本模式会阻止整组应用，目标缺通道会报错，模板缺门会显示占位。 | 将“重开原实验”和“处理新一批文件”分开。新批次故意缺一个通道，检查能否解释冲突并安全退出。FlowMate 也支持离线 HTML，重点比较新批次的复用步骤。[FlowMate 项目说明](https://github.com/flowmate-app/flowmate-app.github.io#what-it-does) |

源码复核可定位到 `installBlankWorkspaceHints`、`multiViewOptions`、`setGatesApplyToAll`、`csvGateColumns` 和 `groupPlanCompatibility`。记录结果时标明数据来源、版本、参数和失败样例，公开验证时保留已知差异。[应用控制器](https://github.com/Jing-Zhengyu/facs-analysis/blob/v1.34.0/assets/report/app.js) · [组图模板](https://github.com/Jing-Zhengyu/facs-analysis/blob/v1.34.0/assets/report/layout-editor.js) · [FlowMate 验证报告](https://github.com/flowmate-app/flowmate-app.github.io/blob/main/VALIDATION.md)

## 实测记录

每位参与者先做 T1、T2，再选一项日常任务。两套等难度文件交替分配，对照软件与工作台的先后顺序各占一半。只给目标，求助和失败者计入总人数。仅对两边均独立成功的记录计算配对节时比例。固定门数值校验与人工画门偏差分别报告。

| 匿名代号与熟练度 | 任务与数据集 | 产品版本与顺序 | 首个卡点 | 点击与外部步骤 | 用时与等待 | 独立、求助或失败 | 结果核对 |
|---|---|---|---|---|---|---|---|
| | | | | | | | |
