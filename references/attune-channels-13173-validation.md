# 1.31.73 通道识别、分隔线与导入预算验证记录（Thermo Attune）

## 需求

用户给出两台 Attune NxT 导出（`20261127-R2-E38-D4-SKJ_Experiment_Group_16-2/-4.fcs`）并报告三件事：

1. 补偿设置里「识别通道错误」——具体是补偿矩阵表头只有检测器代号（`BL1-A`/`YL1-A`…），看不到染料/标记名，也没有通道颜色。
2. 通道下拉里「fsc 和 ssc 没有都在分割线上面」。
3. 浏览器导入动辄报内存超过上限，要求把上限改到 5 GB。

## 输入事实（只读文件元数据）

两个文件都是 FCS3.1、`$DATATYPE=F`、`$BYTEORD=1,2,3,4`、`$CYT='4486521 Attune NxT Acoustic Focusing Cytometer (Lasers: BRVY)'`：

| Pn | `$PnN` | `$PnS` | `$PnR` |
| --- | --- | --- | --- |
| 1 | Time | Time | 67108864 |
| 2 | FSC-A | FSC-A | 1048576 |
| 3 | SSC-A | SSC-A | 1048576 |
| 4 | BL1-A | CD19-FITC-A | 1048576 |
| 5 | YL1-A | CAR-R-PE-A | 1048576 |
| 6 | RL1-A | CD3-APC-A | 1048576 |
| 7 | VL3-A | CD4-eVolve™ 605-A | 1048576 |
| 8 | VL1-A | CD8-Pacific Blue™-A | 1048576 |
| 9–12 | FSC-H / SSC-H / FSC-W / SSC-W | 同 PnN | 1048576 / 1024 |

`$SPILLOVER` 为 5 检测器方阵，顺序 `BL1-A,YL1-A,RL1-A,VL3-A,VL1-A`，与工作台显示一致（矩阵数值逐格核对无错位）。关键点：**PnN 是激光位代号，染料名只在 PnS 里**；且**四个高度/宽度散射通道位于参数表末尾**（荧光块之后），不是采集顺序最前。文件没有 `$PnF`/`$PnL`/`$PnG` 等滤片信息。

## 实现

- `assets/report/matrix-editor.js`
  - 新增 `markerDye(pns)`：把 PnS 按分隔符拆成词、去掉尾部 `-A/-H/-W` 与 `™`/`®` 等符号，只用**结束于最后一词的整词或相邻整词**去查有界 `EMISSIONS` 表，**最长匹配优先**。因此 `CD19-FITC-A→FITC`、`CAR-R-PE-A→PE`、`CD3-APC-A→APC`、`CD8-Pacific Blue™-A→Pacific Blue`、`CD45-PerCP-Cy5.5-A→PerCP-Cy5.5`；`PECAM-1` 不会读成 PE，`CD3-APC-H7-A`、`7-AAD`、`CD4-eVolve™ 605-A` 保持未识别。
  - `channelEmission(pnn,metadata)`：PnN 认不出染料时改用 `markerDye(metadata.pns)`，新增 `basis:'marker'`，提示文字写明「PnN 未给出染料名；按 PnS 标记名中的染料配色」。显式 PnN 染料名仍优先（`basis:'emission'`），染料名优先于滤片中心（`basis:'filter'` 仍是兜底），产品名数字依旧不当波长。
  - 新增 `channelDisplayName(pnn,metadata)` → `PnS (PnN)`（PnS 缺失或与 PnN 相同时只显示 PnN），`channelHeader` 与 `compensation.js` 的自动补偿目标检测器下拉都用它；下拉 `value` 仍是精确 PnN。
- `assets/report/app.js`：`channelOptions()` 不再假设「散射通道在采集顺序最前」。Time/FSC/SSC 归入前块、其余为后块，各自保持组内顺序，`channel-divider` 加在后块第一项；选项 `value` 与文本不变。散射块本来就在最前的文件（BD 等）输出与 1.31.22 完全相同。
- `assets/report/fcs-parser.js`：`DEFAULT_MAX_BYTES` 由 `1024×1024×1024` 改为 `5120×1024×1024`（5 GiB）。`fileBytes + 2×(events×channels×8)` 的估算、超限拒绝与「不静默抽样」不变，只抬高上限。

## 验证

- 交付件实测（`out/attune_workbench.html`，`facs.py html data --compensation none --max-events 100000`，2 样本 / 54124 事件全量内嵌）：用 `tests/facs15_contract_harness.cjs` 在 Node 里加载**这份真实报告**，点「补偿设置」后矩阵表头读出 `["CD19-FITC-A (BL1-A)","CAR-R-PE-A (YL1-A)","CD3-APC-A (RL1-A)","CD4-eVolve™ 605-A (VL3-A)","CD8-Pacific Blue™-A (VL1-A)"]`，色块依次 `#36ff00`(FITC) / `#f9ff00`(PE) / `#ff0000`(APC) / `#808080`(eVolve 未识别，中性) / `#0061ff`(Pacific Blue)，第一个表头 title 为「PnN 未给出染料名；按 PnS 标记名中的染料配色，FITC…」。
- 同一份报告的通道下拉顺序为 `Time, FSC-A, SSC-A, FSC-H, SSC-H, FSC-W, SSC-W | BL1-A, YL1-A, RL1-A, VL3-A, VL1-A`，唯一一条分隔线在 `BL1-A`（第一个荧光选项）上，7 个非荧光通道全部在线上方。
- 新增 3 项 Node 契约（`tests/check_html_contract15.cjs`）：`channels.picker-keeps-every-scatter-channel-above-the-divider`、`channels.picker-keeps-acquisition-order-when-scatter-already-leads`、`compensation.matrix-identifies-marker-and-dye`。单项运行 2/2、2/2 通过；完整 `check_html_contract15.cjs assets/report` 为 59/60，唯一失败项 `import.saved-html-retains-new-source-and-event-block` 需要 pytest 包装传入 `--import-fcs`，独立运行即报此提示（非本次改动引入）。
- 完整 Python 回归：`394 passed, 1 skipped in 172.23s`（skip 为既有 Windows 符号链接权限限制），exit 0。
- 文档与版本号改完后按最终状态复跑 HTML 相关 5 个 pytest 文件（shell / packing / contract15 / dialogs / draft）：`98 passed in 132.39s`。
- 内置空白工作台已按同一份 assets 重建：`assets/workbench.json` 摘要 `b73f2865…` 与 `current_asset_digest()` 一致，包内 `versions.skill = 1.31.73`，`facs.py shell` 返回 `source: bundled`。

## 已知边界

- `CD4-eVolve™ 605-A` 仍为中性色：有界参考表没有 eVolve 条目，按既有规则不从产品名数字猜波长。要让它着色需先明确该染料参考发射峰并写入 `EMISSIONS`（本次未做，未凭名字推断）。
- 两文件没有 `$PnF`/`$PnL` 元数据，也没有 `530/30` 这类带通通道名，因此 PnN 一路没有滤片兜底可用；识别完全依赖 PnS。
- 表头文字变长（如 `CD8-Pacific Blue™-A (VL1-A)`）会在 112 px 数据列内换行，属预期；行标题列（168 px）与预览概览本来就显示同一套 `PnS (PnN)`。
- 5 GiB 是导入工作集预算，不是标签页峰值内存保证；事件仍以 float64 工作集存在，导入总量接近上限时浏览器本身可能不足，必要时仍应分批或用 `--max-events` 生成子集报告。

## 版本

1.31.73；`scripts/facs_version.py`、`SKILL.md`、`README.md` 同步；内置空白工作台重建。
