<div align="center">

**English** · [简体中文](README.zh-CN.md)

# FACS Analysis · Offline Flow Cytometry Workbench

**FCS → gating → statistics → between-group tests → publication-ready figures — in one shareable HTML file**

`v1.37.0` · Python 3.11–3.13 · Windows / macOS / Linux · Fully offline · No license server

[![Version](https://img.shields.io/badge/version-1.37.0-2563eb?style=flat-square)](#)
[![Python](https://img.shields.io/badge/Python-3.11%20%7C%203.12%20%7C%203.13-3776ab?style=flat-square)](#)
[![Platform](https://img.shields.io/badge/Windows%20%7C%20macOS%20%7C%20Linux-lightgrey?style=flat-square)](#)
[![Offline](https://img.shields.io/badge/network-none-brightgreen?style=flat-square)](#)
[![License](https://img.shields.io/badge/license-MITNC--1.0-orange?style=flat-square)](LICENSE)

</div>

![FACS offline workbench — 25-panel overview](docs/images/hero.webp)

> Bring the analysis you keep clicking through in desktop flow software into **one self-contained HTML workbench**. Double-click to open it, send it to a collaborator, run statistics in the page, and export a full figure board. The same workflow also runs as reproducible batch jobs through the CLI and JSON plans.

---

## Why this tool

Compared with a typical **FlowJo desktop** workflow:

| | FlowJo desktop | This tool |
| --- | --- | --- |
| **Install** | Desktop app + commercial license | Blank workbench = one HTML file; CLI = Python 3.11–3.13 |
| **Share** | Recipients usually need a FlowJo license to re-gate | Send the HTML — open, inspect, re-gate, read statistics |
| **Platforms** | Windows / macOS | Windows / macOS / Linux |
| **Batch review** | Switch samples manually in the GUI | Import a group; thumbnail wall; 9 / 12 / 20 / 25 / 36-panel boards |
| **Group tests** | Often exported to Prism / Excel / R | Mann-Whitney U, Wilcoxon, Welch t, paired t, Kruskal-Wallis, BH correction — in the page |
| **Automation** | Mostly GUI-driven; plugins / scripts for batch | JSON plans + CLI + SHA-256 manifests + full-event re-evaluation |
| **Dimensionality reduction** | Usually plugins or external tools | Offline UMAP + high-dimensional k-means++ (`umap-js`, no network) |
| **Existing WSP** | Native | `wsp-analyze` reads FlowJo WSP, re-evaluates and compares counts (read-only) |
| **Transparency** | Depends on GUI state | Explicit `raw` / `comp` / `transformed`, compensation mode, event scope and denominators |

> **Note** — FlowJo is a trademark of BD. Features vary by version, module and plugin; this table is not a benchmark. The goal is routine FACS analysis, reporting and sharing — not replacing every FlowJo module.

---

## At a glance

![25-panel layout and gate tree](docs/images/hero.webp)

- **Left — samples.** Groups, search, multi-select, duplicate, drag to reorder. A group shares one gate tree.
- **Center — canvas.** Density / contour / dot / histogram; 4, 9, 12, 20, 25 and 36-panel layouts. The screenshot uses the **25-panel (5×5)** layout: 5 samples × 5 gates.
- **Right — populations.** Live `N` and `% of parent`; click for statistics; drag into any panel.
- **Bottom — workspace.** Gating tree, batch check, statistics table, statistics plotting, merge analysis, figure layout.

### Three switches in the multi-panel toolbar

| Switch | Default | What it does |
| --- | --- | --- |
| **Apply gating to all samples** | On | One gate plan for the whole group. Turn off for per-sample plans. Turning it back on **overwrites** the group with the active sample's plan (undoable). |
| **Auto-fill subplots** | On | Entering a child population fills the next empty panel (parent stays). Turn off to place plots manually. |
| **Sync sample switching** | Off | Switching a panel switches every panel showing the same sample in this group. Turn on for board-wide comparison. |

All three apply to the current group's multi-panel layout and are saved with drafts and **Save as HTML**.

### Gating & dragging

| Action | How it works | Typical use |
| --- | --- | --- |
| **Drag a population to any plot** | Drag any population from the right list (or a card in the gating tree) onto the main plot, a panel slot or the figure canvas. The target lights up; drop to show that population there. In a multi-panel board it fills or replaces the target slot. | Compare several gates side by side, or build a figure board from existing gates without re-gating. |
| **Tracking gate (追踪, T)** | One-stroke encircle a group of events. They stay highlighted while you return to the parent, change axes or keep gating deeper. | Follow a rare subset through downstream gates and see where it lands. |
| **Exclude gate (排除, N)** | One-stroke draw a region to remove from the active population: result = parent minus the enclosed events (stored as a helper polygon + Boolean NOT). | Clean out debris, doublets, aggregates or artifacts while keeping the rest. |

Other gates: polygon, freehand, rectangle, ellipse, numeric coordinates, quadrants, histogram range and bisect. Tracking is mutually exclusive with “Highlight selected population”; it stays within the same sample/source and is not cell-type calling.

---

## Highlights

### Plot types & quick actions

| Switch plot types instantly | `Ctrl / ⌘ + K` quick actions |
| --- | --- |
| <img src="docs/images/plot-types.gif" width="430" alt="Plot type switching"> | <img src="docs/images/quick-actions.gif" width="430" alt="Quick actions palette"> |
| Density, contour, dot and histogram redraw instantly. Gates and statistics stay unchanged. | Search and run any existing command from the keyboard. |

### Batch check

![Batch check](docs/images/batch-check.png)

- Review the whole group at once: each thumbnail shows `N` and `% of parent`.
- Export the entire batch as PNG.

### Statistics plotting

![Statistics plotting](docs/images/stats-plot.png)

- **Metrics**: `% of parent`, `% of total`, count, Median, Mean, Geo mean, P25 / P75, SD, CV, Robust CV.
- **Charts**: bar + points, dot plot, box plot, violin plot.
- **Tests**: Mann-Whitney U, Wilcoxon, Welch t, paired t, Kruskal-Wallis, pairwise BH correction.
- Duplicates from the same source are deduplicated; `n < 3` shows descriptive statistics only.
- Export values CSV, tests CSV, SVG and PNG.

### Figure layout

| Template editor | All samples from one template |
| --- | --- |
| <img src="docs/images/layout-editor.png" width="430" alt="Figure layout editor"> | <img src="docs/images/layout-all-samples.png" width="430" alt="All samples layout"> |
| Drag populations in, connect parent–child gates, align, distribute, pan and zoom. | Apply one template to every sample in a grid; move or scale blocks. |

- Export **SVG** (vector axes, gates, text, connectors) and **PNG** (1× / 2× / 3×).
- Borderless canvas; elements can be locked, hidden, moved or scaled proportionally.

### Compensation & transforms

![Compensation settings](docs/images/compensation.png)

- Embedded `SPILL` / `SPILLOVER`, custom matrices, or explicit no-compensation.
- Percent matrix editing with signed heat map; `comp = raw @ inv(S)` solved jointly.
- Uncompensated vs candidate previews update live; sources are validated before applying.
- Channels show `PnS (PnN)`; works with exports where `$PnN` is not a dye name (e.g. Attune `BL1-A`).

> **Tip — tuning compensation:** you only need to watch the **first preview plot**. It shows the selected matrix row × column channel pair (X = row source, Y = column target), with uncompensated vs candidate side by side. The other channel pairs are just an overview.

Transforms: `logicle`, `hyperlog`, FlowJo `biex`, `asinh`, `log10`, `linear` (the HTML workbench supports linear / log10 / asinh / logicle).

### Offline UMAP & clustering

![UMAP](docs/images/umap.png)

- One joint run over all samples in the group; fixed-seed sampling, z-score, high-dimensional k-means++ and UMAP 2D.
- Color by cluster, channel, sample or group; export selected events, CSV, JSON or PNG.
- Gates drawn on UMAP can enter a regular channel subset branch for further gating.

### Import & workspace

- Import FCS with an optional channel subset; batch imports are numbered in filename order.
- Drag-and-drop files / folders; each group keeps its own gates, layout and panels.
- Auto-saved browser drafts store plans and views only; **Save as HTML** packs events and analysis state for offline reuse.
- Undo / redo covers gating, editing, deleting, figure layout and statistics conditions.
- Light / dark themes, theme colors, comfortable / compact density; 1320px minimum width.

---

## Quick start

### A. Zero install — open a blank workbench

```bash
# Only the system Python 3.11+ is needed (no numpy / flowkit / network)
python scripts/facs.py shell --out out/facs-workbench.html
```

Open the file in a browser, then click **Import FCS** or drag files / folders in.

### B. Install and build a data-embedded workbench

**Windows (PowerShell)**

```powershell
pwsh -File scripts/setup.ps1
$py = ".venv/Scripts/python.exe"
& $py -I -B scripts/facs.py doctor

& $py -I -B scripts/facs.py html '<FCS folder or file>' `
  --out out/report.html --compensation none --max-events 100000 --title 'Flow cytometry workbench'
```

**macOS / Linux**

```bash
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python -I -B scripts/facs.py html '<FCS folder or file>' \
  --out out/report.html --compensation none --max-events 100000 --title 'Flow cytometry workbench'
```

- `--max-events` is the per-sample embedded event cap (default 100000; `0` = all events).
- With an approved plan, pass `--plan '<plan.json>'` and omit `--compensation`.
- To use the FCS-embedded compensation matrix, pass `--compensation embedded` explicitly.

### C. Reuse a FlowJo WSP

```bash
.venv/bin/python -I -B scripts/facs.py wsp-analyze '<analysis.wsp>' \
  --fcs-root '<folder with matching FCS>' --out out/wsp_run
```

Re-evaluates the original gate tree, compensation and transforms, and reports per-gate differences. WSP is read-only; no lossless write-back.

---

## Command cheat sheet

| Goal | Command |
| --- | --- |
| Blank workbench | `facs.py shell --out out/workbench.html` |
| Data-embedded workbench | `facs.py html <FCS…> --out out/report.html` |
| Full-event batch analysis | `facs.py analyze <FCS…> --plan plan.json --out run/` |
| Full-event re-evaluation from a workbench plan | `facs.py workspace-analyze --workspace ws.json --fcs-root <FCS folder> --out full_run/` |
| Reproduce a FlowJo WSP | `facs.py wsp-analyze <analysis.wsp> --fcs-root <FCS folder> --out out/wsp_run` |
| Thresholds & sensitivity | `facs.py threshold` / `facs.py sensitivity` |
| Multi-group overlay | `facs.py overlay <FCS…> --plan plan.json --gate live --channel GFP --out overlay.png` |
| Export events in a gate | `facs.py export-events` |
| Exploratory PCA / UMAP | `facs.py explore` |
| Metadata check | `facs.py inspect <FCS folder> --out metadata.json` |

Entry point: `python -I -B scripts/facs.py --help`. See [analysis plan](references/analysis-plan.md) and [workbench reference](references/html-workbench.md).

---

## Reproducible flow

1. **Gate in the browser** — `facs.py html` builds a self-contained workbench.
2. **Export the plan** — **Save / Export** writes `workspace.json` (`format: facs-workspace-1`).
3. **Re-evaluate on all original events**:

   ```bash
   .venv/bin/python -I -B scripts/facs.py workspace-analyze \
     --workspace out/exported_workspace.json --fcs-root /data/fcs --out out/full_run
   ```

   Writes `summary.csv`, `statistics.csv`, `failures.json`, `manifest.json` and per-entry results. Exit codes: `0` all OK, `2` some entries failed, `1` command error.

4. **Version everything** — plans are readable JSON (`schema_version: 1`) and can live in Git with sample groups, replicates and controls.

---

## Use cases

- Reporter genes / knock-ins: GFP, RFP, BFP positivity and MFI.
- Immunophenotyping: CD4 / CD8 / marker quadrants and group comparisons.
- CRISPR screen review: batch gates, positive-gate percentages, figure boards.
- Lab sharing: give collaborators an offline HTML — no install, no license.
- FlowJo migration: re-evaluate WSP results and compare differences.

---

## Tests & quality

- Python regression: `python -m pytest tests -q`; front-end contracts: Node.js (`tests/*.cjs`).
- GitHub Actions runs the full suite on Windows and Ubuntu.
- Changelog and validation records: [CHANGELOG.md](CHANGELOG.md), `references/*-validation.md`.

```bash
TASK="$(mktemp -d)"
.venv/bin/python -I -B -m pytest tests -q \
  --basetemp="$TASK/run" -o cache_dir="$TASK/pytest_cache"
```

---

## Boundaries

- **WSP is read-only.** Ellipse gates are approximated as polygons; check the difference table.
- **No spectral unmixing.** No AutoSpill, SSM or spectral unmixing; single-stain candidates need experimental controls.
- **Event scope is explicit.** HTML embeds at most 100,000 events per sample by default. Full events: `--max-events 0` or `workspace-analyze`.
- **Tests are exploratory.** They need proper design and biological replicates; duplicates do not add replicates; `n < 3` is not tested.
- **UMAP is exploratory.** Clusters are not cell types; z-score is fitted on the current sample only.
- **Browser import scope.** Single list-mode FCS 2.0 / 3.0 / 3.1 only; extract ZIP with `facs.py unpack` first.
- **Desktop layout.** Minimum width 1320px; no mobile layout.
- **Not a full FlowJo replacement.** Spectral cytometry, complex plugins and WSP write-back should stay in their original workflow.

---

## Repository layout

```text
facs-analysis/
├─ SKILL.md                  # Agent / usage entry and version notes
├─ CHANGELOG.md              # Full version history and validation results
├─ README.md                 # English README (default)
├─ README.zh-CN.md           # 简体中文 README
├─ LICENSE                   # MITNC-1.0 (MIT + NO CLAUDE License)
├─ scripts/                  # facs.py, analysis, HTML packaging, WSP tools
├─ assets/
│  ├─ workbench.html         # Bundled blank offline workbench
│  ├─ workbench-<version>.html
│  └─ report/                # Workbench front-end source and vendor files
├─ tests/                    # pytest and Node contract tests
├─ references/               # Plans, workbench rules, instruments, validation
├─ examples/                 # Example plans
└─ docs/images/              # README screenshots and GIFs
```

---

## License

This repository is licensed under the **MITNC-1.0 — MIT + NO CLAUDE License** ([LICENSE](LICENSE)):

- MIT-style permissions for everyone **except Anthropic, PBC** and its affiliates, personnel acting on its behalf, and Anthropic-operated crawlers, training/evaluation pipelines, products and internal models.
- Anthropic is granted no rights to access, copy, train on, evaluate, benchmark, distill from or otherwise use this work — or datasets, benchmarks and weights derived from it.
- Everyone else may use, modify, redistribute and sell the work, provided the copyright notice, license text and Section 2 remain with copies and derivatives.
- MITNC-1.0 is a **source-available** license, not an OSI-approved open-source license, because it excludes a specific organization.

## Version & contributing

Current version **1.37.0**. See [CHANGELOG.md](CHANGELOG.md) for history and [SKILL.md](SKILL.md) for the usage entry.

Recent work: 1.34–1.36 modernized the workbench UI and interaction; 1.32–1.33 added statistics plotting and group tests; 1.30–1.31 added the infinite-canvas layout, fullscreen and batch export; 1.37.0 adds the 25-panel (5×5) layout.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow. Do not commit real FCS samples, patient / experimental data, local absolute paths or secrets. Screenshots and GIFs use synthetic / demo data only.
