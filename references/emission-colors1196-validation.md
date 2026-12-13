# 补偿通道光谱配色 1.19.6

## 显示规则

统一使用Matrix.channelEmission解析矩阵与补偿预览的通道颜色，替代按名称家族任意配色。优先级：

1. 明确认识的染料名：参考发射峰；Qdot名称中的数值为其参考发射峰，其他产品数字不直接当波长。
2. 染料未识别：明确channel metadata.filterCenterNm，或严格“中心/带宽”型通道名。
3. 无染料参考且无明确滤片：灰色，提示依据未知。

1.31.73 起第 1 步多一条来源：PnN 认不出染料时，可用**PnS 标记名**里有界参考表内的整词/相邻整词（结束于最后一词、最长匹配优先），basis 记为 `marker` 并在提示里注明依据 PnS；`PECAM-1`、`APC-H7`、`7-AAD`、`eVolve 605` 等仍不猜测。见[1.31.73 验证](attune-channels-13173-validation.md)。

CLI报告和浏览器FCS导入均从明确$PnF带通值提取filterCenterNm，例如530/30或530/30 BP。缺失、非法、LP/HP不猜中心，旧无字段对象不新增值。PnL激发波长与PnR量程不能作发射依据。未自动匹配未确认的仪器profile。矩阵按当前所选物理来源通道metadata着色，预览按其sample精确PnN descriptor使用同一解析器；显示metadata不进入补偿矩阵和科学计算。

可见显示约定为380≤λ<750 nm，用分段波长RGB近似，不宣称显示器精确复现单色光或实测光谱，亦不表示实际亮度；UV/NIR色块固定黑色、显示波段标记。该边界为工程约定，非人眼可见性的硬阈值。文字基于色块色独立校正至灰底对比度≥4.5，明暗主题不改变色块。色块10.5×10.5px（原7px边长1.5倍），保留细边框。

有限参考表集中维护：GFP约509、FITC约520（资料约520–525）、PE578、PE-Texas Red615、Texas Red615、APC660、Pacific Blue455、Alexa Fluor700719、APC/PE-Cy7约780（供应商约767–785）、PerCP678、PerCP-Cy5.5695、mCherry610、DsRed约583、DAPI461、AF488519、AF647668、BV421421 nm。GFP/DsRed变体未明确时提示约值；不声称识别所有品牌/变体。新增未知染料有真实滤片时自动采用滤片中心，无需增加家族颜色规则。

## 资料

- Thermo Fisher Flow Cytometry Resource Guide：Qdot605 605nm、Pacific Blue455、APC660、AF700719，以及串联染料参考峰。
  https://www.thermofisher.com/content/dam/LifeTech/global/Forms/PDF/mp-flow-cytometry-resource-guide.pdf
- Nature Protocols 2012补充荧光表：Qdot605 605nm、PE578、APC660、AF700719等；Cy7资料因产品不同不强称精确。
  https://static-content.springer.com/esm/art%3A10.1038%2Fnprot.2012.037/MediaObjects/41596_2012_BFnprot2012037_MOESM115_ESM.pdf

## 验证

颜色/矩阵/预览五项pytest通过；metadata五项定向通过，覆盖有效bandpass、非法/缺失、Python与浏览器一致、PnL/PnR不误采、反序通道选择、旧对象shape、原文件SHA、事件payload/plan/representation保持不变。

主代理最终整合运行compensation、ui_v19、sheet19、v16、overview、quickcomp19、fcs_import、html_packing共115项pytest：115 passed，23.01 s，exit0。未为本次配色重新执行整个skill回归。FlowIO对TEXT中间空值的既有解析限制未修改，空PnF用尾部空值验证。

浏览器实测8通道矩阵色块：GFP rgb(0,255,23)、PE-Texas Red rgb(255,137,0)、PE rgb(249,255,0)、APC rgb(255,0,0)、Pacific Blue rgb(0,97,255)、Alexa Fluor700 rgb(199,0,0)、APC-Cy7 rgb(0,0,0)带NIR、Qdot605 rgb(255,173,0)，全部边长10.5px。验证使用合成数据，仅预览未应用补偿。旧HTML须重新生成才含新版资源。
