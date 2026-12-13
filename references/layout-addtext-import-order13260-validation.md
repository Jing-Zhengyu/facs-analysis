# 1.31.60 验证：组图“加文字”不再缩小全部图；批量导入按文件名编号

日期：2026-11-25

## 问题

1. **点“加文字”后所有图一起变小，Ctrl+Z 不能恢复排版。**
   复现路径：组图 → 拖入 2 个群体图 → 点“全部样品”（10 个样本）→ 右侧“排列”页签 → 加文字。
   `addText()` 把新文字放在**当前视口中心**（`absolutePointerPoint`），在“全部样品”视图里这个位置常落在模板内容之外；
   每块样品图位的内容边界由 `contentBounds()` 算出，边界一变大，所有块的 `layout-block-inner` 缩放同时变小，
   整版图一起缩水。撤销本身能删掉文字并恢复块缩放，但编辑器在撤销后不重新适应内容
   （`paint()` 只在组图 ID / 视图模式变化时重算相机），相机停在被缩小的视图上，看起来就是“排版没恢复”。

2. **批量导入顺序不按文件名。**
   `stageFiles()` 直接使用 `Array.from(files)` 的顺序。浏览器的多选文件 / 拖入文件夹返回的是系统顺序
   （Windows 文件对话框是点选顺序，目录是目录项顺序），而 `001_/002_…` 前缀、确认框列表和样品网格全部沿用这个顺序，
   于是出现 009、010、001、002 这种看似随机的编号。

## 修改

| 文件 | 改动 |
| --- | --- |
| `assets/report/layout-editor.js` | `addText()` 在“全部样品”视图（已有 `applied.blocks`）把新文字放在模板内容边界中央（`contentBounds(layout, 0)`），不再改变边界；模板视图仍放在视口中心。新增 `resyncView()`：撤销/重做后在 `cover`/`content` 自动适应模式下重新对准内容，手动缩放/平移保持不变，`paint()` 照常重绘。 |
| `assets/report/app.js` | `history()` 在 `refresh()` 之后调用 `layoutController?.resyncView?.()`。 |
| `assets/report/fcs-import.js` | 新增 `orderFiles()` / `compareFileOrder()`：按相对路径做 `localeCompare(..., {numeric:true, sensitivity:'base'})` 排序（`_2` 在 `_10` 前，大小写不敏感，同名保持原顺序），`stageFiles()` 在编号前调用；两个函数随 `api` 导出供测试。 |
| `scripts/facs_version.py`、`SKILL.md`、`README.md` | 版本 1.31.60 与变更说明。 |
| `assets/workbench.html`、`assets/workbench.json` | 用 `facs.py shell --rebuild` 重建内置空白工作台（当前 asset_digest e4444648…）。 |
| `tests/check_html_shell.cjs` | 新增 `workbench.add-text-in-samples-view-keeps-the-block-scale`、`import.batch-order-follows-the-file-names`。 |
| `tests/test_fcs_import.py` | 新增 `test_batch_import_numbers_files_in_name_order`，Node 桥新增 `stageOrder` 操作，直接跑真实 `stageFiles()`。 |

## 验证

### 1. 文字不再改变块缩放

- 契约 DOM（`check_html_shell.cjs` + `facs15_contract_harness.cjs`，10 个样品、2 个群体图的模板）：
  - 旧代码：`layout-block-inner` 从 `scale(0.4381…)` 变成 `scale(0.3001…)`；
  - 新代码：缩放不变，且新文字框落在既有内容边界内。
- 反向验证：把 `addText()` 临时还原后运行新用例，
  `AssertionError: 加文字 must not change how much every sample block is scaled`（实际 `scale(0.7584…)`，期望 `scale(1)`）。
- 真实 Chrome（本机 `report.html`，10 个 4 000 事件样本，v1.31.59 构建 = 修复前）：
  - `scale(0.321088)` → `scale(0.18265)`，每块里的小图明显缩小，文字出现在 `left:534px, top:369px`（落在内容之外）。
- 真实 Chrome（同一流程，v1.31.60 构建）：
  - 加文字前后块缩放均为 `scale(1)`，10 个块都出现文字，两个群体图保持原大小；
  - 文字落在模板内容中央：`left:-458px, top:-358px`，既有内容范围为 `x≈-698…42`；
  - Ctrl+Z：文字移除（`texts: 0`）、块数 10 与块缩放不变，状态栏“已撤销”，相机按自动适应模式重新对准内容
    （`transform: translate(18.85px, 212.8px) scale(0.515)`）。

### 2. 导入按文件名编号

- Node 端到端（`tests/test_fcs_import.py::test_batch_import_numbers_files_in_name_order`）：
  按 `sample_10.fcs, sample_2.fcs, sample_9.fcs, sample_1.fcs` 的乱序传入，`stageFiles()` 得到的
  `rows = [sample_1, sample_2, sample_9, sample_10]`，`entryName = [001_sample_1.fcs, 002_sample_2.fcs, 003_sample_9.fcs, 004_sample_10.fcs]`。
- 反向验证：去掉 `orderFiles()` 调用后同一用例失败，首项为 `sample_10.fcs`（系统顺序原样保留）。
- 单元用例 `import.batch-order-follows-the-file-names`：数字按数值比较（`_2` < `_10`）、大小写不敏感、
  拖入文件夹按 `relativePath` 排序、同名文件保持输入顺序。

### 3. 回归

- `tests/test_html_shell.py` + `tests/test_fcs_import.py`：94 passed（37.04 s）。
- 全量 `tests/`：378 passed、1 skipped（144.19 s，0:02:24），退出码 0；唯一跳过是 Windows 上
  `workspace_batch` 的符号链接权限限制，与本改动无关。
- 内置空白工作台按当前 assets 重建：`asset_digest` e4444648…、1 818 902 字节，
  `test_bundled_shell_matches_current_assets` 通过。

## 边界

- 文字是模板注释：在“全部样品”里放在模板内容中央后仍可拖动；把它拖到内容之外时，块缩放会随边界变化——这是“模板套用到每块”的既有规则，不是本次回归。
- 手动缩放/平移过的组图，撤销/重做不会强制重新适应（`resyncView()` 只在自动适应模式生效）。
- 导入排序只看文件名/相对路径，不解析实验编号语义；已有分组内插入的样本仍按导入批次追加。
