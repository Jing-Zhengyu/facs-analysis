# 1.15.0 验证记录

证据：v115任务日志、release_final收据、out/browser_acceptance115.json、board_height115.json、browser_quadrant_preview115.json与归档截图；专项计数含包装/内部检查，不能相加为完整回归总数。
产品源码48项冻结哈希保持不变，软件1.15.0；release_final两份报告已构建并核对资产/语法，未发布。

| 已执行范围 | 实际结果 |
| --- | --- |
| 几何JS/Python | 15项pytest通过；6561格点、972多边形用例核对通过（logs/quadrant_pytest115.log、quadrant_node115.log） |
| 数值/全量复算接线 | 37项pytest通过，含7项Node（tmp/numeric/python_focused.log、js_integration.log） |
| 普通FCS/subset交互 | 新增14项Node、1项pytest包装通过；旧UI22项通过（logs/quadrant_app115_node.log、quadrant_app115_pytest.log、quadrant_ui_compat_node.log） |
| UMAP | 新增11项Node；既有embedding36、view23、轻量8项及1项pytest包装通过（umap_quadrant115.log等） |
| 合并 | 12项Node、1项pytest包装通过（logs/merge_quadrant115_node.log、merge_quadrant115_pytest_frozen.log） |
| header | 专项33项通过：新增7、工具栏8、整板18（logs/header115_targeted.log） |
| harness | 35项pytest通过：33＋另2项包装；UI22及tracking33为内部检查数，不另加（out/harness_targets.log、ui_adapted_targets.log） |
| 完整回归full01 | 609 collected；6 failed、602 passed、1 skipped，448.96s（logs/pytest_full01.log）；失败不改写为通过 |
| full01旧测试假设 | 5项integration113旧rectangle helper已适配，隔离16/16通过；另1项shared113_e旧类型断言修正后1项包装/4项内部检查通过，生产代码未改 |
| 完整回归full02 | exit 0；609 collected、608 passed、1 skipped、0 failed，517.47s（0:08:37）；win32/Python 3.13.2/pytest 9.2.0，logs/pytest_full02.log |
| release_final构建/资产 | HEK：12来源、120419内嵌=原始事件；immune：2来源、200000内嵌/5000000原始事件；不是全量immune报告 |
| 构建核对 | 两份报告资产匹配、干净初态、事件块不变、无外部资产、嵌入脚本及Worker语法核对通过（out/release_final/build_receipt.json、logs/verify_final.log） |
| 终版浏览器1280×720 | release_final header高64px、标题21px/副标题13px、所有按钮高36px，无header溢出；导出菜单打开后DOM核对控件齐全 |
| 终版整板1280×720 | settled single/dual/quad均top295.59375px、height368px、bottom663.59375px；resize后一次未稳定single648px读数排除 |
| 终版窄屏390×844、DPR1 | header102.4921875px、标题18px、设置/导出14px；header client=scroll=375px，文档375<390，无横向溢出；展开导出按钮均在视口内、无header裁切 |
| 任务条合成DOM布局850×720、DPR1 | release_final按既有.umap-job-bar类注入长QA名称/状态/进度/查看/取消；header64→135.9921875px、center flex、bar360×69.5px、按钮36px均在header内、无横向溢出，截图检查通过；未运行UMAP计算 |

header限定预览使用1.14 runtime＋1.15 CSS，不是release_final验收：1280×720高64px、标题21px/副标题13px、按钮36px、无溢出。
同一预览宽850px：高64px、标题18px、中部信息隐藏；宽390px：自然高102.49px、标题18px；这两种宽度的视口高与DPR未提供，不补写。
粗指针44 CSS px已作CSS结构核对，未作浏览器媒体模拟；36px为桌面实测，不混称触屏验收；合成任务条只验布局、不验计算/运行生命周期。
实际指针圈门预览1600×1000：preview01 top只改xTop；preview02 left/bottom/right各只改对应阈值，三次后7996+734+12+1258=父N10000。
preview02中心拖动两X均+15697.2455、两Y均−7848.6228，保留4门IDs；证据out/browser_quadrant_preview115.json，QA门未写回交付报告。
full01的6项旧fixture/断言失败已有针对性修正通过，不能将该运行改记全通过，也不能据此推定产品失败；full02唯一跳过来自test_workspace_batch.py的Windows符号链接创建权限限制，与既往环境限制一致。
新quadrant显式扩展schema-1：有限X/Y才进sector、父门/输入分母保留非有限事件；旧类型读取保持，旧读取器拒绝新类型，不称执行协议完全未变。
旧普通联动矩形仅首次显式拖动升级并保留ID/children；旧UMAP/合并矩形不自动分组，Delete逐门、拖动一个undo、取消/上下文保护适用。
file双击与浏览器下载HTML重开未在这些专项证据中验收；DOM/Node或旧版本结果不能替代终版文件打开能力。
[1.14验证记录](workbench114-validation.md)原样保留，其实际结果仅作历史证据；构建/测试不等于向Gitea或团队发布。
