<div align="center">

**English** · [简体中文](README.zh-CN.md)

# FACS Analysis · Offline Flow Cytometry Workbench

**FCS → gating → statistics → between-group tests → publication-ready figures, all in one shareable HTML file**

`v1.37.0` · Python 3.11–3.13 · Windows / macOS / Linux · Fully offline · No license dependency

[![Version](https://img.shields.io/badge/version-1.37.0-2563eb?style=flat-square)](#)
[![Python](https://img.shields.io/badge/Python-3.11%20%7C%203.12%20%7C%203.13-3776ab?style=flat-square)](#)
[![Platform](https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square)](#)
[![Offline](https://img.shields.io/badge/network-none-brightgreen?style=flat-square)](#)
[![License](https://img.shields.io/badge/license-Noncommercial%20(source--available)-orange?style=flat-square)](LICENSE)

</div>

![FACS offline workbench — 25-panel overview](docs/images/hero.webp)

> Bring the analysis you keep clicking through in desktop flow software into a **single self-contained offline HTML workbench**: double-click to open it, send it to a collaborator to keep gating, run between-group tests right in the page, and lay out a full figure board in one click. The same workflow can also run as reproducible batch processing through the CLI and JSON plans.

---

## Why this tool: compared with a typical FlowJo desktop workflow

| Scenario | FlowJo desktop (typical workflow) | This tool |
| --- | --- | --- |
| **Install & licensing** | Install a desktop application and activate a commercial license; moving machines or sharing with several people needs license management | The blank workbench is a single HTML file — double-click and open in a browser; the CLI only needs Python 3.11–3.13; **no license, no account** |
| **Sharing an analysis** | Interactive re-gating and further analysis usually still require a full FlowJo license; results are often delivered as static figures / PDFs / workspace files | **Send the HTML file**; the recipient opens it in a browser to inspect gates, edit gates and read statistics. Events, scripts and styles are embedded — offline and free of network requests |
| **Platforms** | Windows / macOS desktop | Windows / macOS / Linux; browser + Python, no native extension dependency |
| **Batch review & comparison** | Manually switch sample windows in the GUI | Import a whole group at once; **batch check** thumbnail wall; **9 / 12 / 20 / 25 / 36-panel** boards side by side; one-click group-layout template for all samples |
| **Between-group statistics** | Tables are usually exported to Prism / Excel / R for testing | **Done inside the page**: Mann-Whitney U, Wilcoxon signed-rank, Welch t, paired t, Kruskal-Wallis, pairwise BH correction, effect sizes, box / violin plots, CSV / SVG / PNG export |
| **Reproducibility & automation** | Mostly GUI-driven; batch processing and automation often rely on plugins or external scripts | Gates / compensation / transforms are all written to JSON plans; batch processing via CLI; **source SHA-256, version, sample size and gate denominators** recorded in the manifest; gates exported from the workbench can be re-evaluated on all original FCS events in Python |
| **Dimensionality reduction & clustering** | Usually done through plugins or external tools | **Offline UMAP + high-dimensional k-means++** inside the workbench (`umap-js` 1.4.0 embedded, no network); clusters can be gated further into independent subset branches |
| **Reading existing FlowJo strategies** | Native | `wsp-analyze` / `wsp-report` read FlowJo WSP files, re-evaluate original gates / compensation / transforms and compare per-gate counts (read-only; no write-back) |
| **Data transparency** | Depends on the current state shown in the GUI | `raw` / `comp` / `transformed` are kept distinct; compensation is an explicit `none` / `embedded` / `custom` choice; event scope, sampling, denominators and controls are stated up front — no silent subsampling, no fake 0% |
| **Cost** | Commercial license | Internal lab use, no extra license cost |

> **Note**: FlowJo is a trademark of BD. The table describes common desktop workflows; features vary by version, module and plugin, and this is not a performance benchmark. The goal is to cover routine FACS analysis, reporting and sharing — not to replace every FlowJo module.

---

## At a glance: what is inside one HTML file

![25-panel layout and gate tree](docs/images/hero.webp)

- **Left sample rail**: organize samples by group, search and filter, multi-select, duplicate and reorder by dragging; samples in a group share a gate tree, groups are independent.
- **Center canvas**: pseudocolor density / contour / dot / histogram; single, 4, 9, 12, 20, 25 and 36-panel layouts. The screenshot above is the **25-panel (5×5)** layout in a 1920×1080 fullscreen viewport: one sample per row, one gate per column (All Events / cells / GFP+ / RFP+ / GFP+RFP+); scroll down to see all 25 panels. Drag a population to place its view in any slot.
- **Gating tools**: polygon, freehand, rectangle, ellipse, exclude, tracking, numeric precise gates, quadrants, histogram range, bisect; drag to edit, undo / redo.
- **Right population panel**: live `N` and `% of parent`; click to inspect statistics, drag to a plot or figure board; select any gate to rename, change denominator or intensity channel.
- **Bottom workspace**: gating tree, batch check, statistics table, statistics plotting, merge analysis, figure layout.

Three switches at the right of the multi-panel toolbar:

| Switch | Default | What it does | When to turn it off / on |
| --- | --- | --- | --- |
| **Apply gating to all samples** (分群应用到所有样品) | On | The group's gate plan is applied to every sample in the group: creating, editing or deleting a gate in any panel updates all samples in sync. Turning it off enables per-sample plans — each sample keeps its own gates and can use different thresholds or gates. | Turn off when samples need individual thresholds or different gating strategies. Turning it back on **overwrites the whole group** with the active sample's plan and clears other samples' independent plans (undoable; undo restores them). |
| **Auto-fill subplots** (自动填充子图) | On | In a multi-panel layout, clicking **Enter population** (or double-clicking a gate in single view) automatically places the child view into the next visible empty slot (column first, then row, left to right), keeping the parent plot. When no empty slot remains, it replaces the active plot. | Turn off when you want full manual control over every slot. With it off, entering a population changes only the current panel; other panels need a manual drag or **Add plot**. |
| **Sync sample switching** (同步切换) | Off | When switching samples in a panel (prev / next arrows, sample dropdown or keyboard `[` `]`), every matching panel in the same group that shows the same sample switches to the target sample. | Turn on to compare the same batch across the whole board; leave off to switch a single panel only. |

All three switches apply to the **multi-panel layout of the current group**, are saved with drafts and **Save as HTML**, and never change gates, compensation or statistics values.

---

## Main capabilities

### 1. Switch plot types instantly; no need to memorize menus

| One-click plot type switching | `Ctrl / ⌘ + K` quick actions |
| --- | --- |
| <img src="docs/images/plot-types.gif" width="430" alt="Switching between pseudocolor density, contour, dot and histogram"> | <img src="docs/images/quick-actions.gif" width="430" alt="Running commands from the quick-actions palette"> |
| Pseudocolor density / contour / dot / histogram redraw immediately; axes, gates and statistics stay unchanged. | Search and run existing commands; supports IME input, arrow keys and Enter. |

### 2. Batch check and statistics plotting

![Batch check](docs/images/batch-check.png)

- Review thumbnails of the whole group at once with each sample's `N` and `% of parent`; export the whole group as PNG.
- For large sample sets, switch between 12 / 20 / 25 / 36-panel layouts, auto-fill new slots and sync sample switching.

![Statistics plotting](docs/images/stats-plot.png)

- Compare two or more groups directly in the page: **metrics** include `% of parent`, `% of total`, event count, Median, Mean, Geo mean, P25 / P75, SD, CV and Robust CV.
- **Chart types**: bar + individual points, dot plot, box plot, violin plot; multiple metrics can be shown as separate charts or in one chart.
- **Tests**: Mann-Whitney U, Wilcoxon signed-rank, Welch t, paired t, Kruskal-Wallis and pairwise post-hoc tests (BH correction), reporting effect size, `p`, adjusted `p` and `n`.
- Logical duplicates from the same source are deduplicated automatically; when `n < 3` only descriptive statistics are shown with an explicit notice; design, conditions and options are saved with drafts and **Save as HTML**.
- Export values CSV, tests CSV, figure SVG and figure PNG in one click.

### 3. Figure layout: from "visible plots" to "submission-ready panels"

| Template editing: drag populations, connectors, alignment | All samples: apply one template across the group |
| --- | --- |
| <img src="docs/images/layout-editor.png" width="430" alt="Figure layout editor"> | <img src="docs/images/layout-all-samples.png" width="430" alt="Figure layout for all samples"> |
| Drag-in populations create figures; parent-child gates connect automatically; alignment / distribution, z-order, grid lines, hand pan and zoom; text, statistics annotations and panel letters are editable. | Apply one template to all samples in a click with automatic grid arrangement; move or scale sample blocks, adjust row/column spacing; exports crop to the content bounding box. |

- Export **SVG** (axes, text, gates, annotations and connectors stay vector) and **PNG** (1× / 2× / 3×).
- Borderless canvas with negative coordinates; elements and sample blocks can be moved, proportionally scaled, locked or hidden.

### 4. Compensation, transforms and channel identity

![Compensation settings](docs/images/compensation.png)

- Supports FCS-embedded `SPILL` / `SPILLOVER`, custom matrices and an explicit "no compensation" declaration; `already_compensated` data refuses double compensation.
- Compensation matrices are edited in percent (two decimal places shown, full precision kept for untouched cells) with a signed heat map; rows = spillover sources, columns = targets, `comp = raw @ inv(S)` solved jointly across channels.
- Compensation preview: uncompensated vs candidate side by side, fixed sampling of at most 3000 embedded events per physical source, **refit preview range** on demand, and source-by-source validation before applying.
- Channels are shown as `PnS (PnN)`; compatible with exports where `$PnN` is not a dye name (e.g. Thermo / Attune `BL1-A` / `YL1-A`); colors follow emission peaks or filter centers.
- Transforms: `logicle`, `hyperlog`, FlowJo `biex`, `asinh`, `log10`, `linear` (the HTML workbench supports linear / log10 / asinh / logicle and states clearly when hyperlog / biex is encountered).

### 5. Offline UMAP and exploratory clustering

![UMAP dimensionality reduction and clustering](docs/images/umap.png)

- One joint run over all samples in the current group: fixed-seed balanced sampling (default cap 3000, never padded), z-score + high-dimensional k-means++ + UMAP 2D.
- Color by cluster / channel / sample / group; click a legend item to select a whole cluster; export selected-event CSV, full CSV / JSON / PNG.
- Gates drawn on UMAP can **Enter population** into a regular channel subset branch with its own gating and statistics, without touching the original group plan.

### 6. Batch import and in-workbench operations

- Choose a channel subset when importing FCS; batch imports are numbered in natural filename order; importing the same source again creates a new logical entry.
- Drag-and-drop files / folders; groups share gates and views, and each group keeps its own layout and panels when switching.
- Drafts are saved automatically in the local browser (plans and views only); **Save as HTML** packs events, plans, groups, views, UMAP and merge-analysis state into one offline file.
- Undo / redo covers gating, moving, deleting, figure-layout edits, statistics condition edits and more.
- Light / dark appearance, theme colors, comfortable / compact density; desktop layout with a 1320px minimum width (no mobile layout).

---

## Quick start

### Option A: Zero-install — open a blank workbench first

```bash
# Only needs the system Python 3.11+ (shell imports stdlib only — no numpy / flowkit / network)
python scripts/facs.py shell --out out/facs-workbench.html
```

Double-click `out/facs-workbench.html`; click **Import FCS** in the page or drag FCS files / folders onto it.

### Option B: Install the environment and build a data-embedded report via CLI

**Windows (PowerShell)**

```powershell
pwsh -File scripts/setup.ps1
$py = ".venv/Scripts/python.exe"
& $py -I -B scripts/facs.py doctor

# Given an FCS folder, build a self-contained HTML workbench with events (no compensation)
& $py -I -B scripts/facs.py html '<FCS folder or single file>' `
  --out out/report.html --compensation none --max-events 100000 --title 'Flow cytometry workbench'
```

**macOS / Linux**

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -I -B scripts/facs.py html '<FCS folder or single file>' \
  --out out/report.html --compensation none --max-events 100000 --title 'Flow cytometry workbench'
```

- `--max-events` is the **per-sample embedded event cap** (default 100000); `--max-events 0` embeds all events. Statistics and tests in the browser represent embedded events only; for full-event results from the original FCS use `workspace-analyze`.
- When an approved JSON plan exists, pass `--plan '<plan.json>'` and omit `--compensation` to keep its compensation and transforms.
- When FCS-embedded compensation should be applied, explicitly pass `--compensation embedded` (default `none`; even if SPILL exists, the report notes it is not enabled).

### Option C: Reuse your existing FlowJo WSP

```bash
.venv/bin/python -I -B scripts/facs.py wsp-analyze '<analysis.wsp>' \
  --fcs-root '<folder with matching FCS files>' --out out/wsp_run
```

Outputs full-event re-evaluation under the original gate tree / compensation / transforms, per-gate count differences and unsupported items; see [analysis plan reference](references/analysis-plan.md) (WSP is read-only; no lossless write-back is promised).

---

## Command cheat sheet

| I want to... | Command | Notes |
| --- | --- | --- |
| Create a blank offline workbench | `facs.py shell --out out/workbench.html` | Copies the bundled workbench; no dependencies needed |
| Build a data-embedded workbench | `facs.py html <FCS…> --out out/report.html` | Without a plan, reads PnN / PnS, sets Logicle and initial axes automatically |
| Run full-event batch statistics on FCS | `facs.py analyze <FCS…> --plan plan.json --out run/` | Exports per-gate count, `%parent`, `%total`, intensity CSV and PNG |
| Re-evaluate a workbench plan on full events | `facs.py workspace-analyze --workspace exported_workspace.json --fcs-root <FCS folder> --out full_run/` | Locates originals by SHA-256 and re-evaluates every entry on full raw events |
| Reproduce a FlowJo WSP | `facs.py wsp-analyze <analysis.wsp> --fcs-root <FCS folder> --out out/wsp_run` | Keeps supported gates / compensation / transforms and lists differences |
| Control-derived thresholds and sensitivity | `facs.py threshold` / `facs.py sensitivity` | Negative / FMO controls must be explicit |
| Overlay multiple groups | `facs.py overlay <FCS…> --plan plan.json --gate live --channel GFP --out GFP_overlay.png` | Shared-bin histograms |
| Export events in a gate | `facs.py export-events` | CSV for chosen gates and channels |
| Exploratory PCA / UMAP | `facs.py explore` | Python UMAP is optional; never labels cell types automatically |
| Metadata quality check | `facs.py inspect <FCS folder> --out metadata.json` | Reads TEXT metadata only, no events loaded |

Entry point: `python -I -B scripts/facs.py --help`. Plan fields and gate geometry: [analysis plan reference](references/analysis-plan.md); workbench interaction details: [workbench reference](references/html-workbench.md).

---

## Reproducible data flow

1. **View / gate**: `facs.py html` builds a self-contained workbench; gate, compensate, batch-check and plot statistics in the browser.
2. **Export the plan**: **Save / Export** in the workbench exports `workspace.json` (`format: facs-workspace-1`, with groups, logical entries and each group's plan).
3. **Re-evaluate on full original FCS events**:

   ```bash
   .venv/bin/python -I -B scripts/facs.py workspace-analyze \
     --workspace out/exported_workspace.json --fcs-root /data/fcs --out out/full_run
   ```

   Outputs `workspace.json`, `summary.csv`, `statistics.csv`, `failures.json`, `manifest.json` and per-entry results; the manifest records source SHA, pre/post fingerprints, software version, plan hashes and success / failure counts. Exit codes: `0` all succeeded, `2` some entry failed, `1` command error.

4. **Scripting and version control**: every plan is readable JSON (`schema_version: 1`) and can live in Git together with group labels, replicates and control thresholds.

---

## Typical use cases

- Reporter genes / knock-ins: GFP / RFP / BFP positivity, MFI and multi-batch comparison.
- Immunophenotyping: CD4 / CD8 / marker quadrant analysis and between-group tests on proportions and intensity.
- CRISPR screen review: batch single-cell gates, positive-gate percentages and figure layouts.
- Lab sharing: give collaborators an offline HTML file — no software install and no license needed to inspect or keep gating.
- Existing FlowJo workspaces: re-evaluate and compare differences with `wsp-analyze`, then migrate gradually to programmable plans.

---

## Tests and quality

- Python regression: `python -m pytest tests -q`; front-end contract tests use Node.js (`tests/*.cjs`).
- GitHub Actions runs the full suite on Windows and Ubuntu (see `.github/workflows/tests.yml`).
- Per-version behavior changes, validation records and boundaries are in [CHANGELOG.md](CHANGELOG.md) and `references/*-validation.md`.
- Output directories must be new or empty; existing runs are never overwritten. CSV / JSON / manifest carry versions and fingerprints.

```bash
TASK="$(mktemp -d)"
.venv/bin/python -I -B -m pytest tests -q \
  --basetemp="$TASK/run" -o cache_dir="$TASK/pytest_cache"
```

---

## Current boundaries (honest notes)

- **WSP is read-only**: FlowJo WSP files are not edited or written back losslessly. Imported FlowJo ellipse gates are approximated as polygons by FlowKit, so counts may differ from the original record — check the difference table. FlowJo biex / WSP log strategies are not force-exported to GatingML.
- **No spectral unmixing**: AutoSpill, SSM and spectral unmixing are not provided. Single-stain candidates are assisted by an explicit positive/negative gated median-difference method; they do not replace experimental controls and are not guaranteed across batches.
- **Transparent event scope is not full events**: HTML embeds at most 100,000 events per sample by default; browser statistics / tests / batch check represent embedded events only. For full original events use `--max-events 0` or `workspace-analyze`. Compensation previews and UMAP have their own sampling caps, labeled in the interface.
- **Statistical tests are exploratory**: between-group tests require experimental design and biological replicates; logical duplicates of the same original FCS do not add replicates and shared sources across conditions are flagged; `n < 3` is not tested.
- **UMAP / clusters are not conclusions**: cluster numbers do not denote cell types; z-score is fitted on the current sample only; no automatic cell-type naming or gating.
- **Browser import scope**: single list-mode FCS 2.0 / 3.0 / 3.1 (8/16/32-bit integers, F32, D64; specified byte order). ASCII, bit-packed, multi-dataset, supplemental TEXT and archives are not supported in the browser; extract ZIP with `facs.py unpack` first.
- **Desktop layout**: designed for desktop browsers, minimum width 1320px, no mobile layout.
- **Not a full FlowJo replacement**: covers routine gating, compensation, statistics, figures and sharing; specialized modules (spectral cytometry, complex plugins, WSP write-back) should keep their original software workflow.

---

## Repository layout

```text
facs-analysis/
├─ SKILL.md                  # Agent / usage entry point and version notes
├─ CHANGELOG.md              # Full version history and validation results
├─ README.md                 # English README (this file)
├─ README.zh-CN.md           # 简体中文 README
├─ LICENSE                   # FACS Analysis Noncommercial License 1.0
├─ scripts/                  # facs.py, core analysis, HTML packaging, WSP tools
├─ assets/
│  ├─ workbench.html         # Bundled blank offline workbench (single file)
│  ├─ workbench-<version>.html # Versioned historical copies
│  └─ report/                # Workbench front-end source (JS / CSS / templates / vendor)
├─ tests/                    # pytest and Node contract tests
├─ references/               # Plans, workbench rules, instrument notes and validation records
├─ examples/                 # Example plans
└─ docs/images/              # README screenshots and GIFs
```

---

## Version and changelog

Current version **1.37.0**. Full history (features, validation records, boundary changes) is in [CHANGELOG.md](CHANGELOG.md); a short version summary for the usage entry point is in [SKILL.md](SKILL.md).

Recent highlights: the 1.34–1.36 series modernized the workbench visuals and interaction (light / dark themes, `Ctrl / ⌘ + K` quick actions, sample filtering and expand/collapse, UI density, status badges) and kept fixing batch import, undo / redo, figure editing and rendering; 1.32–1.33 added cross-group statistics plotting and between-group tests; 1.30–1.31 delivered the infinite-canvas figure layout, fullscreen, batch export and layout templates; 1.37.0 adds the 25-panel (5×5) layout.

## License

This project is licensed under the [FACS Analysis Noncommercial License 1.0](LICENSE):

- Permits individuals and non-profit research / educational institutions to use it for **non-commercial research, teaching and internal evaluation**;
- **Commercial use** requires prior written permission from the copyright holder;
- **No rights are granted to Anthropic PBC or its affiliates**, and they are prohibited from accessing, copying, modifying, distributing or using the software for any purpose, including AI model evaluation, training, fine-tuning or testing;
- Derivative works must keep the same license and copyright notice;
- This is a custom source-available, non-commercial license — **not an OSI-approved open-source license**; consult your institution before external use.

For commercial licensing or any use not expressly permitted, contact the copyright holder.

## Contributing and third-party licenses

- See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow. This is a private development repository — do not commit real FCS samples, patient / experimental data, local absolute paths or secrets.
- Embedded third-party components and licenses: `assets/report/vendor/licenses/` and [THIRD_PARTY.txt](assets/report/vendor/THIRD_PARTY.txt); backend dependencies: `requirements.txt`.
- Screenshots and GIFs use synthetic / demo data for interface illustration only and do not represent any real experimental conclusion.
