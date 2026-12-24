# 1.34.7 对数坐标十进制次刻度（2×…9×10^e）验证

日期：2026-12-18。范围：`assets/report/plot.js`；版本号同步 `SKILL.md`、`README.md`、`scripts/facs_version.py`；`assets/workbench.html`、`assets/workbench-1.34.7.html`、`assets/workbench.json` 重建。

## 改动

- `logMinorTicks` 由 1.34.6 的显示空间十等分改为按真实值的十进制倍数绘制：每个数量级在 `2×10^e, 3×10^e, …, 9×10^e` 处各画一条次刻度（每数量级 8 条，3 个数量级 24 条），越靠近下一数量级越密，符合对数纸习惯。
- 次刻度仍为主刻度长度的 55%；与主刻度或已画次刻度像素距离不足 2 px 时省略。
- 线性轴与公开 `ticks()` 返回值不变；`Plot.draw`/`Plot.svg` 共用 `axes()`。

## 验证

- `tests/check_html_shell.cjs` 中 `plot.log-axes-draw-decimal-minor-ticks`：X/Y 各 3 个数量级、log10 变换下各得到 24 条次刻度；首个数量级位置匹配 `log10(i+2)` 比例（2×…9×10^e）；确认相邻刻度间距向下一数量级递减；线性轴无对数次刻度。通过。
- 与 1.34.8 一起复验：`tests/test_html_shell.py` 7 passed、`tests/test_html_contract15.py` 58 passed。
