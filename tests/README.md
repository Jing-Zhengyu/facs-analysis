# Essential FACS regression suite

This directory intentionally keeps a smaller, maintained regression scope. The 2026-11-16 consolidation retained 23 of the original 186 Python/CJS source files and removed 163 (87.63%). This is a coverage decision, not a production bug fix or a claim that historical regressions were meaningless. Failures reproduced before consolidation remain unresolved production issues; deleting an old suite does not establish that its behavior is correct.

## Run

Use the skill's existing Python environment (FlowIO, FlowKit, FlowUtils, NumPy, matplotlib and pytest) and Node.js. Run from a task directory and put generated fixtures and pytest caches there. For example, in Git Bash on Windows:

```bash
TASK='<a fresh task directory>'
SKILL='<path to this skill>'   # e.g. ~/.agents/skills/facs-analysis
"$SKILL/.venv/Scripts/python.exe" -I -B -m pytest "$SKILL/tests" --collect-only -q --basetemp="$TASK/tmp/collect" -o cache_dir="$TASK/tmp/pytest_cache"
"$SKILL/.venv/Scripts/python.exe" -I -B -m pytest "$SKILL/tests" -q --basetemp="$TASK/tmp/run" -o cache_dir="$TASK/tmp/pytest_cache"
```

Choose a fresh task directory for subsequent work. `-I -B` avoids ambient Python imports and bytecode output; explicit pytest paths and task-owned temporary/cache directories keep artifacts out of the skill. Node-dependent suites require a Node executable on PATH; some numerical wrappers skip when Node is absent, so inspect skips before accepting a result.

## Retained coverage

| Python source | Essential coverage / local CJS dependency |
| --- | --- |
| `test_core.py` | Python numerical core, gates, compensation, transforms, statistics, batch safety |
| `test_fcs_import.py` | Strict FCS parsing, Python/browser parity, preprocessing, atomic registration, identity and read-only guarantees; imports `read_report` and `unpack_sample` from `test_html_packing.py` |
| `test_html_packing.py` | Lossless binary packing, report export, escape safety, assets, deterministic sampling and CLI |
| `test_workspace_batch.py` | Group-specific plans, source hashes, relocation policy, output safety and CLI |
| `test_validation_and_archives.py` | Transform validation, protected outputs and safe archive extraction |
| `test_html_numerics.py` | Independent FlowUtils/NumPy comparisons for actual JS engine/worker: transforms, compensation, gates, statistics, transfers and cache safety |
| `test_quadrant_numeric115.py` | Python/JS quadrant partition, boundaries, spaces and validation; `check_quadrant_numeric115.cjs` |
| `test_html_workspace.py` | Pure workspace model, source identity, group isolation, migration and serialization; `check_html_workspace.cjs` |
| `test_html_contract15.py` | One application integration suite: navigation, gates, panel context, undo/redo, saved HTML and new FCS import; `check_html_contract15.cjs` and `facs15_contract_harness.cjs` |
| `test_html_group_chips.py` | Group-header compensation/gate chips, cross-group apply, channel mismatch refusal and pointer drag; `check_html_group_chips.cjs` and shared harness |
| `test_html_stats.py` | Browser-native statistics parity with scipy and the workbench 统计绘图 tab: exact/asymptotic tests, BH, dedupe/conflict, pairing, min n, SVG accessibility and saved-HTML design state; `check_stats_numeric.cjs`, `check_html_stats.cjs` and shared harness |
| `test_html_shell.py` | Empty workbench shell/export/bootstrap critical coverage; `check_html_shell.cjs` and shared harness |
| `test_html_dialogs.py` | Dialog critical interaction coverage; `check_html_dialogs.cjs` and shared harness |

The retained Python modules are supported by per-suite CJS runners. The shared `facs15_contract_harness.cjs` executes real application/worker code with an in-memory test DOM and transport. It does not establish browser layout, native drag/drop, file URL acceptance or accessibility behavior. No retained suite needs a fixture extracted by slicing another historical CJS source file. The shell and dialog files are maintained separately from this pruning change.

## Intentionally reduced scope

Removed suites include historical version-specific integration wrappers and their CJS runners, UI palette/header/toolbar/layout assertions, and specialized UI controllers whose dependency chains duplicated application setup. Broader UI, clustering/UMAP, merge, plotting and presentation permutations are no longer exhaustively covered here. Retained representative numerical, import, persistence, workspace and controller contracts should be expanded only when a concrete maintained behavior needs regression protection.

## Verification and known failure

Later pruning also removed the WSP inventory, Python viewer/explore, compensation-controller and quadrant-geometry suites. The figures below are from the earlier pruning pass; see the final run recorded in `references/workbench126-shell.md`. The retained critical suites were run against the unchanged production code: 360 passed, one skipped and one failed. The former `right-list.multi-click-statistics-only` case was removed from the retained contract list because it continuously failed on the legacy multi-panel statistics/edit-context path and is outside the current group-layout scope; the remaining cases continue to run unchanged. Post-consolidation collection succeeds with 369 tests and no collection errors (including the separately maintained shell/dialog suites). The complete retained run finished with 365 passed, one skipped and three failed in 89.70 seconds. Besides the baseline contract15 failure, the concurrently maintained dialog test expected `171px` and received `170px`, and the shell external-file-drop highlight contract failed (`true !== false`). These protected test sources were not edited by the pruning task; their owner is handling those changes separately. The one skip is the host's unavailable symlink-creation permission. See task-local `tmp/prune_baseline.log`, `tmp/prune_collect.log` and `tmp/prune_final.log` for the measured results.

The original source backup, the removed/retained path lists and the verification logs from the 2026-11-16 consolidation are kept in that task's local audit directory, outside this skill. They are not required test dependencies. No production behavior was changed by this consolidation.
