# FACS 1.36.1 批量导入后样本无法显示修复验证

## 问题

批量导入多个 FCS 后，首个样本正常显示；点击第 2 个及之后的样本时，图位显示“无法激活此图：Sample needs channels”。

## 根因

- 批量导入中除首个文件外，其余文件以 `activate=false` 提交（`fcs-import.js` 的 `activate: !session.hasImported && session.activate`）。
- 非激活分支的 `importCommitted` 只执行 `sampleRows(); queueDraft(); message(text)`，不调用 `refresh()`/`repairState()`。
- `physicalSources` 只在启动与 `repairState()` 中从 `meta.samples` 填充；新来源已追加到 `meta.samples`，映射却缺失。
- `sample()` 用 `physicalSources.get(e.sourceId)` 取来源，得到 `undefined`，返回对象缺少 `channels`；点击新样本触发 `loadOrdinaryPanel` → `contextualTransform`/`resolveChannel`，抛出 `Sample needs channels`，图位被标记为 invalid。

## 修复

- `app.js` 新增 `syncPhysicalSources()`，在 `importCommitted` 入口（两种激活模式）与 `repairState()` 中同步映射。
- `sample()` 通过 `physicalSource(id)` 取来源；映射缺失时从 `meta.samples` 回查并补入映射。
- 不改事件、补偿、门、统计与导出语义。

## 验证

- 新增 `tests/check_workbench_batch_import.cjs` 与 `tests/test_workbench_controls.py::test_workbench_batch_import_second_sample_displays`：一次导入两份互异合成 FCS，点击第二个样本后图位状态不为 invalid、无 `Sample needs channels`，并发出对应样本的 view 请求。
- 真实浏览器（本地同源测试页，三份 50,000 事件、11 通道含 SPILL 的合成 FCS）批量导入后点击第 2 个样本，图位正常进入 `ready` 并绘图。
- 完整 pytest 回归通过。
