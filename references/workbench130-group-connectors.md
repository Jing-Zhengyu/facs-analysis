# 1.30.0 组图自动建画布与父子连线验证记录

## 功能

- 进入“组图”抽屉页时，当前分组若没有组图文档会幂等创建“组图 1”；重复挂载、刷新和异步重绘不会重复创建。
- 自动创建的组图直接显示白色空画布、滚动视口和右侧属性栏，不再阻断用户等待“新建组图”。
- 父图和子图属于同一样品时，父图中子门的真实门轮廓作为连线源点，子图朝向父图一侧的矩形边框作为终点。
- 连线路由增加父图外边界和其它图框的避障处理；曲线使用圆角路径，折线使用多段路径。
- 模板、样品块、SVG、PNG 均使用同一 connector records 和坐标变换；连接层在图层上方，PNG 在图像绘制后叠加连线。

## 数据与兼容

- 组图仍存储在 `state.layouts`，旧数据结构不改。
- 删除分析门时，引用该门的组图 figure/stat 保留位置和样式并标记 `missingGate`，不静默改成 root。
- 门轮廓几何继续复用 `layoutGateBox()` 的通道解析、补偿和 raw/transformed 转换。

## 验证

- `node tests/check_layout_model.cjs assets/report`：11/11 通过，新增障碍路由契约。
- `node tests/check_html_shell.cjs assets/report --case=layout`：4/4 通过，新增首次进入自动建组图、重复刷新不重复创建契约。
- 真实 HEK demo：已加载 12 个内嵌样品，组图标签可见；组图界面固定画布和右侧属性栏可见。IAB 对滚动后标签点击存在超时，自动建图由 HTML 契约覆盖。
- 全量 Python 回归：342 passed、1 skipped、1 failed；唯一失败为既有 `right-list.multi-click-statistics-only`，与本次组图连线和自动创建改动无关。

## 产物

- 版本：1.30.0
- 空白工作台：`out/workbench_130_final2.html`
- 数据 demo：`out/HEK_demo_130.html`、`out/spleen_demo_130.html`
- 内置 bundle asset digest：`c1fca53202aa847a282bc5709a675b36e87b36e5cdfc24e2dcd660b0db4b843f`
