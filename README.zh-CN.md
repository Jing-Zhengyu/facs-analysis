<div align="center">

[English](README.md) · **简体中文**

# FACS Analysis · 离线流式细胞术工作台

**FCS → 圈门 → 统计 → 组间检验 → 出版级组图，全在一个可分享的 HTML 文件里完成**

`v1.37.0` · Python 3.11–3.13 · Windows / macOS / Linux · 完全离线 · 无许可证依赖

[![Version](https://img.shields.io/badge/version-1.37.0-2563eb?style=flat-square)](#)
[![Python](https://img.shields.io/badge/Python-3.11%20%7C%203.12%20%7C%203.13-3776ab?style=flat-square)](#)
[![Platform](https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square)](#)
[![Offline](https://img.shields.io/badge/network-none-brightgreen?style=flat-square)](#)
[![License](https://img.shields.io/badge/license-Noncommercial%20(source--available)-orange?style=flat-square)](LICENSE)

</div>

![FACS 离线工作台 25 图总览](docs/images/hero.webp)

> 把桌面流式软件里反复点出来的分析，搬进一个**单文件离线 HTML 工作台**：双击打开、发给合作者继续圈门、在页面里直接做组间检验、一键排成整版图；同一条流程也能用命令行和 JSON 方案跑成可复现的批处理。

---

## 为什么选它：与 FlowJo 典型工作流的对比

| 场景 | FlowJo 桌面版（常见工作流） | 本工具 |
| --- | --- | --- |
| **安装与授权** | 安装桌面软件并激活商业许可证；换机、多人使用需管理授权 | 空白工作台是单个 HTML，双击浏览器打开；CLI 只需 Python 3.11–3.13；**无许可证、无账号** |
| **分享分析** | 交互式改门、继续分析通常仍需完整 FlowJo 许可；常以静态图 / PDF / 工作区文件交付 | **把 HTML 发给对方**，浏览器打开即可看门、改门、看统计；文件自带事件、脚本与样式，离线可用、无网络请求 |
| **平台** | Windows / macOS 桌面 | Windows / macOS / Linux；浏览器 + Python，无原生扩展依赖 |
| **批量看图与对比** | 在 GUI 中手工切换样本窗口 | 一次导入整组样本；**批量检查**缩略图墙；**9 / 12 / 20 / 25 / 36 图**多面板并排；组图模板一键铺到全部样本 |
| **组间统计** | 统计表通常导出到 Prism / Excel / R 再做检验 | **页面内直接完成**：Mann-Whitney U、Wilcoxon 符号秩、Welch t、配对 t、Kruskal-Wallis、两两 BH 校正、效应量、箱线 / 小提琴图，导出 CSV / SVG / PNG |
| **可复现与自动化** | 以 GUI 操作为主；批处理和自动化常依赖插件或外部脚本 | 门 / 补偿 / 变换全部写入 JSON 方案；CLI 可批处理；**来源 SHA-256、版本、抽样量、门分母**写入 manifest；工作台导出的门可回到 Python 用原 FCS 全事件复算 |
| **降维与聚类** | 通常借助插件或外部工具 | 工作台内**离线 UMAP + 高维 k-means++**（内嵌 `umap-js` 1.4.0，不联网）；聚类结果可继续做局部圈门与 subset 分支分析 |
| **读已有 FlowJo 策略** | 原生 | `wsp-analyze` / `wsp-report` 可读取 FlowJo WSP，按原门树 / 补偿 / 变换复算并逐门对比原计数（只读，不写回） |
| **数据透明度** | 依赖界面中的当前状态 | 明确区分 `raw` / `comp` / `transformed`；补偿 `none` / `embedded` / `custom` 显式选择；事件范围、抽样、分母、对照逐项写明，不静默抽样、不假 0% |
| **费用** | 商业许可 | 团队内部使用，无额外许可成本 |

> **说明**：FlowJo 是 BD 的商标。表中描述的是桌面版常见使用方式，具体功能随版本、模块与插件不同，本表不是性能基准测试。本工具的目标是覆盖日常 FACS 分析、报告与共享，而不是替代 FlowJo 的全部模块。

---

## 一图看懂：一个 HTML 文件里有什么

![25 图布局与门树](docs/images/hero.webp)

- **左侧样本栏**：按组管理样本、搜索筛选、多选、复制与拖动排序；同组共享门树，组间相互独立。
- **中间画布**：伪彩密度 / 等高线 / 点图 / 直方图；单图、4 图、9 图、12 图、20 图、25 图、36 图；上图为 1920×1080 全屏视口下的 25 图（5×5）布局：每个样本一行、每个门一列（全部事件 / cells / GFP+ / RFP+ / GFP+RFP+），向下滚动查看全部 25 个面板；拖入群体即可把对应视图放进任意图位。
- **圈门工具**：多边形、手绘、矩形、椭圆、排除、追踪、数值精确建门、四象限、直方图范围门、二分门；支持拖动修改、撤销 / 重做。
- **右侧群体栏**：实时显示 `N` 与 `% 父门`；点击查看统计、拖动到图位或图布；选中任意门修改名称、分母、强度通道。
- **底部工作区**：圈门树、批量检查、统计表、统计绘图、合并绘图、组图。

多图布局工具栏右侧的三个开关：

| 开关 | 默认 | 作用 | 什么时候取消 / 勾选 |
| --- | --- | --- | --- |
| **分群应用到所有样品** | 勾选 | 勾选时当前分组的门方案统一应用到组内全部样本：在任意图位建门、改门、删门，组内所有样本同步使用同一套门。取消后启用逐样本方案，每个样本保留自己的门，可分别设阈值或门。 | 样本需要单独阈值 / 探索不同门策略时取消；重新勾选会用当前活动样本的方案**覆盖整组**并清掉其它样本的独立方案（可撤销，撤销可恢复）。 |
| **自动填充子图** | 勾选 | 多图布局下，点「进入群体」进入子群体（单图中也可双击门）时，自动把子群体视图放进下一个可见空图位（先列后行、从左到右），父图保持不变；图位已满时替换当前活动图。 | 想手动控制每个图位放什么图时取消；取消后进入群体只改当前图位，其他图位需自己拖入或「添加图」。 |
| **同步切换** | 未勾选 | 勾选后，在图位里切换样本（翻页箭头、样本下拉或键盘 `[` `]`）时，同组中所有显示同一样本的图位一起切到目标样本；未勾选的图位、其它分组不受影响。 | 想整板比较同一批样本时勾选；只想换单个图位时保持未勾选。 |

三者都作用于**当前分组的多图布局**，状态随草稿和另存 HTML 保存，不改变门、补偿或统计数值。

---

## 主要能力

### 1. 图形随切随看，操作无需记忆

| 图形类型一键切换 | `Ctrl / ⌘ + K` 快速操作 |
| --- | --- |
| <img src="docs/images/plot-types.gif" width="430" alt="伪彩密度、等高线、点图、直方图切换"> | <img src="docs/images/quick-actions.gif" width="430" alt="快速操作面板执行命令"> |
| 伪彩密度 / 等高线 / 点图 / 直方图，切换即时重绘；轴、门与统计不变。 | 搜索并执行已有操作；支持中文输入、方向键与 Enter。 |

### 2. 批量检查与统计绘图

![批量检查](docs/images/batch-check.png)

- 一次查看整组样本缩略图，标注每个样本的群体 `N` 与 `% 父门`；整组导出 PNG。
- 样本多时可切换 12 / 20 / 25 / 36 图布局，自动填充新图位，支持同步切换样本。

![统计绘图](docs/images/stats-plot.png)

- 在页面内直接比较两组或多组：**指标**可选 `% 父门`、`% 全部事件`、事件数、Median、Mean、Geo mean、P25 / P75、SD、CV、Robust CV。
- **图型**：柱 + 个体点、点图、箱线图、小提琴图；多指标可选分图或同图。
- **检验**：Mann-Whitney U、Wilcoxon 符号秩、Welch t、配对 t、Kruskal-Wallis 与两两事后检验（BH 校正），给出效应量、`p`、`p 校正` 与 `n`。
- 同源逻辑副本自动去重；`n < 3` 只显示描述统计并明确提示；设计、条件与选项随草稿和另存 HTML 保存。
- 数据 CSV、检验 CSV、图 SVG、图 PNG 一键导出。

### 3. 组图 / 版面：从「能看的图」到「能投稿的图」

| 模板编辑：拖入群体、连线、对齐 | 全部样品：一套模板铺开整组样本 |
| --- | --- |
| <img src="docs/images/layout-editor.png" width="430" alt="组图版面编辑器"> | <img src="docs/images/layout-all-samples.png" width="430" alt="全部样品组图"> |
| 拖入群体即建图；父子群体自动连线；支持对齐 / 分布、层级、网格线、抓手平移、缩放；文本、统计标注、面板字母可编辑。 | 一套模板一键应用到全部样本，自动网格排列；可整体移动、缩放、调整行列距；导出按内容包围盒裁切。 |

- 导出 **SVG**（轴、文字、门、标注、连线为矢量）与 **PNG**（1× / 2× / 3×）。
- 画布无边界，支持负坐标；元素与样品块可移动、等比例缩放、锁定 / 隐藏。

### 4. 补偿、变换与通道身份

![补偿设置](docs/images/compensation.png)

- 支持 FCS 内嵌 `SPILL` / `SPILLOVER`、自定义矩阵，以及「无补偿」显式声明；`already_compensated` 时拒绝二次补偿。
- 补偿矩阵以百分数编辑（2 位小数显示、保留未编辑值完整精度），有符号热图；矩阵行 = 串色来源，列 = 扣除目标，`comp = raw @ inv(S)` 多通道联立求解。
- 补偿预览：未补偿 vs 候选并排显示，固定每物理来源最多 3000 个内嵌事件抽样，按需「重新适配预览范围」，应用前逐一校验来源。
- 通道统一显示 `PnS (PnN)`；兼容 `$PnN` 不是染料名的导出（如 Thermo / Attune 的 `BL1-A` / `YL1-A`）；按发射峰或滤光片中心配色。
- 变换支持 `logicle`、`hyperlog`、FlowJo `biex`、`asinh`、`log10`、`linear`（HTML 工作台支持 linear / log10 / asinh / logicle，遇 hyperlog / biex 明确提示）。

### 5. 离线 UMAP 与探索聚类

![UMAP 降维与聚类](docs/images/umap.png)

- 当前组全部样本共同运行一次：固定 seed 平衡抽样（默认上限 3000，事件不足不补），z-score + 高维 k-means++ + UMAP 2D。
- 支持按 Cluster / 通道 / 样本 / 分组着色；点击图例选择整个 cluster；导出所选事件 CSV、完整 CSV / JSON / PNG。
- 在 UMAP 上圈出的群体可「进入群体」继续做普通通道圈门与统计，形成独立的 subset 分支，不污染原组方案。

### 6. 批量导入与工作台内操作

- 导入 FCS 时可选择通道子集；批量导入按文件名自然顺序编号；支持「再次导入」同一来源新建逻辑条目。
- 拖放文件 / 文件夹；同组共享门与视图，切换分组时各组的布局与图位各自保留。
- 草稿自动保存在本机浏览器（只保存方案与视图）；「另存为 HTML」会把事件、方案、分组、视图、UMAP 与合并分析状态一起打包，可离线重开。
- 撤销 / 重做覆盖建门、移动、删除、组图编辑、统计条件修改等操作。
- 深浅外观、主题色、舒适 / 紧凑界面密度；最小宽度 1320px 的桌面布局（不做手机适配）。

---

## 快速开始

### 方式 A：零安装，先打开空白工作台

```bash
# 只需要系统自带的 Python 3.11+（shell 只导入标准库，不需要 numpy / flowkit / 网络）
python scripts/facs.py shell --out out/facs-workbench.html
```

双击 `out/facs-workbench.html` 即可使用；在页面里点「导入 FCS」或直接把 FCS 文件 / 文件夹拖进去。

### 方式 B：安装环境，用 CLI 生成带数据的离线工作台

**Windows（PowerShell）**

```powershell
pwsh -File scripts/setup.ps1
$py = ".venv/Scripts/python.exe"
& $py -I -B scripts/facs.py doctor

# 给出 FCS 目录，默认生成带事件的自包含 HTML 工作台（不补偿）
& $py -I -B scripts/facs.py html '<FCS目录或单个文件>' `
  --out out/report.html --compensation none --max-events 100000 --title '流式分析工作台'
```

**macOS / Linux**

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -I -B scripts/facs.py html '<FCS目录或单个文件>' \
  --out out/report.html --compensation none --max-events 100000 --title '流式分析工作台'
```

- `--max-events` 是**每样本内嵌事件上限**（默认 100000）；`--max-events 0` 表示全量内嵌。浏览器里的统计与检验只代表内嵌事件，需要原 FCS 全量结果请用 `workspace-analyze`。
- 有已确认的 JSON 方案时使用 `--plan '<方案.json>'` 并省略 `--compensation`，保留方案中的补偿与变换。
- 已确认应使用 FCS 内嵌补偿矩阵时，显式指定 `--compensation embedded`（不指定时默认 `none`，即使存在 SPILL 也会提示未启用）。

### 方式 C：沿用自己的 FlowJo WSP

```bash
.venv/bin/python -I -B scripts/facs.py wsp-analyze '<analysis.wsp>' \
  --fcs-root '<对应 FCS 目录>' --out out/wsp_run
```

输出原门树 / 补偿 / 变换下的全量复算结果、逐门计数差异与不支持项；详见 [WSP 参考](references/analysis-plan.md)（WSP 只读复算，不承诺无损写回）。

---

## 常用命令对照

| 我想做 | 命令 | 说明 |
| --- | --- | --- |
| 生成空白离线工作台 | `facs.py shell --out out/workbench.html` | 只复制内置工作台；不需要安装依赖 |
| 带数据生成离线工作台 | `facs.py html <FCS…> --out out/report.html` | 无方案时自动读 PnN / PnS、设置 Logicle 与初始坐标轴 |
| 对原 FCS 全事件批量统计 | `facs.py analyze <FCS…> --plan plan.json --out run/` | 导出各门 count、`%parent`、`%total`、强度 CSV 与 PNG |
| 工作台方案回到全量复算 | `facs.py workspace-analyze --workspace exported_workspace.json --fcs-root <FCS目录> --out full_run/` | 按 SHA-256 定位原文件，逐 entry 复算全部原始事件 |
| 复现 FlowJo WSP | `facs.py wsp-analyze <analysis.wsp> --fcs-root <FCS目录> --out out/wsp_run` | 保留支持的门 / 补偿 / 变换，列出差异 |
| 对照阈值与敏感性 | `facs.py threshold` / `facs.py sensitivity` | 阴性 / FMO 对照必须明确 |
| 多组叠图 | `facs.py overlay <FCS…> --plan plan.json --gate live --channel GFP --out GFP_overlay.png` | 共享 bins 直方图 |
| 导出指定门事件 | `facs.py export-events` | 指定门与通道的 CSV |
| 探索性 PCA / UMAP | `facs.py explore` | Python UMAP 为可选依赖；不自动命名细胞类型 |
| 质量检查 | `facs.py inspect <FCS目录> --out metadata.json` | 仅读取 TEXT 元数据，不载入事件 |

程序入口：`python -I -B scripts/facs.py --help`。方案字段与门几何见 [分析方案参考](references/analysis-plan.md)，工作台交互细节见 [工作台参考](references/html-workbench.md)。

---

## 可复现的数据流

1. **查看 / 圈门**：`facs.py html` 生成自包含工作台，在浏览器中完成圈门、补偿、批量检查与统计绘图。
2. **导出方案**：工作台「保存 / 导出」导出 `workspace.json`（`format: facs-workspace-1`，包含分组、逻辑条目与各组 plan）。
3. **原 FCS 全量复算**：

   ```bash
   .venv/bin/python -I -B scripts/facs.py workspace-analyze \
     --workspace out/exported_workspace.json --fcs-root /data/fcs --out out/full_run
   ```

   输出 `workspace.json`、`summary.csv`、`statistics.csv`、`failures.json`、`manifest.json` 与逐 entry 结果；manifest 记录来源 SHA、分析前后指纹、软件版本、方案哈希与成功 / 失败数。退出码 `0` 全成功、`2` 有 entry 失败、`1` 命令错误。

4. **脚本化与版本管理**：所有方案都是可读 JSON（`schema_version: 1`），可与样本组别、重复、对照阈值一起纳入 Git。

---

## 适合的场景

- 报告基因 / 敲入：GFP / RFP / BFP 阳性率、MFI、多批次比较。
- 免疫分群：CD4 / CD8 / 标记物象限分析、组间比例与强度检验。
- CRISPR 筛选复核：批量样本单细胞门、阳性门百分比统计、组图。
- 实验室共享：给合作者一个离线 HTML，对方无需安装软件、无需许可证即可查看和继续圈门。
- 已有 FlowJo 工作区：用 `wsp-analyze` 复算并核对差异，逐步迁移到可编程方案。

---

## 测试与质量

- Python 回归：`python -m pytest tests -q`；前端契约测试使用 Node.js（`tests/*.cjs`）。
- GitHub Actions 在 Windows 与 Ubuntu 上运行完整回归（见 `.github/workflows/tests.yml`）。
- 每个版本的行为变化、验证记录与边界见 [CHANGELOG.md](CHANGELOG.md) 与 `references/*-validation.md`。
- 输出目录默认要求新建 / 为空，不覆盖已有运行；CSV / JSON / manifest 带版本与指纹。

```bash
TASK="$(mktemp -d)"
.venv/bin/python -I -B -m pytest tests -q \
  --basetemp="$TASK/run" -o cache_dir="$TASK/pytest_cache"
```

---

## 当前边界（诚实说明）

- **WSP 只读**：不直接编辑或无损写回 FlowJo WSP；导入的 FlowJo 椭圆门由 FlowKit 近似为多边形，计数可能与原记录不同，请查看差异表。FlowJo biex / WSP log 策略当前不强行导出 GatingML。
- **不做光谱解混**：不提供 AutoSpill、SSM 或光谱解混；单染候选由显式阳 / 阴门控中位数差辅助生成，不能替代实验对照，也不保证跨批适用。
- **事件范围透明但不等于全量**：HTML 默认每样本最多内嵌 100,000 事件，浏览器统计 / 检验 / 批量检查只代表内嵌事件；需要原文件全量请用 `--max-events 0` 或 `workspace-analyze`。补偿快速预览与 UMAP 另有各自抽样上限，界面会逐项标注。
- **统计检验是探索性的**：组间检验需要实验设计与生物学重复；同一原 FCS 的逻辑副本不增加重复，跨条件同源会被标记；`n < 3` 不做检验。
- **UMAP / 聚类不是结论**：聚类编号不代表细胞类型；z-score 仅拟合本次抽样；不自动命名细胞类型或建门。
- **浏览器导入范围**：支持单 list-mode FCS 2.0 / 3.0 / 3.1（整数 8/16/32 位、F32、D64；指定字节序），不支持 ASCII、bit-packed、多数据集、补充 TEXT 或压缩包；ZIP 请先用 `facs.py unpack` 解开。
- **桌面布局**：以桌面浏览器为主，最小宽度 1320px，不做手机适配。
- **不是 FlowJo 全功能替代**：覆盖日常圈门、补偿、统计、组图与共享；特殊模块（光谱流式、复杂插件、WSP 写回）仍建议保留原软件流程。

---

## 仓库结构

```text
facs-analysis/
├─ SKILL.md                  # Agent / 使用端入口与版本说明
├─ CHANGELOG.md              # 完整版本记录与验证结果
├─ README.md                 # English README（默认）
├─ README.zh-CN.md           # 本文件（简体中文）
├─ LICENSE                   # FACS Analysis Noncommercial License 1.0
├─ scripts/                  # facs.py 与核心分析、HTML 打包、WSP 工具
├─ assets/
│  ├─ workbench.html         # 内置空白离线工作台（单文件）
│  ├─ workbench-<版本>.html  # 带版本号的历史副本
│  └─ report/                # 工作台前端源码（JS / CSS / 模板 / vendor）
├─ tests/                    # pytest 与 Node 契约测试
├─ references/               # 方案、工作台规则、机器参考与验证记录
├─ examples/                 # 示例方案
└─ docs/images/              # README 截图与 GIF
```

---

## 版本与更新记录

当前版本 **1.37.0**。完整历史（功能说明、验证记录、边界变更）见 [CHANGELOG.md](CHANGELOG.md)；使用端版本摘要见 [SKILL.md](SKILL.md)。

近期重点：1.34–1.36 系列完成工作台视觉与交互现代化（深浅主题、快速操作 `Ctrl / ⌘ + K`、样本筛选与展开收起、界面密度、状态徽标），并持续修复批量导入、撤销 / 重做、组图编辑与渲染问题；1.32–1.33 加入跨分组统计绘图与组间检验；1.30–1.31 完成无限画布组图、全屏、批量导出与组图模板。

## 许可证

本项目采用 [FACS Analysis Noncommercial License 1.0](LICENSE)：

- 允许个人及非营利科研 / 教育机构用于**非商业研究、教学与内部评估**；
- **商业用途**需事先取得版权持有人书面许可；
- **明确不向 Anthropic PBC 及其关联方授予任何权利**，并禁止其为任何目的（包括 AI 模型评估、训练、微调或测试）访问、复制、修改、分发或使用本软件；
- 衍生作品须保留相同许可与版权声明；
- 这是自定义的源码可见（source-available）非商业许可，**不是 OSI 认可的开源许可证**；正式对外使用前建议按所在机构要求做法律审阅。

商业授权或其它未明确允许的用途，请联系版权持有人。

## 贡献与第三方许可

- 协作流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。本仓库为私有开发仓库，请勿提交真实 FCS 样本、患者 / 实验数据、本机绝对路径或密钥。
- 工作台内嵌的第三方组件与许可见 `assets/report/vendor/licenses/` 与 [THIRD_PARTY.txt](assets/report/vendor/THIRD_PARTY.txt)；后端依赖见 `requirements.txt`。
- 截图与 GIF 使用合成 / 示例数据，仅用于界面演示，不代表任何真实实验结论。
