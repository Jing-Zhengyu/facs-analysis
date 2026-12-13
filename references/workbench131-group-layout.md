# 1.31.0 组图画布与坐标轴连线验证记录

## 功能

- 组图编辑器固定占满结果抽屉主体区域，右侧属性栏加宽到约 390px，属性栏独立滚动。
- 初始适应窗口、适应内容、100% 和放大滚动沿用同一套页面坐标/viewport 模型。
- `Plot.draw()` 返回的 `mapping.rect` 作为每个 figure 的真实绘图区缓存。
- 父子连线终点使用子图 `plotRect` 边界，不再使用包含标题和外层留白的 figure 外框。
- `routeConnector()` 支持沿父图外边界和其它图框进行避障；屏幕、样品块、SVG、PNG 共用 connector records。

## 验证

- `node tests/check_layout_model.cjs assets/report`：12/12 通过。
- 覆盖绘图区边界端点、障碍路由、曲线/折线和旧版布局规范化。
- `node tests/check_html_shell.cjs assets/report --case=layout`：自动创建组图、保存恢复、样品上下文、删组清理契约通过。
- 真实 HEK demo 已检查 12 个样品和组图入口；绘图区缓存在异步 figure 渲染完成后刷新连接。
- 全量 pytest：342 passed、1 skipped、1 failed；唯一失败为既有 `right-list.multi-click-statistics-only`。

## 产物

- 版本：1.31.0
- 工作台：`out/workbench_130_final2.html`（应在下一次资源重建后生成 1.31 文件）
- HEK/spleen demo：沿用任务目录中 1.30 数据块并同步共享组图资源。
