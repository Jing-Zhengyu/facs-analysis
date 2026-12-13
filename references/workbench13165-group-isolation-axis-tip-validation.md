# 1.31.65 分组隔离与群体坐标轴悬停提示验证

日期：2026-11-27。范围：`assets/report/app.js`（图位分组守卫、群体列表 title）、`assets/workbench.html` 重建；`scripts/facs_version.py`、`SKILL.md`、`README.md` 同步版本号。门、统计、事件、保存格式不变。

## 一、图位不再接受其他分组的样本

**改前行为**（1.31.64 及更早）：样本栏按分组列出全部样本；把别的分组的样本拖到图位会走 `applySampleToPanel`，按落点样本的分组新建一份图表配置，该图位就换成另一分组；随后激活样本切到那个分组，`pruneForeignPanels()` 再把同板其余图位（原分组）置空。
实测（1740×900，3 份合成 FCS，`全部样本` + `分组B`，九图）：把 `分组B` 的 003 拖到 P2 → P2 变成 003，P1 由 001 变为“空面板”，当前分组切到 `分组B`。混板之外还丢掉了原分组已经放好的图。

**改动**
- 新增 `boardGroupId()`（第一个有配置的图位所属分组）、`groupNameById()`、`panelAcceptsSample()`。
- `applySampleToPanel`：样本分组 ≠ 图位分组时抛错，不再静默换组；**空板**（还没有任何配置的图位）仍可用任意分组的样本起板，此时没有可混合的内容。
- `sampleChoices`：按 `cfg.groupId` 过滤（缺失时回退 `boardGroupId()`/当前分组），图位内下拉不再列出其他分组的样本。
- `changePanelSample`：分组不一致直接报错（“同步切换”走同一回调，因此同样受限）。
- 拖拽过程：不兼容的图位不显示落点高亮；成功放入后状态栏回显“已把 X 放入图位”。

**实测**
- 跨组拖动：拖动中目标图位**没有** `sample-panel-drop` 类；松手后状态栏显示“样本在分组「分组B」，当前图位属于「全部样本」；不同分组的样本不能放进同一组图位，请先选中该样本切换分组”；九图布局、P1 内容与当前分组全部保持原样。
- 同组拖动：目标图位高亮，P2 放入 002，状态栏“已把 002_002_Specimen_002_WT2 放入图位”。
- 图位下拉：P1 的选项只有 001 / 002，不含 `分组B` 的 003。

## 二、群体列表悬停显示该门的坐标轴

**改前行为**：行 `title` 只在该群体有多个派生展示时才带轴（`displayAxis(n.view)`），普通门悬停只有“Gate 2”。

**改动**：树行 `title` 改为 `viewName + displayAxis(n.view || definitionView(gate) || currentView())`；一维范围门自然只剩 x。UMAP 模式的局部门固定显示“UMAP1 × UMAP2”。

**实测**（同一份报告）
- `全部事件 · FSC-A × SSC-A`
- 矩形门：`Gate 1 · FSC-A × SSC-A`
- 一维范围门：`Gate 2 · FSC-A`
- 象限扇区：`Q1 − / + · FSC-A × SSC-A` … `Q4 − / − · FSC-A × SSC-A`
- 把图位 Y 轴改成 `FITC-A` 之后：已有象限仍显示 `FSC-A × SSC-A`（门被定义时的轴），新建矩形门显示 `FSC-A × FITC-A`。

## 三、自动化

- `node --check assets/report/app.js` 通过。
- `assets/workbench.html` 用 `facs.py shell --rebuild` 重建：1 835 681 字节，`asset_digest e0ef1838697c532dd03408d4a636be98c8886b61e60e3d27f871317ad2159756`；`assets/workbench.json` 同步。
- `pytest tests -q`（本机 Windows 10.0.26200 / Python 3.13.2）：**378 passed、1 skipped，exit 0，148.22 s**；唯一跳过仍是 `test_workspace_batch.py` 的 Windows 符号链接权限限制。重建前跑过一次，只有 `test_bundled_shell_matches_current_assets`、`test_export_shell_copies_the_bundle_with_a_fresh_report_id` 因 bundle 落后于新 assets（`rebuilt+bundled`）失败，重建后通过。

## 四、边界

- 图位仍属于“当前分组”：点击其他分组的样本切换分组时，图位按既有的 `isolateGroupUi` 收成单图，本次未改该行为。
- 空板接受任意分组的样本起板；只有在图位已有内容后才要求同组。
- 悬停提示是浏览器原生 `title`（约 1 秒后出现）；门树卡片的坐标轴标签、批量检查页保持原样。
- 拖拽仍按样本分组判断，不比较通道 panel；跨仪器/不同 panel 的同组样本依旧允许同板，这是既有约定。
