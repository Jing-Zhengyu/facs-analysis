# 1.37.0 验证记录：25 图（5×5）多图布局

- 改动：`assets/report/layout-picker.js`、`plotboard.js`、`template.html`、`report.css`、`app.js` 新增 `twenty-five` 布局；20 图、36 图及既有布局不变。
- 契约：`tests/check_html_contract15.cjs` 校验 25 图在布局列表中位于 `twenty` 与 `thirty-six` 之间、尺寸 5×5、25 个图标格、`layoutSpec('twenty-five')` 为 `{count:25, cols:5, slots:24}`，保存后恢复正常。
- 回归：`tests/test_html_contract15.py`（含 `check_html_contract15.cjs`）60 passed；完整 pytest 回归 414 passed（258.87 s，win32/Python 3.13.2/pytest 9.2.0）。
- 浏览器：1.37.0 `html` 报告切换到「25 图」显示 25 个面板槽位；逐个拖入 5 个门视图并为 5 行分配 5 个样本后，25 个图位全部渲染，切换其他布局正常。
- 素材：README 首图 `docs/images/hero.webp` 为 1920×1080（16:9）全屏视口下的 25 图界面（5 样本 × 5 门，首屏显示前两行，滚动查看全部），同批更新了统计绘图、组图与快速操作 GIF 的版本徽标。
