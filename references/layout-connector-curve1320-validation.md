# 1.31.20 记录：组图父子连线曲线

## 问题

组图（版面）里父图到子图的连线在“曲线”模式下看起来仍像折线：

- 路径实际算出了父图外框的出口点，但在拼装曲线点时被丢掉，直线段直接从门轮廓跳到下一个折点，产生一段长斜线。
- 正交避障路径贴着障碍外扩框走，会留下几像素的小台阶；这些台阶被小半径圆角修饰后变成可见的波浪。
- 终点取“面向父图的那条边”，同排子图常常落到左边或下边，线正好压过刻度和坐标轴标题文字。

## 修改

`assets/report/layout-model.js`

- 曲线路径改为 `[门轮廓 → 父图外框出口 → 避障折点 → 框外进线点 → 子图边框]`，出口点固定保留，不再被简化删除。
- 新增 `simplifyWaypoints()`（Douglas–Peucker，容差 9px）与 `pruneShortHops()`（合并 24px 内相邻折点），先用容差合并贴边台阶，再统一用“最大 18px、不超过相邻段 45%”的圆角过渡。
- 新增 `simplifyRoute()`：把简化分成若干段执行，出口点与进线点作为分段端点，避免结构点被误删。
- 新增 `toNormal` 选项：连线先走到子图边框外 18px，再垂直进入边框，杜绝“沿着图框线横穿”。
- `elbow`（折线）分支保持原输出。

`assets/report/layout-editor.js`

- `figureBorderPoint()` 返回入口点及外法线；当原入口落在左边或下边（刻度和轴标题所在边）时，在“上/右/左/下”四个候选里按距离加罚分选择，只有代价增加不超过 220px 才改边。
- 屏幕、SVG 导出的连线补 `stroke-linecap/stroke-linejoin: round`，与 PNG 画布一致。
- 修正 PNG 连线路径解析：正则由 `/[MLCQ]|-?\\d+(?:\\.\\d+)?/g` 改为 `/[MLCQ]|-?\d+(?:\.\d+)?/g`。原写法里的 `\\d`/`\\.` 在正则字面量中匹配的是反斜杠字符，导致 PNG 无法解析任何坐标。

`tests/check_layout_model.cjs`

- 新增 `layout.curve-connector-enters-the-frame-square`：给定 `toNormal` 时，路径必须以上下或左右方向的直线段贴到子图边框。
- 更新 `layout.curve-connector-crosses-parent-frame-exit` 与避障路径断言，改为核对“经过父图出口、以 cubic 过渡、终点仍是子图边界”。
- 新增 `layout.elbow-route-output-remains-unchanged`，锁定折线模式输出不变。

## 验证

- `node tests/check_layout_model.cjs`：17/17 通过。
- `pytest tests/test_html_contract15.py tests/test_html_shell.py tests/test_html_dialogs.py tests/test_html_workspace.py`：49 passed。
- 用真实 `layout-model.js` 生成曲线核对页（`out/connector_curve_check.html`），在 Chromium 中确认：转角为连续圆弧、无台阶波浪、入口垂直贴框、不再沿图框横穿。
- 说明：本机保存的示例报告里没有组图版面，无法在旧存档页面上直接复现连线；页面级证据来自上述核对页和契约测试。
