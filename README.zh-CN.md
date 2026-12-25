<div align="center">

[English](README.md) · **简体中文**

# FACS Analysis · 离线流式细胞术工作台

**FCS → 圈门 → 统计 → 组间检验 → 出版级组图，一个可分享的 HTML 文件全部搞定**

`v1.37.0` · Python 3.11–3.13 · Windows / macOS / Linux · 完全离线 · 无许可证服务器

[![Version](https://img.shields.io/badge/version-1.37.0-2563eb?style=flat-square)](#)
[![Python](https://img.shields.io/badge/Python-3.11%20%7C%203.12%20%7C%203.13-3776ab?style=flat-square)](#)
[![Platform](https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square)](#)
[![Offline](https://img.shields.io/badge/network-none-brightgreen?style=flat-square)](#)
[![License](https://img.shields.io/badge/license-MITNC--1.0-orange?style=flat-square)](LICENSE)

</div>

![FACS 离线工作台 — 25 图总览](docs/images/hero.webp)

> 把桌面流式软件里反复点出来的分析，搬进**一个自包含的 HTML 工作台**。双击打开，发给合作者继续圈门，在页面里跑统计，再导出整版组图。同一条流程也能通过 CLI 和 JSON 方案做可复现的批处理。

---

## 为什么选它

和典型的 **FlowJo 桌面版**工作流相比：

| | FlowJo 桌面版 | 本工具 |
| --- | --- | --- |
| **安装** | 桌面软件 + 商业许可证 | 空白工作台 = 单个 HTML；CLI = Python 3.11–3.13 |
| **分享** | 对方通常需要 FlowJo 许可才能继续改门 | 直接发 HTML——打开即可看门、改门、看统计 |
| **平台** | Windows / macOS | Windows / macOS / Linux |
| **批量看图** | 在 GUI 里逐个切换样本 | 一次导入整组；缩略图墙；9 / 12 / 20 / 25 / 36 图布局 |
| **组间检验** | 常导出到 Prism / Excel / R | Mann-Whitney U、Wilcoxon、Welch t、配对 t、Kruskal-Wallis、BH 校正——页内完成 |
| **自动化** | 以 GUI 为主，批处理常靠插件 / 脚本 | JSON 方案 + CLI + SHA-256 manifest + 原文件全事件复算 |
| **降维聚类** | 通常依赖插件或外部工具 | 离线 UMAP + 高维 k-means++（`umap-js`，不联网） |
| **已有 WSP** | 原生 | `wsp-analyze` 读取 FlowJo WSP，复算并对比计数（只读） |
| **数据透明** | 依赖界面当前状态 | 明确区分 `raw` / `comp` / `transformed`、补偿模式、事件范围与分母 |

> **说明** — FlowJo 是 BD 的商标。功能随版本、模块和插件不同，本表不是性能基准。目标是覆盖日常 FACS 分析、报告与共享，而不是替代 FlowJo 的全部模块。

---

## 一图看懂

![25 图布局与门树](docs/images/hero.webp)

- **左侧 — 样本**：分组、搜索、多选、复制、拖动排序；同组共享一套门树。
- **中间 — 画布**：伪彩密度 / 等高线 / 点图 / 直方图；4、9、12、20、25、36 图布局。截图为 **25 图（5×5）**：5 个样本 × 5 个门。
- **右侧 — 群体**：实时 `N` 与 `% 父门`；点击看统计，拖入任意图位。
- **底部 — 工作区**：圈门树、批量检查、统计表、统计绘图、合并绘图、组图。

### 多图工具栏的三个开关

| 开关 | 默认 | 作用 |
| --- | --- | --- |
| **分群应用到所有样品** | 勾选 | 整组共用一套门方案。取消后可按样本单独圈门。重新勾选会用活动样本的方案**覆盖整组**（可撤销）。 |
| **自动填充子图** | 勾选 | 进入子群体时自动把子图放进下一个空图位（父图保留）。取消后手动摆图。 |
| **同步切换** | 未勾选 | 切换一个图位的样本时，同组显示同一样本的其它图位一起切换。整板对比时勾选。 |

三个开关都作用于当前分组的多图布局，随草稿和另存 HTML 保存，不改变门、补偿或统计数值。

### 圈门与拖动

| 操作 | 怎么用 | 典型用途 |
| --- | --- | --- |
| **把群体拖到任意图位** | 从右侧群体列表（或底部圈门树的卡片）拖动任意群体，放到主图、多图图位或组图画布上；落点会高亮，松手即可显示该群体。多图布局下会填入或替换目标图位。 | 并排比较多个门，或不重新圈门、直接用已有门拼组图。 |
| **追踪群（追踪，T）** | 按住一笔圈出一批事件；之后返回上级、换坐标轴或继续往下圈门，这批事件始终保持高亮。 | 跟踪稀有亚群，看它在下游各门中落到哪里。 |
| **排除门（排除，N）** | 一笔圈出要从当前群体中剔除的区域：结果是「父群体 − 圈内事件」，内部以辅助多边形 + Boolean NOT 保存。 | 去掉碎片、粘连体、聚集体或伪影，保留其余事件。 |

其它圈门工具：多边形、手绘、矩形、椭圆、数值精确输入、四象限、直方图范围、二分。追踪与「高亮所选群体」互斥；追踪范围限定在同一样本 / 来源内，不代表细胞类型鉴定。

---

## 功能亮点

### 图形切换与快速操作

| 图形类型一键切换 | `Ctrl / ⌘ + K` 快速操作 |
| --- | --- |
| <img src="docs/images/plot-types.gif" width="430" alt="伪彩密度、等高线、点图、直方图切换"> | <img src="docs/images/quick-actions.gif" width="430" alt="快速操作面板"> |
| 伪彩密度、等高线、点图、直方图即时重绘；门和统计不变。 | 用键盘搜索并执行已有命令。 |

### 批量检查

![批量检查](docs/images/batch-check.png)

- 一次查看整组样本：每个缩略图显示 `N` 与 `% 父门`。
- 整批导出 PNG。

### 统计绘图

![统计绘图](docs/images/stats-plot.png)

- **指标**：`% 父门`、`% 全部事件`、事件数、Median、Mean、Geo mean、P25 / P75、SD、CV、Robust CV。
- **图型**：柱 + 点、点图、箱线图、小提琴图。
- **检验**：Mann-Whitney U、Wilcoxon、Welch t、配对 t、Kruskal-Wallis、两两 BH 校正。
- 同源副本自动去重；`n < 3` 只显示描述统计。
- 导出数据 CSV、检验 CSV、SVG 和 PNG。

### 组图 / 版面

| 模板编辑 | 一套模板铺开全部样品 |
| --- | --- |
| <img src="docs/images/layout-editor.png" width="430" alt="组图版面编辑器"> | <img src="docs/images/layout-all-samples.png" width="430" alt="全部样品组图"> |
| 拖入群体建图、父子连线、对齐、分布、平移缩放。 | 模板一键应用到全部样本并自动排成网格，可移动、缩放样品块。 |

- 导出 **SVG**（坐标轴、门、文字、连线为矢量）和 **PNG**（1× / 2× / 3×）。
- 无边界画布；元素可锁定、隐藏、移动、等比例缩放。

### 补偿与变换

![补偿设置](docs/images/compensation.png)

- 支持 FCS 内嵌 `SPILL` / `SPILLOVER`、自定义矩阵，或显式声明不补偿。
- 百分数矩阵编辑配带符号热图；`comp = raw @ inv(S)` 多通道联立求解。
- 未补偿与候选预览实时更新；应用前逐来源校验。
- 通道显示 `PnS (PnN)`，兼容 `$PnN` 不是染料名的导出（如 Attune `BL1-A`）。

> **调整补偿的小提示：** 调补偿系数时只需要看**第一个预览图**——它会显示当前选中的矩阵「行 × 列」通道对（X = 行来源，Y = 列目标），左边是未补偿、右边是候选。其它通道对只是总览。

支持的变换：`logicle`、`hyperlog`、FlowJo `biex`、`asinh`、`log10`、`linear`（HTML 工作台支持 linear / log10 / asinh / logicle）。

### 离线 UMAP 与聚类

![UMAP](docs/images/umap.png)

- 当前组全部样本共同运行一次；固定 seed 抽样、z-score、高维 k-means++ 和 UMAP 2D。
- 可按 cluster、通道、样本或分组着色；导出所选事件、CSV、JSON 或 PNG。
- UMAP 上圈出的群体可进入普通通道的 subset 分支继续圈门。

### 导入与工作台

- 导入 FCS 时可选择通道子集；批量导入按文件名顺序编号。
- 拖放文件 / 文件夹；每个分组各自保留门、布局和图位。
- 浏览器草稿只保存方案与视图；**另存为 HTML** 会带上事件和完整分析状态，离线可重开。
- 撤销 / 重做覆盖圈门、编辑、删除、组图和统计条件修改。
- 深浅主题、主题色、舒适 / 紧凑密度；最小宽度 1320px。

---

## 快速开始

### A. 零安装——先打开空白工作台

```bash
# 只需要系统自带的 Python 3.11+（不需要 numpy / flowkit / 网络）
python scripts/facs.py shell --out out/facs-workbench.html
```

浏览器打开该文件，点 **导入 FCS** 或直接把文件 / 文件夹拖进去。

### B. 安装环境，生成带数据的离线工作台

**Windows（PowerShell）**

```powershell
pwsh -File scripts/setup.ps1
$py = ".venv/Scripts/python.exe"
& $py -I -B scripts/facs.py doctor

& $py -I -B scripts/facs.py html '<FCS 目录或文件>' `
  --out out/report.html --compensation none --max-events 100000 --title '流式分析工作台'
```

**macOS / Linux**

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -I -B scripts/facs.py html '<FCS 目录或文件>' \
  --out out/report.html --compensation none --max-events 100000 --title '流式分析工作台'
```

- `--max-events` 是每样本内嵌事件上限（默认 100000；`0` 表示全量）。
- 有已确认的方案时用 `--plan '<方案.json>'`，并省略 `--compensation`。
- 需要应用 FCS 内嵌补偿矩阵时，显式指定 `--compensation embedded`。

### C. 复用自己的 FlowJo WSP

```bash
.venv/bin/python -I -B scripts/facs.py wsp-analyze '<analysis.wsp>' \
  --fcs-root '<对应 FCS 目录>' --out out/wsp_run
```

按原门树、补偿和变换全量复算，并给出逐门计数差异。WSP 只读，不承诺无损写回。

---

## 常用命令

| 我想做 | 命令 |
| --- | --- |
| 空白工作台 | `facs.py shell --out out/workbench.html` |
| 带数据的离线工作台 | `facs.py html <FCS…> --out out/report.html` |
| 原 FCS 全事件批量统计 | `facs.py analyze <FCS…> --plan plan.json --out run/` |
| 工作台方案回到全量复算 | `facs.py workspace-analyze --workspace ws.json --fcs-root <FCS 目录> --out full_run/` |
| 复现 FlowJo WSP | `facs.py wsp-analyze <analysis.wsp> --fcs-root <FCS 目录> --out out/wsp_run` |
| 对照阈值与敏感性 | `facs.py threshold` / `facs.py sensitivity` |
| 多组叠图 | `facs.py overlay <FCS…> --plan plan.json --gate live --channel GFP --out overlay.png` |
| 导出指定门事件 | `facs.py export-events` |
| 探索性 PCA / UMAP | `facs.py explore` |
| 元数据检查 | `facs.py inspect <FCS 目录> --out metadata.json` |

程序入口：`python -I -B scripts/facs.py --help`。详见 [分析方案参考](references/analysis-plan.md) 和 [工作台参考](references/html-workbench.md)。

---

## 可复现的数据流

1. **浏览器圈门** — `facs.py html` 生成自包含工作台。
2. **导出方案** — 「保存 / 导出」写出 `workspace.json`（`format: facs-workspace-1`）。
3. **用原 FCS 全事件复算**：

   ```bash
   .venv/bin/python -I -B scripts/facs.py workspace-analyze \
     --workspace out/exported_workspace.json --fcs-root /data/fcs --out out/full_run
   ```

   输出 `summary.csv`、`statistics.csv`、`failures.json`、`manifest.json` 和逐 entry 结果。退出码：`0` 全部成功、`2` 有 entry 失败、`1` 命令错误。

4. **全部纳入版本管理** — 方案是可读 JSON（`schema_version: 1`），可与样本组别、重复、对照一起放进 Git。

---

## 适用场景

- 报告基因 / 敲入：GFP、RFP、BFP 阳性率与 MFI。
- 免疫分群：CD4 / CD8 / 标记物象限分析与组间比较。
- CRISPR 筛选复核：批量圈门、阳性比例、组图。
- 实验室共享：给合作者一个离线 HTML——无需安装、无需许可证。
- FlowJo 迁移：复算 WSP 结果并核对差异。

---

## 测试与质量

- Python 回归：`python -m pytest tests -q`；前端契约测试：Node.js（`tests/*.cjs`）。
- GitHub Actions 在 Windows 和 Ubuntu 上运行完整回归。
- 变更记录与验证结果：[CHANGELOG.md](CHANGELOG.md)、`references/*-validation.md`。

```bash
TASK="$(mktemp -d)"
.venv/bin/python -I -B -m pytest tests -q \
  --basetemp="$TASK/run" -o cache_dir="$TASK/pytest_cache"
```

---

## 边界说明

- **WSP 只读**：椭圆门近似为多边形，计数可能不同，请查看差异表。
- **不做光谱解混**：不提供 AutoSpill、SSM 或光谱解混；单染候选需要实验对照。
- **事件范围透明**：HTML 默认每样本最多内嵌 100,000 事件；全量请用 `--max-events 0` 或 `workspace-analyze`。
- **统计检验是探索性的**：需要实验设计和生物学重复；副本不增加重复；`n < 3` 不做检验。
- **UMAP 是探索性的**：聚类不是细胞类型；z-score 仅拟合本次样本。
- **浏览器导入范围**：仅支持单 list-mode FCS 2.0 / 3.0 / 3.1；ZIP 先用 `facs.py unpack` 解压。
- **桌面布局**：最小宽度 1320px，不做手机适配。
- **不是 FlowJo 全功能替代**：光谱流式、复杂插件、WSP 写回仍建议保留原软件流程。

---

## 仓库结构

```text
facs-analysis/
├─ SKILL.md                  # Agent / 使用入口与版本说明
├─ CHANGELOG.md              # 完整版本记录与验证结果
├─ README.md                 # English README（默认）
├─ README.zh-CN.md           # 本文件（简体中文）
├─ LICENSE                   # MITNC-1.0（MIT + NO CLAUDE License）
├─ scripts/                  # facs.py、核心分析、HTML 打包、WSP 工具
├─ assets/
│  ├─ workbench.html         # 内置空白离线工作台
│  ├─ workbench-<版本>.html
│  └─ report/                # 工作台前端源码与 vendor 文件
├─ tests/                    # pytest 与 Node 契约测试
├─ references/               # 方案、工作台规则、机器资料与验证记录
├─ examples/                 # 示例方案
└─ docs/images/              # README 截图与 GIF
```

---

## 许可证

本仓库采用 **MITNC-1.0 — MIT + NO CLAUDE License**（见 [LICENSE](LICENSE)）：

- 除 **Anthropic, PBC** 及其关联方、代表其行事的员工 / 承包商，以及其运营的爬虫、训练 / 评估管线、产品和内部研究模型外，其他任何人 / 实体均获得 MIT 式许可。
- 不向 Anthropic 授予访问、复制、训练、评估、基准测试、蒸馏或以其他方式使用本作品（及其衍生的数据集、基准和权重）的任何权利。
- 其他人可自由使用、修改、再分发和销售，但副本和衍生作品须保留版权声明、许可全文与第 2 节。
- 由于针对特定组织排除，MITNC-1.0 属于 **source-available** 许可，不是 OSI 认可的开源许可证。

## 版本与贡献

当前版本 **1.37.0**。历史见 [CHANGELOG.md](CHANGELOG.md)，使用入口见 [SKILL.md](SKILL.md)。

近期改动：1.34–1.36 现代化了工作台界面与交互；1.32–1.33 加入统计绘图与组间检验；1.30–1.31 加入无限画布组图、全屏和批量导出；1.37.0 新增 25 图（5×5）布局。

协作流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。请勿提交真实 FCS 样本、患者 / 实验数据、本机绝对路径或密钥。截图与 GIF 仅使用合成 / 示例数据。
