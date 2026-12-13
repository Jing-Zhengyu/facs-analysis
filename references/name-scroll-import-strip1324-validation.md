# 1.31.24 样本名滚动与导入公共片段清理验证记录

## 需求

1. 样本名过长时不要只显示省略号，要能滚动看到全名。
2. 导入 FCS 确认框增加一个**默认不勾选**的选项：识别本批次样本名中相同的部分（例如 `Specimen_LSR_`），删除后再导入。

## 实现

### 样本名滚动（`app.js` + `report.css`）

- 行内由 `<span class="sample-name">` 改为 `<span class="sample-name"><span class="sample-name-text">…</span></span>`。
- `.sample-name` 设为 `container-type: inline-size`，`.sample-name-text` 为 `inline-block`。
- 悬停、键盘聚焦、当前选中行触发 `sample-name-scroll`：`translateX(min(0px, calc(-100% + 100cqw)))`——`100%` 是文字自身宽度，`100cqw` 是行宽，所以位移恰好等于“文字宽 − 行宽”；名字放得下时 `min()` 返回 0，不动。不再用 `text-overflow: ellipsis`，避免滚动时右侧一直挂着省略号。
- `prefers-reduced-motion: reduce` 时关闭动画。

### 导入公共片段清理（`fcs-import.js`）

- 新增 `sharedNamePart(names)`：先去掉 `.fcs` 再求所有名称的**最长公共子串**（大小写不敏感），长度 < 4 视为没有。去掉扩展名是为了避免 `.fcs` 自己成为公共片段。
- 新增 `withoutSharedPart(name, part)`：删除该片段；若删除处原本两侧或片段自身带分隔符，则在接缝补一个 `_`，纯词中删除则原样拼接（`001_Specimen_LSR_x` → `001_x`，`abcXYZdef` → `abcdef`）。
- `nameStaged()`：`stage.stripCommon === true` 时对**新导入**行使用清理后的文件名；重新挂回的已有来源不改名。
- 确认框在“删除样品名末尾的 _001、_002 等编号”下新增“删除样品名中相同的部分（检测到的片段）”，默认不勾选；未检测到时复选框禁用并注明。
- 不改 SHA256、事件、通道、分组与补偿。

## 验证

- Node 单元（新增契约 `import.shared-name-option-strips-the-common-part`）：
  `Specimen_LSR_ee_vs_001.fcs` + `Specimen_LSR_Nm60_002.fcs` → `Specimen_LSR_` → `ee_vs_001.fcs`、`Nm60_002.fcs`；`a.fcs`/`b.fcs` 不误判 `.fcs`；`HEK293T_1-1`/`HEK293T_1-2` → `HEK293T_1-`。
- Chromium 实测（真实 `File` 触发导入确认框）：新增复选框默认未勾选，标签显示“删除样品名中相同的部分（Specimen_LSR_）”；勾选后列表变成 `001_ee_vs_v2.fcs`、`002_ee_vs_v2.fcs`、`003_Nm60.fcs`。
- 滚动位移实测：行宽 184 px、文字 341.5 px → `translateX(-157.5px)`（正好等于差值）；文字 108 px 时位移为 0。
- `pytest tests/test_html_shell.py tests/test_html_contract15.py`：见下方运行结果。

## 版本

1.31.24；内置空白工作台同步重建。
