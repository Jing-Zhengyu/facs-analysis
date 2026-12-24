# 1.34.8 主刻度与次刻度显眼度验证

日期：2026-12-18。范围：`assets/report/plot.js`；版本号同步 `SKILL.md`、`README.md`、`scripts/facs_version.py`；`assets/workbench.html`、`assets/workbench-1.34.8.html`、`assets/workbench.json` 重建（保留 1.34.7 的十进制次刻度 2×…9×10^e 逻辑）。

## 改动

- 主刻度长度：普通图 5 → 7 px，紧凑图 4 → 6 px，缩略/预览图 3 → 4 px。
- 主刻度线宽：1 → 1.5 px。
- 次刻度长度：主刻度的 55% → 62%；次刻度线宽：1 → 1.25 px。线性（经典流式 5 等分）与对数/Logicle（2×…9×10^e）次刻度统一。
- 刻度线颜色改用 `tickInk`（`tickColor`，默认非经典为 `m.muted` `#415769`，经典流式为 `#000000`），比原轴线色 `#778497` 更深；坐标轴边框保持原样。
- `Plot.draw` 与 `Plot.svg` 共用 `axes()`，SVG/PNG 导出同步变粗变长。

## 验证

- 更新契约 `plot.log-axes-draw-decimal-minor-ticks`（`tests/check_html_shell.cjs`）：三数量级 log 轴仍为每数量级 8 条十进制次刻度（24 条），次刻度长度 `7×0.62=4.34 px`、线宽 1.25 px；主刻度长度 7 px、线宽 1.5 px；线性轴无对数次刻度。通过（1/1）。
- 真实 Chrome 截图核对：GFP-A × PE-Texas Red-A 的 Logicle 轴主次刻度均明显更粗、更长、更深；`tests/test_html_shell.py` 7 passed、`tests/test_html_contract15.py` 58 passed。
- 重建摘要：`abc68032180744f2d771843c2cafe06081d5d6c007f791c29b2e655d142c999b`。
