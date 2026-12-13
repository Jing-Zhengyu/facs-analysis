# 1.31.69 通道子集重复导入与样本栏进度验证

日期：2026-11-28。范围：`assets/report/fcs-import.js`、`assets/report/app.js`、`assets/report/template.html`、`assets/report/report.css`、`tests/check_html_dialogs.cjs`、`assets/workbench.html` 重建；版本号三处同步。

## 一、同一文件 + 同一通道子集再次导入被拒（用户截图）

**现象**：在导入对话框里取消部分通道后点「导入」，对话框红字报
`FCS import: Specimen_001_6-1_013.fcs: 所选通道组合已作为另一个来源存在；请选择全部通道或先删除旧样本`。

**根因**：选通道后会按「文件 + 保留通道」重建来源身份（`fcs-import.js:641`），一旦发现该身份已登记就直接 `fail()`。这与 1.31.57 的约定（再次导入已登记来源应新建逻辑条目）自相矛盾，而且这个判断跑在通道对话框之后，用户已经做完选择才被拒。

**改动**
- 命中已登记身份时改为**复用该来源并新建逻辑条目**（`row.reuse = true; row.again = true`，沿用 1.31.57 的编号顺延与“再次导入”提示），不再报错。
- 复用行必须带上本次筛过的 `columns`（否则重打包时与样本通道数不符，触发 `rawColumns must match sample.channels`）。
- 通道筛选后同步裁剪 `stage.plan.transforms`，并且**提交时把分组方案裁到该组样本真实拥有的通道**——否则第一次子集导入之后，该组方案里仍留着被裁掉通道的变换，第二次导入会因 `Channel "APC-A" -> "APC-A": expected one match, got 0` 再次被拒。
- 用户可见错误去掉内部前缀 `FCS import: `（`readable()`），通道类失败追加中文说明。

**实测（Chrome，本地报告 + 合成 FCS，分组B 先无样本）**

| 步骤 | 结果 |
| --- | --- |
| 拖入 6 通道文件、只保留 FSC-A/SSC-A/FITC-A/PE-A 后导入 | `004_Specimen_001_6-1` 出现在分组B，方案 transforms 裁到 `FITC-A, PE-A` |
| 同一文件、同一子集再导入一次 | **不再报错**；状态栏「已导入 1 个全量 FCS；未补偿；其中 1 个是已登记来源的再次导入（新建逻辑条目，共享事件）」，分组B 多出一条（`006_Specimen_001_6-1`） |
| 同一文件全通道拖到 6 通道分组 | 正常（超集场景按 1.31.68 的预勾选逻辑处理） |

## 二、导入进度改到样本栏（用户：进度条要在点“导入”之后出现，放分组/样品处，别太显眼）

**改前**：读取期间弹一个对话框当进度框（1.31.68 里还是非模态的），位置在页面中央，比较显眼。

**改动**
- `template.html`：样本列表与页脚之间新增 `#import-progress`：一行 11px 弱化文字 + 2px 进度细线（`--accent`）+ 静默“终止”按钮；无卡片边框、无阴影。
- `report.css`：`.import-progress` 用 1px 分隔线 + 绝对定位的 2px 细线，`prefers-reduced-motion` 下关闭过渡。
- `fcs-import.js`：`progressShow/progressHide` 取代旧对话框进度；**只在确认对话框点“导入”之后**才显示（首文件读取阶段不显示任何进度 UI，状态栏仍显示“读取 FCS：文件名”）；流式导入时显示 `读取第 i/N：文件名` / `已导入 i/N`，结束时自动隐藏。
- `app.js`：控制器创建后 `wireRail()` 把“终止”接到 `cancel()`。
- 终止语义不变：已导入的样本保留，未读的丢弃，状态栏说明。

**实测（Chrome 2560×1215）**
| 检查 | 结果 |
| --- | --- |
| 页面初始 | `#import-progress` 存在但 `hidden=true` |
| 拖入 6 个大文件、确认框出现前 | 进度区仍隐藏，且**没有任何进度对话框**（`#fcs-import-progress` 不存在） |
| 点“导入”后 | 进度区出现：宽 215px、高 28px、位于样本栏底部，文字「读取第 2/6：Shot_2.fcs」、细线 17% |
| 结束时 | 自动隐藏，状态栏「批量导入完成（N 个文件）」 |
| 点“终止” | 停止后续文件，已完成的保留 |

截图：`out/rail_strip_zoom.png`（细线 + 弱化文字 + 终止）。

## 三、自动化

- `node --check`：`app.js`、`fcs-import.js` 通过；`report.css` 括号配平 0。
- 测试更新：`tests/check_html_dialogs.cjs` 两条用例改为新行为——
  「读取阶段不打开任何进度对话框，样本栏进度区保持隐藏，预览对话框仍带辅助标题栏」、
  「取消较早的导入不影响较新的导入」（不再依赖进度对话框）。
- `assets/workbench.html` 用 `facs.py shell --rebuild` 重建：1 855 112 字节，`asset_digest 304c0a5daff2497d516f08380c7d1f9027f287fcf29f6bec73e1b3ab285cd43c`；`assets/workbench.json` 同步。
- `pytest tests -q`（Windows 10.0.26200 / Python 3.13.2）：**378 passed、1 skipped，exit 0，168.83 s**。

## 四、边界

- 子集导入仍要求同组样本通道面板一致：把 4 通道子集导入到 6 通道分组会被拒（提示“所选通道与目标分组不一致”），这是既有约定，未放宽。
- 复用同一来源时编号顺延（预览曾显示 005、最终为 006 这类 +1 差异），编号仍全局唯一。
- 首文件读取阶段不再提供“终止”（进度 UI 按用户要求只在导入开始后出现）；该阶段的反馈是状态栏文本。
