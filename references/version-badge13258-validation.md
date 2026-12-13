# 1.31.58 验证记录：工作台显示文件版本号

日期：2026-11-22

## 需求

工作台界面里看不出这份文件是哪一版生成的；需要找个固定位置显示版本号。

## 实现

- **位置**：顶部标题区第二行，“流式工作台 │ ● 离线文件”后面加一个胶囊徽标（`#app-version`，11 px、1 px 圆角边框、透明度 .55），不占额外行高，窄屏也不挤压标题。
- **取值**：`meta.versions.skill`，即生成这份文件的构建版本。悬停 `title` 同时列出 `Python / flowkit / flowio` 版本。旧报告或第三方拼装的文件没有 `versions` 时徽标隐藏，不显示空白胶囊。
- **语义**：显示的是**本文件**的构建版本，不是打开它的浏览器或当前 skill 版本；另存 HTML 时随 meta 一起保留，旧报告重开仍显示自己的版本。
- 代码：`template.html` 加元素、`report.css` 加样式、`app.js` 加 `paintAppVersion()` 并在启动时调用（`repairState()` 与标题赋值之后）。

## 验证（真实 Chrome，1.31.58 空白工作台，file:// 打开）

| 项 | 结果 |
| --- | --- |
| `#app-version.hidden` | `false` |
| 文本 | `v1.31.58` |
| title | `FACS 工作台 1.31.58 · Python 3.13.2 · flowkit 1.3.2 · flowio 1.4.0` |
| 计算样式 | 11 px、`opacity .55`、1 px 实线边框 |
| 位置 | 在 `.app-header` 内，与“离线文件”同一行；两者包围盒 top 34.8 / bottom 51.8 完全一致（居中同一行），右侧留 8 px |

截图确认徽标紧跟“离线文件”，不与“数据来源 / 补偿设置”或右侧按钮重叠。

## 回归

- `tests/check_html_contract15.cjs` 新增 `header.shows-the-build-version-of-the-open-file` 与 `header.hides-the-version-badge-without-a-recorded-version`，并在 `tests/test_html_contract15.py` 的 CASES 中登记。
- 测试夹具 `tests/facs15_contract_harness.cjs` 增加可选 `versions` 并暴露 `paintAppVersion`（该夹具只执行 app 的声明部分，不跑真实启动 IIFE，因此直接调用同一函数验证徽标内容）；真实启动路径由浏览器验证覆盖。

全量 pytest：`python -I -B -m pytest tests -q`（任务目录 basetemp）：**375 passed、1 skipped、0 failed，141.35 s，exit 0**（win32 / Python 3.13.2）。

## 未覆盖

- 老版本报告（生成时 meta 无 `versions`）只验证了隐藏逻辑的单元契约，没有逐份打开历史 HTML 复核。
- 徽标不显示当前 skill/浏览器版本；它只陈述文件自身的构建来源。
