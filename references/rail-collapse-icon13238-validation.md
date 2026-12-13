# 1.31.38 群体栏折叠按钮外观验证记录

## 需求

群体栏收起后，剩下的折叠图标不好看。

## 实现

- 折叠按钮内容从字库字符 `‹ / ›` 改为 14px SVG 折角图标（`stroke-linecap/linejoin:round`），展开态开口向左，收起态用 `transform:rotate(180deg)` 翻成向右，带 150ms 过渡。
- 按钮本身 26×26、8px 圆角、1px 边框、浅阴影；清掉全局 `button` 的 `min-width/min-height:30/32px` 约束。
- 收起时群体栏不再保留细长的边框卡片：`rail-collapsed` 状态下栏体 `border:0;background:transparent`，列宽 34px，按钮 30×30 独立浮在顶部居中。

## 验证

- Chromium 实测（HEK 1.31.38 全屏）：收起后按钮 30×30，SVG 14×14，`rotate(180deg)` 生效；栏体边框 0px、背景透明、宽 34px；按钮中心命中自身（可点击）。

## 版本

1.31.38。
