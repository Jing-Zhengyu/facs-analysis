## 改了什么

<!-- 一两句话说清行为变化，不要只贴 diff 摘要。 -->

## 为什么

<!-- 关联 issue / 用户反馈 / 验证记录。 -->

## 怎么验证的

- [ ] 本地完整回归通过（`pytest tests -q`）
- [ ] 涉及 UI / 浏览器改动：说明实际打开过的报告和操作路径
- [ ] 涉及数值 / 门 / 补偿：说明对照方式（合成已知答案或 FlowJo/FlowUtils 对照）
- [ ] 未执行的项目在此说明原因

## 文档与版本

- [ ] 行为变化已同步 `SKILL.md` / `CHANGELOG.md`
- [ ] 面向用户的功能有变化时同步 `README.md` 与 `README.zh-CN.md`
- [ ] 新增的代码 / 素材 / 依赖符合仓库 `LICENSE` 条款
- [ ] 需要时补充了 `references/*-validation.md`
- [ ] 版本号一致（`SKILL.md`、`CHANGELOG.md`、`README.md` / `README.zh-CN.md` 当前版本、`scripts/facs_version.py`）

## 风险与回滚

<!-- 影响范围、已知未覆盖场景；如有破坏性变更，写明回滚方式。 -->
