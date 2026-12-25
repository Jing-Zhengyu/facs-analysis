# 协作指南

本仓库是 `facs-analysis` skill 的私有开发仓库，采用 [LICENSE](LICENSE)（MITNC-1.0，MIT + NO CLAUDE License，排除 Anthropic PBC 及其关联方）。`SKILL.md` 和 `CHANGELOG.md` 是使用文档兼版本记录，`README.md` 是项目介绍与入口，`scripts/`、`assets/` 是实际交付物，`tests/` 是回归测试。

## 环境准备

```bash
git clone https://github.com/Jing-Zhengyu/facs-analysis.git
cd facs-analysis
python -m venv .venv
source .venv/Scripts/activate      # Windows
# source .venv/bin/activate        # macOS / Linux
python -m pip install -r requirements.txt pytest
```

测试还会用到 Node.js（`node` 需在 PATH 中）。Python 支持 3.11–3.13。

## 分支与提交

- `main` 保持可发布状态，不直接提交功能改动。
- 每项改动开分支：`feature/<简短描述>`、`fix/<简短描述>`、`docs/<简短描述>`。
- 提交信息用一句话说清“改了什么”：

  ```text
  fix: 修正补偿预览在窄屏下的列宽裁切
  feat: 统计绘图支持配对键
  docs: 补充 1.33.0 验证记录
  ```

- 一个 PR 只做一件事；顺手重构和功能改动分开提交。

## 测试

提交前在本地跑完整回归。建议在仓库外的任务目录里跑，避免测试产物落进仓库：

```bash
TASK="$(mktemp -d)"
SKILL="$(pwd)"
cd "$TASK"
"$SKILL/.venv/Scripts/python.exe" -I -B -m pytest "$SKILL/tests" -q \
  --basetemp="$TASK/run" -o cache_dir="$TASK/pytest_cache"
```

- macOS / Linux 把解释器换成 `"$SKILL/.venv/bin/python"`。
- 需要 Node 的用例在缺少 `node` 时会跳过，看到 skip 先确认是不是这个原因。
- Windows 上 `test_workspace_batch.py` 因符号链接权限可能跳过，属预期。
- 只改文档或 assets 时可以先跑相关专项，但合并前以完整回归为准。

## PR 流程

1. push 分支后开 PR，描述里写清楚：改了什么、为什么、怎么验证。
2. CI 的 `pytest (windows-latest)` 必须通过；`pytest (ubuntu-latest)` 目前是非阻塞的实验项。
3. 至少一位协作者 review 后合并；合并后删除分支。
4. 涉及行为变化的 PR，同步更新 `SKILL.md`、`CHANGELOG.md` 的版本说明和对应的 `references/*-validation.md`；如果面向用户的功能有变化，同时更新 `README.md` 的当前版本号与功能说明。

## 不要提交

- `.venv/`、`__pycache__/`、`.pytest_cache/`、日志、测试输出
- 真实 FCS 样本、患者/实验数据、分析结果
- 本机绝对路径、账号、token
- 大型临时文件（>100 MB 应放仓库外）

这些已由 `.gitignore` 覆盖大部分；`git status` 里出现意料之外的文件时先确认再提交。

## 版本号

- 版本号写在 `README.md` 标题和 `SKILL.md` 中，发版时三处（README、SKILL、`scripts/facs_version.py`）保持一致。
- 发版后打 tag 并推送：

  ```bash
  git tag v1.33.0
  git push origin v1.33.0
  ```

## 目录约定

| 路径 | 用途 |
| --- | --- |
| `SKILL.md` | skill 主文档，ZCode 加载入口 |
| `README.md` | 面向使用者的说明与版本记录 |
| `scripts/` | Python 实现与 CLI |
| `assets/` | 浏览器工作台、报告模板、内嵌前端资源 |
| `references/` | 方法说明与逐版本验证记录 |
| `tests/` | pytest + Node CJS 回归套件 |
