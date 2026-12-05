# dsh-linkage-guard

> Turn "check what else your change touched" from a prompt convention into a runtime mechanism.

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin. After any file change, the agent must walk a configurable checklist and settle it with written evidence before the turn can close quietly. It is not a code reviewer: it does not look for bugs. It makes the agent answer "what else did this change touch?" and prove it.

[中文说明](#中文说明) · [English quick start](#english-quick-start)

## 为什么需要它

LLM 编码代理有个老问题：你在 AGENTS.md 里写「每次改动都要检查影响面」，模型答应得好好的，赶工时照样跳过。文档约定靠自觉，自觉不可靠。

dsh-linkage-guard 把这条约定下沉到宿主层：

1. **登记**：工具结果里出现写文件（`write`、`edit`、`apply_patch`）或命令里出现写痕迹（重定向、`Set-Content`、`git commit`、安装依赖等）时登记本会话的待检查项；同时读取内核 `workspace/changes` 事件里的真实改动文件清单。
2. **收尾提醒**：本轮即将结束时若仍未结算，`agent/turn-stopping` 用 `agent.steer` 把提醒塞回同一轮，模型必须再做一步。任务中途不提醒，不打断正在做的工作。
3. **限次**：每轮最多提醒 `maxNudges` 次，避免死循环。
4. **结算**：`record` 一次登记齐全时自动结算并出报告；`finish` 保留给分步登记的场景。`waive` 要求写明为什么本轮没有持久化改动。
5. **留痕**：每次通过、豁免、未结算都写进面板历史与 `$DSH_HOME/storages/linkage-guard/history.json`。

## 三个入口

| 入口 | 位置 | 用途 |
|---|---|---|
| 会话视图 | 会话头部 View 标签「联动检查」 | 看状态、待检查文件、各检查项证据、历史；手动触发机械扫描 |
| 工具 `linkage_check` | 模型调用 | status / run / record / finish / waive / history |
| 命令 `/linkage` | 输入框 | status / panel / check / waive / recheck / recheck-all / history |

## 默认检查项

六项默认全开，可以用 `items` 裁剪。

| id | 项 | 说明 |
|---|---|---|
| `same-spots` | 同类展示点与同源问题 | 关键词在工作目录内的命中，查旧字段名、旧路径、旧文案是否还有残留 |
| `reverse` | 反向逻辑 | `git status` 与 `git diff --stat`；非 git 目录明确说明无法机械验证 |
| `persistence` | 持久化 | 改动文件的存在性、大小、mtime、sha256 |
| `index` | 索引与缓存 | 有知识库时对比 vault 与索引时间；没有时退回扫构建产物目录与锁文件 |
| `docs` | 文档与配置 | 改动 Markdown 的双链与相对链接完整性 |
| `regression` | 回归 | `package.json` 里可用的测试或校验脚本 |

`index` 项两条路：先看 `$DSH_HOME/../Knowledge/vault` 与 `.index/memory.db`（知识库工作流）；没有就扫工作目录里的 `dist`、`build`、`.cache`、`coverage` 等构建产物与 `package-lock.json`、`pnpm-lock.yaml` 等锁文件。两条路都给可用结果，不会出现「跳过」。

## 机械扫描能给出什么证据

`linkage_check { action: "run" }` 会做这些事，结果可直接粘进回复：

- 改动文件的存在性、大小、mtime、sha256 前 16 位；
- 关键词在工作目录内的命中文件数与样例（查同类残留）；
- 改动 Markdown 的双链与相对链接完整性；
- 知识库索引时间，或构建产物与锁文件时间；
- `git status --porcelain` 与 `git diff --stat`（非 git 目录会明确说明无法机械验证）；
- `package.json` 里可用的测试或校验脚本。

机械扫描只覆盖可机械化的部分。反向逻辑、语义层面的同类问题仍要模型自己判断并写进证据。

## 配置

在 profile 的 `cordis.patch.yml` 里改 `linkage-guard` 行的 `config`：

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 关掉后整个守卫不激活 |
| `items` | 全部六项 | 启用的检查项 id 数组，例如 `[same-spots, reverse, persistence, regression]`；留空或写错时回退到全部 |
| `maxNudges` | `2` | 每轮最多提醒几次，0 表示只登记不提醒 |
| `writeTools` | `write`、`edit`、`apply_patch`、`notebook_edit` | 视为写操作的工具有哪些 |
| `commandTools` | `pwsh`、`bash`、`shell`、`terminal` | 用命令文本判断是否可能落盘 |
| `ignorePaths` | `.tmp`、`tmp`、`node_modules`、`.git`、`dist`、`build`、`out`、`.cache` | 这些相对路径下的写入不登记，避免把临时脚本算成交付改动 |
| `scanLimit` | `4000` | 关键词扫描最多看多少个文件 |
| `scanMaxBytes` | `524288` | 单个文件超过这个大小不扫 |
| `keywordLimit` | `16` | 一次最多扫多少个关键词 |
| `historyLimit` | `20` | 每个会话保留多少条历史 |

## 安装

npm（发布后）：

```sh
dsh plugin --profile <profile> add dsh-linkage-guard
```

从 GitHub 源码：

```sh
dsh plugin --profile <profile> add github:jietouxiu5/dsh-linkage-guard
```

装完按 DSH 的提示重启或刷新页面。

## 限制

- 命令工具靠文本启发式判断，`python script.py` 这类间接写文件无法识别；有 git 仓库时内核的改动快照会补齐，没有 git 时需要模型显式传 `files`。
- `.tmp`、`node_modules` 等 `ignorePaths` 目录下的写入不登记，这是为了不让临时脚本和依赖文件淹没有效改动；要检查这些目录，临时把 `ignorePaths` 设为空数组。
- 状态只存在 Host 内存，应用重启后待检查项清空；历史会持久化，但只用于展示。
- 本插件不改变工具结果，也不改写其它插件的输出。
- 只管「有没有检查、有没有证据」，不判断代码对错。代码正确性审查请用专门的 review 插件。

## 与提示词的关系

提示词里可以继续保留规则原文，但不再依赖它执行。即使模型完全忽略提示词，运行时也会在写操作之后提醒，并在本轮结束前把它拉回来。

## English quick start

`dsh-linkage-guard` makes the agent settle a change-impact checklist after it writes files. It does not review code quality; it forces the agent to answer "what else did this change touch?" with evidence.

- Registers every file write (tool results plus the host `workspace/changes` event).
- Injects a reminder on the next step, then steers the agent back before the turn closes if the checklist is still unsettled.
- `finish` requires every enabled item to carry a conclusion and evidence; `waive` requires a written reason.
- Six default items: same spots, reverse logic, persistence, index/cache, docs/config, regression. Trim them with the `items` config key.
- Mechanical scan covers file stats and hashes, keyword hits, Markdown link integrity, index or build-artifact timestamps, git status, and available test scripts.

## License

MIT
