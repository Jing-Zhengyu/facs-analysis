# 1.31.51 验证记录：Ctrl+Z 与控件焦点

日期：2026-11-20

## 问题

删除门后有时按 Ctrl+Z 没反应，必须先点一下窗口空白处再按。

## 原因

全局快捷键处理器的让行规则过宽：

```js
if (dialog[open] || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
```

只要焦点停在**任何** `SELECT`（图形、配色、布局、样本下拉）、复选框或滑块上，撤销/重做/保存都会被跳过。改完下拉框后焦点仍留在那个控件上，于是 Ctrl+Z 看起来“失效”；点击页面空白把焦点移走后自然恢复。

## 修复

只对真正需要原生文字撤销的目标让行：

- `TEXTAREA`；
- `contenteditable` 区域；
- `INPUT` 且类型不是 checkbox / radio / range / color / file / button / submit / reset / image（即文本、数字、搜索等输入）；
- 仍然保留“有打开的 dialog 时不让行”。

焦点在下拉框、复选框、滑块、按钮等控件上时，Ctrl+Z / Ctrl+Shift+Z / Ctrl+S 照常触发应用级撤销、重做与保存。

## 验证（真实 Chrome，file:// 合成报告）

| 场景 | 结果 |
| --- | --- |
| 删除 Gate 3 → 焦点放到 `#plot-type`（SELECT）→ Ctrl+Z | Gate 3 恢复 |
| 删除 Gate 3 → 焦点放到 `#selected-gate-name`（文本 INPUT）→ Ctrl+Z | 应用不撤销（保留原生文字撤销），Gate 3 仍删除 |
| 同上，再在页面空白处 Ctrl+Z | Gate 3 恢复 |

全量 pytest：见下方结果。

全量 pytest（`python -I -B -m pytest tests -q`，任务目录 basetemp）：**372 passed、1 skipped、0 failed，153.95 s，exit 0**（win32 / Python 3.13.2）。

## 未覆盖

- 真实键盘输入（而非合成 KeyboardEvent）在 IME 组合状态下未逐一测试；`isComposing` / `keyCode===229` 的原有保护保留。
- 打开 dialog 时仍不响应应用级快捷键，这是有意行为（避免与对话框编辑冲突）。
