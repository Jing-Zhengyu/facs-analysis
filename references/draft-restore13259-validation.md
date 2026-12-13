# 1.31.59 验证记录：关闭工作台再打开后“恢复草稿”没反应

日期：2026-11-23

## 问题

一份空白工作台副本（`facs.py shell` 出来的文件）里用“导入 FCS”加入样本、圈门、改视图，关闭页面后重新打开该文件，横幅提示“发现这个报告的本地草稿”，点“恢复草稿”**看起来完全没反应**：草稿没恢复、状态栏也不报错，横幅还留在原处。

## 原因（两条，都实测复现）

### 1. 草稿引用的样本来源已不存在 → 整份草稿校验失败并抛出

草稿（localStorage `facs-draft-<report_id>`）只序列化 `state`（workspace/plan/ui），**从来不保存事件**。空白副本里导入的 FCS 只活在当前会话和“另存为 HTML”的文件里，重新打开原始副本时 `meta.samples` 又是空的，于是草稿里的 entry 指向一个不存在的物理来源。

真实 Chrome 里点“恢复草稿”抓到的未捕获异常：

```
Uncaught Error: Workspace: entry references missing physical source: fcs-deadbeefdeadbeef-0000000000000000
```

异常来自 `workspace.js` 的 `checkWorkspace()`（`entry references missing physical source`），由 `WS.entries()` 经 `repairState()` 触发。旧处理器是平铺的：

```js
$('restore-draft').onclick=()=>{if(!draftSaved)return;pushUndo(snapshot());state=clone(draftSaved.state);
  WS.init(state,meta);WS.bind(state,meta);repairState();restorePanelContext();setTheme(...);
  $('restore-banner').hidden=true;refresh();message('已恢复此浏览器中的草稿');};
```

`repairState()` 抛错后，后面的 `hidden=true`、`refresh()`、`message()` 全部不执行 → 页面停在“state 已被换掉但没修好”的半套状态，横幅仍显示，用户看到的就是“点了没反应”。

### 2. 状态栏被 PlotBoard 的迁移错误占满

即使恢复成功，`setTheme()`/`refresh()` 里的 `boardController.render()` 会通过 `notify`（就是 `message`）写状态栏。空白工作台没有选中样本时，PlotBoard 的 v1→v2 主图迁移仍然尝试用当前编辑上下文播种主图：`captureCurrent()`（`capturePlot()`）返回的配置里 `entryId` 为空 → `validateConfig` 抛 `PlotBoard: entryId must be a nonempty safe string` → `initialize()` 在 `try{initialize()}catch{notify(text(error))}` 里把它写到状态栏，把“已恢复草稿…”顶掉。启动时同一错误也会发生，只是被最后一句“准备就绪”盖住，所以平时看不出来。

## 修复

1. **恢复前剔除来源已缺失的条目**（`app.js` `draftEntries()`）：按 `meta.samples` 判断每个 entry 的 `sourceId` 是否还在，先剔除已缺失的，再连带剔除 `copyOf` 指向已剔除条目的副本；顺带 `pruneUnavailablePanels()` 用 `boardValid()` 清空指向这些条目的图位（否则渲染会报“来源样本已删除”并再次顶掉状态栏）。
2. **处理器真正容错**：恢复主体包在 `try/catch` 里，成功才 `pushUndo` + 关横幅 + `refresh()`；任何异常回滚到恢复前的 `state` 并报“恢复草稿失败：<原因>；已保留文件中的版本”，不再留下半套状态。
3. **如实说明缺了什么**：启动时横幅改成“发现这个报告的本地草稿（其中 N 个样本的数据不在本文件中）。”；恢复后状态栏写“已恢复草稿中的方案与视图；N 个草稿样本的数据不在本文件中（页面导入的 FCS 不随草稿保存），请重新导入这些 FCS 或打开另存为 HTML 的文件”。分组方案、门与视图照常恢复，重新导入这些 FCS 后组方案仍然可用。
4. **PlotBoard 迁移不再对无样本上下文报错**（`plotboard.js` `initialize()`）：捕获失败时把主图留空并照常写入 v2 板，不写状态栏。
5. **草稿写满 localStorage 时不再静默失效**：原实现写失败只改脚注文字，草稿其实已经不再保存；现在按最旧的其它报告草稿腾空间（`at` 升序，绝不动当前 key），并在状态栏写明“为腾出空间清理了最旧的 N 份其它报告草稿”；腾到已释放字节超过本份大小仍写不进去时停止并**把已移走的草稿放回**，报“草稿未能保存：浏览器存储已满，请用‘保存 / 导出 → 另存为 HTML’保留结果”。另在保存成功但含页面导入样本时改写脚注：“草稿已保存在此浏览器（不含页面导入的 N 个样本数据；关闭后需重新导入或另存为 HTML）”。

## 验证

### 新增契约测试

- `tests/check_html_draft.cjs` + `tests/test_html_draft.py`（5 个 Node 契约 + 1 项源码断言）：
  - `draft.restore-keeps-plan-and-view-when-sources-are-gone`：0 条目、缺来源的草稿恢复后不抛错、条目被剔除、门保留、提示缺失、可撤销。
  - `draft.restore-keeps-entries-whose-sources-are-still-there`：来源还在时完整恢复，提示为普通文案。
  - `draft.reopen-after-import-restores-the-gates-and-explains-the-samples`：真实导入合成 FCS → 保存草稿（断言脚注含“不含页面导入的 1 个样本数据”）→ 用同一份空白 HTML 重新开一个 harness 灌入该草稿 → 点恢复，断言门回来、样本被剔除并说明。
  - `draft.write-evicts-the-oldest-other-drafts-when-the-bucket-is-full`：配额刚好只够一份时，删掉最旧的那份其它报告草稿并如实报告。
  - `draft.write-keeps-other-drafts-when-it-cannot-fit-at-all`：配额小到写不进去时，其它草稿必须原样保留。
- harness（`tests/facs15_contract_harness.cjs`）新增内存 localStorage（可设 `storage.quota` 与 `storage.seed`）和 `saveDraft`/`setDraftSaved` 两个只增不改的接缝；`persist()` 拆出 `saveDraft()`，因为 350 ms 去抖在 harness 里不会触发。

### 浏览器实测（真实 Chrome，1.31.59 空白工作台）

把修好的空白工作台用本地 http 打开（页面 CSP 是 `connect-src 'none'`，页面内 `fetch` 一律被拒，因此用页面内脚本直接写 localStorage 造出“导入了样本后保存的草稿”）：

| 步骤 | 结果 |
| --- | --- |
| 造草稿：workspace 里 1 个 entry 指向不存在的 `sourceId`，组方案里放 1 个门 `Gate 1` | 写入 1424 字节 |
| 重新加载 | 横幅：`发现这个报告的本地草稿（其中 1 个样本的数据不在本文件中）。`（旧版这里只说“发现这个报告的本地草稿。”） |
| 点“恢复草稿” | 横幅消失；状态栏 `已恢复草稿中的方案与视图；1 个草稿样本的数据不在本文件中（页面导入的 FCS 不随草稿保存），请重新导入这些 FCS 或打开另存为 HTML 的文件`；`entries=0`、`plan.gates=['Gate 1']`、空工作台界面显示、撤销可用、`window.onerror`/`unhandledrejection` 均无记录 |
| 修复前的同一操作（1.31.58） | 横幅不变、状态栏不变，抓到 `Workspace: entry references missing physical source: …`；即便绕过这一条，状态栏也会被 `PlotBoard: entryId must be a nonempty safe string` 覆盖 |

恢复失败的回滚路径也在浏览器里观察到了：故意造一份含重复门 ID 的草稿时状态栏显示 `恢复草稿失败：Workspace: duplicate or reserved gate ID: Gate 1；已保留文件中的版本`，横幅保留、原状态未变。

### 回归

完整套件两次运行（改动前基线 375 passed、1 skipped）：

| 运行 | 结果 | 说明 |
| --- | --- | --- |
| 第一遍 `tmp/full_suite.log` | 377 passed, 1 skipped, 0 failed（150.44 s） | app.js / plotboard.js / template.html / 测试夹具改动后 |
| 第二遍 `tmp/full_suite2.log` | 377 passed, 1 skipped, 0 failed（149.19 s） | 追加 `scripts/html_report.py` 的版本指纹改动后 |

唯一跳过项是本机 Windows 符号链接权限限制（`test_workspace_batch.py`）。本次改动只涉及浏览器端 `app.js`、`plotboard.js`、`template.html`、打包用的 `html_report.py` 与测试夹具，不触及数值引擎、解析器、Python 分析命令与导出格式；`analyze`/`workspace-analyze`/`wsp-*` 等路径的产物与事件、补偿、变换、统计均未改动。

### 顺带修掉的交付问题：内置副本可能带着上一版版本号

`_assets_digest()` 只覆盖 `assets/report/*` 与 `template.html`，看不到 Python 侧的版本号；而内置副本的 `meta.versions`（也就是工作台右上角那个 `v1.31.xx` 徽标）是在**构建副本时**写进去的。于是本次 1.31.59 交付时实测：`facs.py shell` 返回 `source: bundled`，产物徽标仍显示 `v1.31.58`。修法是把 `VERSION` 一起喂进摘要（`shell-build-<schema> + skill-<版本> + 资产`），这样跨版本的副本一律判为过期，`shell` 会自己重建并刷新内置副本，不会再把上一版的副本发出去。`assets/workbench.json` 已同步刷新（`asset_digest = 7e8fe3e5…`，1 801 541 字节）。

### 交付物（本机实测）

| 文件 | 事件/样本 | 备注 |
| --- | --- | --- |
| `空白工作台_1.31.59.html` | 0 样本 | 徽标 `v1.31.59`；启动干净，改主题即写入 8 365 字节草稿；缺来源草稿恢复如上 |
| `HEK_demo_1.31.59.html` | 12 样本 / 各 10 000 内嵌（原始 120 419） | 有数据的报告：横幅为普通文案，恢复后 12 条目、门与当前样本都在，状态栏“已恢复此浏览器中的草稿”，无错误 |
| `脾脏_demo_1.31.59.html` | 2 样本 / 各 100 000 内嵌（原始 5 000 000） | 补偿 none；两个样本都提示内嵌 SPILL 未启用 |


### 已知边界

- 草稿永远不会带回事件：空白副本里导入的样本只有“另存为 HTML”的文件才带着；恢复草稿只能恢复门/方案/视图，这一条是设计而非缺陷，本次把它明确写到了横幅、状态栏与文档里。
- 只清一次、只清最旧的其它报告草稿；同一浏览器里所有报告共用一个约 5 MiB 的 localStorage 桶，长期反复导入大样本仍可能写满，届时按状态栏提示另存 HTML。
- 没有对“用户手动删除某个草稿后恢复”等路径做穷举；恢复逻辑只保证：要么完整恢复（可撤销），要么回滚到文件版本并报出原因。
