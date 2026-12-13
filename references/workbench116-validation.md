# 1.16.0 验证记录

状态：专项、终版构建及2400/1280/390布局检查已有主代理实际证据；full01完整回归exit 0，批准范围内验收证据已记录，尚未发布。

## 批准范围

- classic显示上限：真实有限事件位置的sampleDensity最大值，优先距各边至少3个grid cells的内部事件，安全排除边界污染；无内部候选时回退全部真实有限事件最大值。
- grid、smooth、densityMax、mask、counts与classic LUT不变；其他palette/图型不变，颜色只表示各population内相对密度，不作跨图绝对比较。
- 仅single/dual/quad：gate-tools独占行，其余图形选项、auto/sync、高亮/追踪、计时/重置宽时共行，窄时换行，无隐藏预留、不缩字；其他布局不变。
- 整板按真实测量预算自动使用额外空间，single/dual/quad等总高，quad两行共享预算。

## 实际证据（主代理汇报）

- 两项产品源码已冻结，主代理报告46项hash冻结；产品改动范围仅CSS block、plot classic函数及VERSION。终版release已构建，`verify_final.log` exit 0：全部assets匹配、clean states、事件核对、无外部资源及语法核对通过；来源指纹记录于任务目录`out/source_freeze116.json`。
- 终版报告范围：HEK共120419事件、全部12个sources；immune为5000000原事件中的200000内嵌事件、2个sources，不称全量。
- 密度专项：新增12项Node、旧1.13的15项与1.14的12项Node通过；3项pytest包装通过，27.94s。包装与内部Node计数不相加。
- 工具栏专项：30项pytest通过，2.28s（8项toolbar111、18项board113、4项新增）。
- Main full01完整回归exit 0：614 collected、613 passed、1 skipped、0 failed，539.98s；win32/Python 3.13.2/pytest 9.2.0。唯一跳过为workspace_batch在Windows创建符号链接的权限限制；日志为任务目录`logs/pytest_full01.log`。
- 限定预览：2400×1100，analysis宽1851 CSS px；single/dual及追加quad/直方图检查中，options、multi、highlight与hist标签均top=220.59375px、高32px，通过该对齐检查。
- 主代理已目视确认HEK root的红色密度峰。该观察仅覆盖该预览，不扩展到全部群体、视口或终版。
- 终版2400×1100 single密度：临时DOM显示tracking controls＋QA选项＋render 19ms作布局压力检查；options/highlight/tracking均top=220.59375px、高32px，highlight宽413.8828px，无横向溢出，数值几何检查通过。此为布局检查，不是真实tracking门生命周期；截图请求超时，排除截图通过声明，19ms不作通用性能承诺。
- 终版resize至1280×720：analysis宽731px，toolbar client=scroll=681px；options行top≈220.59px、高32px，highlight行top≈260.59px、高32px；reset完整38.125×32px且位于容器内，自然换行无横向溢出。
- 终版390×844：toolbar client=scroll=353px，文档宽375<390；reset left319.875/right358px、38.125×32px，完整位于可见范围内；自然换行、无横向溢出，plot type保留原13px字体，未缩字。
- 浏览器证据：任务目录`out/browser_acceptance116.json`，ZCode in-app browser、本地HTTP；具体浏览器版本/DPR未记录。本版不另测board高度，既有预算控制器源码未改，由既有board自动化覆盖；本次配色与设置行批准范围的浏览器检查已完成。
- 验收边界：专项、批准范围内布局检查及full01完整回归已完成；file://直接打开及下载HTML重开未执行，tracking仅DOM布局而非真实门生命周期，超时截图不作图像判定。临时QA仅内存态，交付报告clean初态独立核对；未发布。

文档静态核验仅检查版本、链接及约定，不替代产品测试、浏览器操作或视觉验收。
1.15实际结果保留于[1.15历史验证](workbench115-validation.md)，原记录保持不变，不推定1.16通过；更早证据见[1.14历史验证](workbench114-validation.md)。
