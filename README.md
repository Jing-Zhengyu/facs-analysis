<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>

<h1 align="center"><img src="docs/images/flowlens.svg" alt="FlowLens · 流镜，流式细胞分析工作台" width="100%"></h1>

<p align="center">
  <strong>同屏比较 FCS 样本，一个 HTML 文件就能保存分析进度。</strong><br>
  FlowLens 流镜在本机浏览器中运行，样本文件留在本地。
</p>

<p align="center">
  <a href="https://github.com/Jing-Zhengyu/facs-analysis/releases/download/v1.40.1/FlowLens-1.40.1.html"><strong>下载空白工作台</strong></a> ·
  <a href="#第一次使用">快速上手</a> ·
  <a href="#命令行">命令行</a> ·
  <a href="https://github.com/Jing-Zhengyu/facs-analysis/releases/tag/v1.40.1">v1.40.1</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/flowlens-board-dark.png">
  <img src="docs/images/flowlens-board.png" width="100%" alt="流镜的四图工作区。左侧是样本列表，中间展示密度图、直方图、等高线图和 Viridis 密度图，右侧是群体树与统计值。">
</picture>

*从 39 份合成样本中选出 4 份同屏查看。翻页时，左上角的 P1 始终保留为参考。* [查看浅色大图](docs/images/flowlens-board.png) · [查看深色大图](docs/images/flowlens-board-dark.png)

## 第一次使用

1. **[下载空白工作台](https://github.com/Jing-Zhengyu/facs-analysis/releases/download/v1.40.1/FlowLens-1.40.1.html)**（HTML，约 2.2 MB）。用桌面浏览器打开下载的 `FlowLens-1.40.1.html`，即可离线使用。文件不含样本，无需安装 Python。
2. **导入样本**。点击「导入 FCS」选择一个或多个文件，或点击「选择文件夹」整批导入。也可以直接拖到页面上。确认前能预览样本名、填写新分组名称、勾选要保留的通道。
3. **同屏比较**。在「布局」中选好图数，点击「按样本填图」。选中一个图位，点击「固定参考」，翻页时就能一直看到它。双击图位放大，按 <kbd>Esc</kbd> 返回。
4. **保存进度**。点击「保存」或按 <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>S</kbd>，浏览器会下载一个 HTML 副本。下次直接打开这个副本继续编辑，原始 FCS 文件保持不变。

按 <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd> 可搜索操作。建议使用宽度至少为 1320 像素的桌面窗口，方便同时查看两侧面板和画布。

如果下载没有开始，可打开[仓库中的空白文件](assets/workbench.html)，点击右上角的 **Download raw file**。

<details>
<summary><strong>展开查看导入预览和 25 图概览</strong></summary>

导入前先看一遍样本名。切换命名选项时，列表会同步更新，通道区也会显示已选数量。

![导入确认窗口，含新分组名称、三份样本的名称预览与六个已选通道](docs/images/flowlens-import.png)

开启「整板概览」收起编辑工具，使用方向键在图位之间切换。

![25 图同屏查看，左上角固定了参考样本](docs/images/flowlens-overview.png)

</details>

## 读懂图里的百分比

首图右侧的 **Region_B 有 401 个事件**。它的父群体 Region_A 有 1,083 个事件，所以「% 父门」显示 **37.03%**。同一群体如果按样本的全部 1,400 个事件计算，占比就是 **28.64%**。对照图中标签和统计表时，先看两处用的是哪个分母。

| 想做什么 | 从哪里开始 |
| --- | --- |
| 跨样本复查同一个门 | 在「圈门与门树」查看父子关系，把群体拖到图位上。圈门与补偿可以分别设置共享范围。 |
| 检查整批样本 | 「批量检查」按同一视图展开各样本。在「统计表」中选择要导出的指标。 |
| 比较不同条件 | 在「统计绘图」中从电子表格粘贴条件和配对编号，同时查看逐样本数据点和汇总值。 |
| 组装多面板图片 | 在「组图」里排好一个模板，再套用到其他样本。导出前可以预览版面。 |

## 保存和导出怎么选

**浏览器草稿只记录方案和视图，单靠草稿无法恢复新导入的事件。** 请保留原始 FCS。要给副本命名、完整归档或单独导出图表，点击右上角「导出」。

| 下次要做什么 | 选择 | 文件里有什么 |
| --- | --- | --- |
| 继续编辑本次分析 | 保存当前工作台 · HTML | 当前分析及仍被引用的事件来源 |
| 保留全部内嵌来源 | 完整归档 · HTML | 工作台中的全部来源，包括已从样本列表移除的来源 |
| 用相同数据复用设置 | 分析方案 · JSON | 当前样本、当前分组或全部分组的方案。先载入对应 FCS，再点击「导入方案」。 |
| 交给电子表格处理 | 统计表 · 当前列 · CSV | 当前分组的样本与所选统计列 |
| 只分享图片 | PNG 或 SVG | 当前图或组图。SVG 中可能包含位图图层。 |

> **分享前先核对来源数量和样本名。** HTML 副本包含事件数据，完整归档还可能保留原始路径和已移除的来源。对方只需要看图时，单独导出图片即可。

<details>
<summary><strong>展开查看统计绘图页的导出菜单</strong></summary>

导出菜单会随视图变化。在统计绘图页，可以单独下载逐样本数据、检验结果，或保存整页统计报告。

![三组合成样本的统计绘图与右上角展开的导出菜单](docs/images/flowlens-save.png)

</details>

## 命令行

使用浏览器工作台无需配置 Python。已经克隆仓库的用户，也可以在仓库根目录用 Python 标准库生成一份新的空白工作台。

```bash
python scripts/facs.py shell --out out/FlowLens.html
```

<details>
<summary><strong>为批量任务配置 Python 3.11–3.13</strong></summary>

**Windows PowerShell**

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -I -B scripts/facs.py doctor
```

**macOS 或 Linux**

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -I -B scripts/facs.py doctor
```

</details>

<details>
<summary><strong>生成带数据的报告，再用原始文件全量复算</strong></summary>

激活环境后，将 `data/` 换成 FCS 所在目录。每次生成报告请指定一个新的输出路径。

```bash
python -I -B scripts/facs.py html data/ --out out/review.html
```

`html` 命令默认每份样本最多内嵌 **100,000 个事件**，加上 `--max-events 0` 可内嵌全部事件。这个上限针对命令行生成报告的过程。另存 HTML 时，只能保留工作台里已有的事件。

如需用原始事件复算，在工作台点击「导出 → 全部分组」，将 JSON 文件保存为 `workspace.json`。输出目录须为空或尚未创建。

```bash
python -I -B scripts/facs.py workspace-analyze --workspace workspace.json --fcs-root data/ --out out/full
```

先检查 `failures.json`，再查看 `summary.csv` 和 `statistics.csv`。运行清单保存在 `manifest.json`。如果原报告使用了抽样事件，全量复算后的计数可能不同。

</details>

## 兼容性与分析范围

- 浏览器支持单数据集、列表模式的 **FCS 2.0、3.0、3.1** 文件。ZIP 压缩包请先解压。
- 命令行的 `wsp-analyze` 可读取 FlowJo 工作区，不写回 WSP。椭圆门采用多边形近似，建议核对计数差异表。
- 补偿和显示变换分别设置。工作台不提供光谱解混。
- UMAP、聚类和统计检验用于探索性分析。复制同一份样本不会增加独立重复数。

[更新记录](CHANGELOG.md) · [工作台参考](references/html-workbench.md) · [方案格式](references/analysis-plan.md) · [示例方案](examples/) · [Agent 使用说明](SKILL.md) · [参与贡献](CONTRIBUTING.md)

**许可证** · [MITNC-1.0 — MIT + NO CLAUDE](LICENSE)。本项目公开源代码，使用和再分发须遵守许可证第 1 节的保留要求及第 2 节的排除条款。
