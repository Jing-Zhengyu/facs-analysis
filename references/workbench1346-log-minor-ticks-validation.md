# 1.34.6 对数/Logicle 坐标轴细分次刻度验证

日期：2026-12-18。范围：`assets/report/plot.js`；版本号同步 `SKILL.md`、`README.md`、`scripts/facs_version.py`；`assets/workbench.html`、`assets/workbench-1.34.6.html`、`assets/workbench.json` 重建。

## 改动

- 新增 `logMinorTicks(p, m, major, range, transform, horizontal, length, ink)`：对 `nonlinear(transform, range)` 的坐标轴（log / logicle / asinh 等），每个数量级在显示空间按 10 等分取 `10^(e + k/10)`（k=1..9），绘制 9 条次刻度线。
- 次刻度长度为主刻度的 55%（`length * .55`），颜色与主轴相同（经典流式为 `#000000`，其他图型为 `m.border`）。
- 逐像素去重：与最近主刻度或已绘制次刻度距离不足 3 px 时省略，避免小图/缩略图重叠。
- 只处理正数区间；Logicle 负区/0 区不添加对数次刻度。线性轴的非经典图型保持原样（经典流式线性轴仍按原 5 等分）。
- `Plot.draw` 和 `Plot.svg` 共用 `axes()`，因此画布、组图、批量检查与 SVG 导出同步获得次刻度；公开 `ticks()` 返回值未改。

## 验证

- 新增契约 `plot.log-axes-draw-ten-subdivision-minor-ticks`（`tests/check_html_shell.cjs`）：用记录画线的 Canvas 桩调用真实 `Plot.draw`，X/Y 均为 3 个数量级的 log 轴，各得到 27 条次刻度（3×9），同一数量级内 9 条线等距；线性轴（非经典）保持 0 条次刻度。通过（1/1）。
- 真实 Chrome（`out/report.html`，v1.34.6，GFP-A × PE-Texas Red-A 两个 Logicle 轴）：画布 y 轴 10^2–10^5、x 轴 10^2–10^5 之间可见均匀细小的次刻度；截图核对通过。
- 重建摘要：`30f0a70b4afe8c08ed4dc08ddef820a3933e83df80a4ce6a59c4756ba883e604`。
