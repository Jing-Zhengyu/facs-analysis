<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>

<h1 align="center"><img src="docs/images/flowlens.svg" alt="FlowLens · Flow cytometry workbench" width="100%"></h1>

<p align="center">
  <strong>Compare FCS samples and save your editable analysis in one HTML file.</strong><br>
  FlowLens runs in your desktop browser. Your files stay on your computer.
</p>

<p align="center">
  <a href="https://github.com/Jing-Zhengyu/facs-analysis/releases/download/v1.40.1/FlowLens-1.40.1.html"><strong>Download HTML</strong></a> ·
  <a href="#first-session">Quick start</a> ·
  <a href="#command-line">CLI</a> ·
  <a href="https://github.com/Jing-Zhengyu/facs-analysis/releases/tag/v1.40.1">v1.40.1</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/flowlens-board-dark.png">
  <img src="docs/images/flowlens-board.png" width="100%" alt="FlowLens showing four synthetic samples as a density plot, a histogram, a contour plot and a Viridis density plot. The sample list is on the left and population counts are on the right.">
</picture>

*Four of 39 synthetic samples. P1 stays pinned as the reference while you page through the others.* [Light view](docs/images/flowlens-board.png) · [Dark view](docs/images/flowlens-board-dark.png)

## First session

1. **[Download the blank workbench](https://github.com/Jing-Zhengyu/facs-analysis/releases/download/v1.40.1/FlowLens-1.40.1.html)** (HTML, 2.2 MB). Open `FlowLens-1.40.1.html` in a desktop browser. The file contains no samples and works offline without Python.
2. **Bring in your files.** Click **导入 FCS** for individual files or **选择文件夹** for a folder. You can also drop either onto the page. Preview sample names, set a group name and check the selected channels before confirming.
3. **Compare samples.** Pick a layout under **布局**, then click **按样本填图** to fill the board in sample-list order. Select a panel and click **固定参考** to keep it in view. Double-click a panel to enlarge it and press <kbd>Esc</kbd> to return.
4. **Keep your work.** Click **保存** or press <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>S</kbd>. Open the downloaded HTML copy to resume editing. The original FCS files stay unchanged.

The workbench interface is in Simplified Chinese. Use <kbd>Ctrl</kbd> / <kbd>⌘</kbd> + <kbd>K</kbd> for quick actions. A desktop window at least 1320 pixels wide fits the full workspace.

If the download does not start, open [workbench.html in the repository](assets/workbench.html) and click **Download raw file**.

<details>
<summary><strong>See the import preview and the 25-panel board</strong></summary>

The preview shows how each sample will be named. The channel count updates as you select or clear channels.

![Import dialog with a new group name, three sample names and six selected channels](docs/images/flowlens-import.png)

**整板概览** hides editing controls so you can scan a larger batch. Use the arrow keys to move between panels.

![Twenty-five panels with a pinned reference in the top left](docs/images/flowlens-overview.png)

</details>

## Reading a result

In the screenshot above, **Region_B contains 401 events**. The population tree shows **37.03%** because its parent, Region_A, contains 1,083 events. Relative to all 1,400 events in the sample, the same population is **28.64%**. Check the denominator when comparing a plot label with a table.

| Task | Where to look |
| --- | --- |
| Review a gate across samples | **圈门与门树** shows the hierarchy. Drag a population onto a panel to display it. Gating and compensation can be shared independently. |
| Check a batch | **批量检查** shows the same view across the group. **统计表** lets you choose the measurements to export. |
| Compare conditions | **统计绘图** accepts condition labels and pairing keys pasted from a spreadsheet. Inspect individual sample points alongside the summary. |
| Assemble a figure | In **组图**, arrange plots once, reuse the layout across samples and preview the result before exporting. |

## Which file should I keep?

**A browser draft stores settings and views. It cannot restore newly imported events on its own.** Keep the original FCS files, and use **导出** to name a copy or choose another format.

| What you need | Choose | What travels with the file |
| --- | --- | --- |
| Reopen and edit the analysis | **保存当前工作台** · HTML | Current analysis and the event sources it still references |
| Keep every embedded source | **完整归档** · HTML | All sources in the workbench, including those removed from the sample list |
| Reuse settings with matching data | **分析方案** · JSON | Settings for a sample, a group or the whole workspace. Load the corresponding FCS files before using **导入方案**. |
| Work in a spreadsheet | **统计表 · 当前列** · CSV | Rows for the current group with the selected columns |
| Share a figure | **PNG** or **SVG** | A rendered image. SVG files may contain raster layers. |

> **Before sharing** check source counts and sample names. HTML copies contain event data. A full archive can also retain original paths and removed sources. If only a chart is needed, export the chart.

<details>
<summary><strong>See the export menu in the statistics view</strong></summary>

The export menu follows the active view. Here it offers sample values, test results and a standalone statistics page alongside the workbench save options.

![Statistics view with three synthetic groups and the export menu open](docs/images/flowlens-save.png)

</details>

## Command line

The Python CLI is optional. From the repository root, create a fresh blank copy with the standard library alone.

```bash
python scripts/facs.py shell --out out/FlowLens.html
```

<details>
<summary><strong>Set up Python 3.11–3.13 for batch work</strong></summary>

**Windows PowerShell**

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -I -B scripts/facs.py doctor
```

**macOS or Linux**

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python -I -B scripts/facs.py doctor
```

</details>

<details>
<summary><strong>Build a report and recalculate against the original files</strong></summary>

With the environment active, replace `data/` with your FCS directory. Use a new output path for each report.

```bash
python -I -B scripts/facs.py html data/ --out out/review.html
```

The `html` command embeds up to **100,000 events per sample** by default. Use `--max-events 0` for all events. This cap applies to the CLI report builder. A saved HTML copy can only carry events already in the workbench.

To recalculate on the original events, choose **导出 → 全部分组** and save the JSON as `workspace.json`. Supply a new or empty output directory.

```bash
python -I -B scripts/facs.py workspace-analyze --workspace workspace.json --fcs-root data/ --out out/full
```

Check `failures.json` before using `summary.csv` and `statistics.csv`. The run also writes `manifest.json`. Counts can change if the original report used a subset of events.

</details>

## Compatibility and scope

- The browser reads single-dataset, list-mode **FCS 2.0, 3.0 and 3.1** files. Extract ZIP archives first.
- The CLI can read FlowJo workspaces with `wsp-analyze`. It does not write back to WSP. Review count differences, particularly for ellipse gates approximated by polygons.
- Compensation and display transforms are separate controls. Spectral unmixing is outside the scope of this project.
- UMAP, clustering and statistical tests are exploratory. Copies of the same sample do not add independent replicates.

[Changelog](CHANGELOG.md) · [Workbench reference](references/html-workbench.md) · [Plan format](references/analysis-plan.md) · [Example plans](examples/) · [Agent instructions](SKILL.md) · [Contributing](CONTRIBUTING.md)

**License** · [MITNC-1.0 — MIT + NO CLAUDE](LICENSE). This source-available license includes redistribution requirements in Section 1 and exclusions in Section 2.
