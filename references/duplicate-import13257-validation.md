# 1.31.57 验证记录：同一个 FCS 可重复导入到同一或不同分组

日期：2026-11-21

## 问题

同一份 FCS 导入过一次后，再次拖入（无论是在同一分组还是另一个分组）只会在提示里显示“重复跳过”，无法得到第二个分析条目。想在同一分组里对同一份数据换一种门/统计、或把同一份数据放进两个分组分别分析时，只能先“复制样本”，而拖放路径无法做到。

## 原因

`stageFiles` 对已登记来源（同一 SHA256＋同一事件表示）做去重：

```js
if (state.workspace.entries.some(e => e.sourceId === existing.id) || stage.rows.some(...)) {
  stage.skipped.push({ name, sourceId: existing.id }); continue;
}
```

只要该来源还有任意 entry 引用，就直接跳过；`commitStaged` 里 entry ID 也固定为 `import-<sourceId>`，重复写入会撞 ID。1.26.1 的“删除后再拖入挂回原条目”正是依赖这个固定 ID。

## 修复

重复导入按“新逻辑条目”处理，物理来源与事件保持不变：

1. **暂存**：已登记来源不再跳过，而是生成 reuse 行并标记 `again`（该来源已有 entry 引用）和 `copyOf`（该来源最早的 entry）。来源的 entry 全部被删除后再拖入仍走原 ID 挂回，保持幂等。
2. **命名**：`again` 行沿用批次前缀序号，取下一个空闲前缀、主干不变（`001_dup.fcs` → `002_dup.fcs` → `003_dup.fcs`），不加“副本”后缀；前缀缓存在行上，勾选/取消“删除末尾编号”时不会重新编号。物理来源名保持不变。
3. **提交**：entry ID 以 `import-<sourceId>` 为基名，被占用时依次加 `-2`、`-3`……；`copyOf` 只在指向同来源的真实 entry 时写入。导入完成后激活的是本次新建的条目，而不是“该来源最早的条目”。
4. **提示**：确认框逐行显示将创建的名称并标注“再次导入已登记来源”，说明“同一来源的 N 个文件会新建逻辑条目（共享事件，不是生物学重复）”；提交消息同样计数。跳过计数不再出现。
5. **其他**：来源注册（Worker ACK）、事件块、meta 都不重复；撤销一次只移除新条目，redo 可恢复。

## 验证（真实 Chrome，1.31.57 工作台）

工作台 CSP 为 `connect-src 'none'`，页面无法自行读取本机文件；本次把同一份构建产物复制为测试页，仅把 CSP 改成 `connect-src 'self'`，再用页面内 `fetch('dup.fcs')` 构造 `File` 并通过 `DragEvent` 触发真实的 drop 监听（产品文件未改动，上传的 SHA256 与本地文件一致：`4ca273d5…b7737ce`，589 字节）。

| 操作 | 结果 |
| --- | --- |
| 首次拖入 | 新建分组 `001_dup`，1 个条目，1 个事件块 |
| 再次拖入（页面空白处，新分组） | 确认框显示 `002_dup.fcs · 再次导入已登记来源`；导入后新分组 `002_dup`，第二个条目名为 `002_dup.fcs`（原 `001_dup.fcs`），无“副本”后缀（列表里仍保留原有的“· 副本”来源标记）；事件块仍为 1 |
| 第三次拖到已有分组 `001_dup` | 确认框显示“加入已有分组”；条目 `003_dup.fcs` 落在该分组，两个条目同 sourceId、不同 entry ID |
| 切换这两个条目 | 顶部计数都是 `N=3`（同一来源事件），无报错 |
| Ctrl+Z / Ctrl+Shift+Z | 撤销只移除新条目，重做恢复同一分组与名称 |

## 回归

- `tests/test_fcs_import.py::test_sha_representation_duplicate_policy_undo_and_redo` 改为新策略：已登记来源再次导入 `imported=1`、`skipped=0`、来源数不变、entry 名唯一、`copyOf` 指向同来源条目、第二次导入再产生第三个条目。
- 新增 `test_reimport_into_the_same_group_adds_a_copy_there`：带 `groupId` 的再次导入落在目标分组。
- `tests/check_html_shell.cjs` 的 `blank.dropping-the-same-file-after-removing-entries-reattaches-it` 增加：空组挂回仍用原 ID；再次拖入得到第二个条目、名称为下一个前缀且不含“副本”、确认框标注“再次导入已登记来源”且不再出现“重复跳过”。

全量 pytest：`python -I -B -m pytest tests -q`（任务目录 basetemp）：**373 passed、1 skipped、0 failed，139.73 s，exit 0**（win32 / Python 3.13.2）。

## 未覆盖

- 浏览器验证用的是只放宽 CSP（`connect-src 'self'`）的同一份构建副本，以便页面内 `fetch` 读取测试 FCS；产品文件保持 `connect-src 'none'`，导入代码与构建产物一致。
- 同一文件的“再次导入”与“复制样本”语义一致（复用来源与事件、算逻辑副本），但没有额外限制数量；同一分组内多次导入会得到多个同名加序号的条目，需要用户自行删除多余条目。
