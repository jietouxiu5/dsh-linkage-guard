# 变更记录 / Changelog

## 0.11.0（2026-12-14）

- 新增通用 `scanRoots`：关键词扫描可覆盖工作区外的目录和文件；显式传入的外部文件也会自动纳入。
- 新增通用 `consistencyRules`：按 roots、extensions、forbid、require 做一致性检查，`run` 输出独立结果；插件不内置任何项目或阶段词汇。
- `knowledgeRoot`、`archiveIndex`、`archiveRoot` 默认关闭，发布包不再假设 `NeuralNetwork`；本机覆盖写到 `DSH_HOME/storages/linkage-guard/local.json`。
- Add generic `scanRoots` for cross-root keyword scans, and `consistencyRules` for configurable forbidden/required token checks.
- `knowledgeRoot`, `archiveIndex`, and `archiveRoot` are disabled by default; local overrides live in `DSH_HOME/storages/linkage-guard/local.json`, outside the published package.
- Add unit coverage for consistency scanning and opt-in knowledge-store detection.

## 0.9.5（2026-12-09）

- 新增第七项检查「归档」：读 `NeuralNetwork/sessions/index.jsonl`，核对最新条目的副本文件、大小、哈希与 meta；面板同步显示归档卡片，可被 `items` 裁剪。
- Add the seventh check `archive`: it reads `NeuralNetwork/sessions/index.jsonl` and verifies the latest copy's file, size, hash and meta, with a matching panel card.
- 索引检查只读新神经网络库，旧 `Knowledge` 库不再回退（它已归档只读）。
- The index check now reads only the new NeuralNetwork store; the legacy Knowledge store is no longer consulted as a fallback.

## 0.9.0（2026-12-09）

- 适配新神经网络知识库：索引检查优先看 `NeuralNetwork/data/vault` 与 `data/index/brain.db`，旧 `Knowledge` 库作为回退（2026-12-08 起归档只读）。
- 索引段落结论改为「正文」，落后时按库类型提示重建命令（新库 `nn reindex --rebuild`）。
- 新增配置 `knowledgeRoot`（默认自动检测），迁移到其他目录名时用于覆盖。
- 新增 `test/knowledge.test.mjs` 两个测试：新库优先、两套库都不存在时回退构建产物。
- Adapt to the new NeuralNetwork knowledge store: the index check reads `NeuralNetwork/data/vault` and `data/index/brain.db` first, with the legacy `Knowledge` store as a fallback.
- The index verdict now speaks about content, and a stale index names the right rebuild command.
- New `knowledgeRoot` config key for overriding the store directory name.

## 0.8.0（2026-12-08）

- 新增修复闭环：结算发现失败项时进入「待修复」状态，回合收尾用 steer 把模型拉回来修复，修完必须重新 run → record → finish 并通过才算结束，不再「报完问题就不管」。
- 修复轮次上限 `maxRepairRounds`（默认 3）与每轮提醒上限 `maxRepairNudges`（默认 2）；超过轮次上限自动放行，并在报告里标记失败项未修复。
- 修复成功后自动清空待修复状态；`waive` 会放弃待修复状态，并在返回文本与历史里记下被放弃的失败项。
- `status` 与面板新增「待修复」状态，显示失败项与修复轮次。
- 新增 `test/repair.test.mjs` 三个测试：轮次累计、上限标记、通过清空。
- Add a repair loop: a failed settlement enters a repairing state, turn-stopping steers the model back to fix it, and the model must re-run run → record → finish until it passes.
- New `maxRepairRounds` (3) and `maxRepairNudges` (2); exceeding the round limit releases the turn and marks the failure as unrepaired.
- Passing clears the repairing state; `waive` abandons it and records which failed items were abandoned.

## 0.7.0（2026-12-08）

- 新增适配器框架：`run` 在影响面候选之后按项目条件自动运行四个本地适配器，统一输出「文件、行号、类型、证据」。
- 依赖图适配器（零外部依赖）：解析源码里的 import / export from / require 相对路径，构建反向依赖，回答「改这个文件会牵动谁」。
- TypeScript 适配器：有 tsconfig 时跑 `tsc --noEmit`，解析带文件行号与全局两类错误，并标注错误是否落在本轮改动文件里。
- 测试选择适配器：本地装了 vitest 或 jest 时按改动文件找受影响测试；没有测试框架时明确跳过。
- OpenAPI 适配器：找到 openapi / swagger spec 时，提取 paths 并列出代码里的调用点；spec 本轮被改动时提示逐个确认。
- 新增配置 `adapters`（四个开关）、`tscTimeoutMs`、`testsTimeoutMs`；缺工具的适配器跳过并写明原因，不影响整次检查。
- 新增 `test/adapters.test.mjs` 三个测试：依赖图命中、无测试框架与 OpenAPI 时跳过、无 tsconfig 时跳过。
- Add an adapter framework: after impact candidates, `run` executes four local adapters when the project allows, all emitting the same file, line, kind and evidence shape.
- Dependency graph adapter (no external dependency): parses relative imports, builds the reverse graph, and answers which files a change touches.
- TypeScript adapter: runs `tsc --noEmit` when a tsconfig exists, parses both located and global errors, and marks whether an error hits a changed file.
- Test selection adapter: finds related tests through a locally installed vitest or jest, skips explicitly when neither exists.
- OpenAPI adapter: extracts spec paths and lists call sites, warning to recheck when the spec itself changed.
- New config keys `adapters`, `tscTimeoutMs`, `testsTimeoutMs`; missing tools skip with a reason instead of failing the check.

## 0.6.0（2026-12-08）

- 新增影响面分析：`run` 从改动文件的 diff（没有 git 时从文件声明）自动提取变更符号，再在整个工作目录找引用，按代码、配置、样式、文档分类列出候选，不再需要模型先想关键词。
- 候选清单只负责把「改 A 可能牵动 B」摆到桌面上；`record` 登记 `same-spots` 时如果证据没有提到任何候选符号或文件，会给出提示（不拒绝）。
- 扫描范围跳过 `.backup`、`backup`、`backups`，避免备份目录淹没结果。
- 新增配置 `impact`（默认开）、`impactSymbolLimit`（默认 12）、`impactCandidateLimit`（默认 40）。
- 新增 `lib/impact.js` 与 `test/impact.test.mjs`；`npm test` 跑影响面分析的两个冒烟测试。
- Add impact analysis: `run` now extracts changed symbols from the diff (or declarations when git is unavailable), finds references across the workspace, and lists candidates grouped by code, config, style and docs. The model no longer has to supply keywords first.
- The candidate list only surfaces "changing A may affect B"; when `same-spots` evidence mentions none of the candidates, `record` prints a hint instead of rejecting.
- Backup directories are skipped, and three new config keys control the feature.
- Added `lib/impact.js` and `test/impact.test.mjs`; `npm test` runs two smoke tests for impact analysis.

## 0.5.2（2026-12-05）

- 面板按钮重排：语言切换收进右上角小胶囊，扫描与刷新横排并改成胶囊按钮，不再三个竖着堆。
- The hero buttons are reworked: the language switch moved into a small pill at the top-right, and scan plus refresh sit in one row as pill buttons.

## 0.5.1（2026-12-05）

- 语言切换补全：检查项名称（同类展示点、反向逻辑等）也跟随面板语言切换；证据文字是模型写的原文，不做翻译。
- The language switch now covers the check names too; evidence text stays as the model wrote it.

## 0.5.0（2026-12-05）

- 面板新增语言切换按钮（EN / 中文）：只切换面板内文案，不影响 DSH 全局语言。
- Add a language switch button (EN / 中文) in the panel: it only switches the panel's own copy, not the global DSH locale.

## 0.4.3（2026-12-05）

- 补过的未结算记录，历史里直接把结论文字显示为「已补」（绿色），不再保留「未结算」加徽章。
- A rechecked missed entry now shows「已补」as its verdict text (green) instead of keeping「未结算」plus a badge.

## 0.4.2（2026-12-05）

- 面板的「未结算」改为「还没补的未结算记录数」：补一条减一条；补过的历史记录显示「已补」标记，不再混在待处理里。
- The panel's "unsettled" count now means un-rechecked missed entries: rechecking one decrements it, and rechecked entries carry a badge instead of staying in the to-do count.

## 0.4.1（2026-12-05）

- 修复补检查被吞掉：补检查生成的待检查列表在 `turn/start` 时被记成新的未结算并清空，模型还没看到就没了。现在打上标记，把它归到即将开始的回合，不再误记。
- Fix recheck being swallowed: the pending list created by recheck was recorded as a new missed entry by `turn/start` and cleared before the agent could see it. The pending list is now flagged as belonging to the next turn.

## 0.4.0（2026-12-05）

- 新增「全部补检查」按钮与 `/linkage recheck-all`：一次把所有还没补过的未结算记录放回待检查列表，并唤醒模型处理，不用逐条点。
- Add a "Recheck all" button and `/linkage recheck-all`: it puts every un-rechecked missed entry back into the pending list at once and wakes the agent to settle them.

## 0.3.2（2026-12-05）

- 修复补检查提醒没有反应：`inject` 只把消息放进队列、不唤醒模型，改用 `followup`，它会开启新的回合。
- Fix the recheck reminder not waking the agent: `inject` only queues a message without waking the model, so switch to `followup`, which opens a new turn.

## 0.3.1（2026-12-05）

- 补检查会主动提醒模型：把历史记录放回待检查列表后，注入一条提醒，让模型接着跑扫描、登记检查项并结算，用户不用再开口。
- Recheck now also notifies the agent: after a history entry is put back into the pending list, an injected reminder tells the model to run the scan, record the items and settle.

## 0.3.0（2026-12-05）

- 新增「补检查」：命令 `/linkage recheck <历史时间>`，面板历史条目展开后也有按钮。它把该条记录的文件清单重新登记回待检查列表，之前漏结算的轮次可以事后补查。
- Add `/linkage recheck <timestamp>` and a "Recheck" button on each history entry: it puts that entry's file list back into the pending checklist, so a missed turn can still be checked afterwards.

## 0.2.1（2026-12-05）

- 把 CHANGELOG 打进 npm 包（`files` 增加 `CHANGELOG.md`），并补英文摘要。
- Ship this changelog inside the npm package (`files` now includes `CHANGELOG.md`) and add English summaries.

## 0.2.0（2026-12-05）

- 面板重新设计：顶部环形进度（已登记项/启用项）加状态与统计；检查项改为纵向列表（图标、名称、结论、单行证据，点击展开全文）；改动文件改为标签；历史改为时间线，点击展开当次证据与文件。
- Redesigned panel: ring progress at the top, vertical checklist rows with expandable evidence, file chips, timeline history.
- 样式改为一次性注入的 CSS（`lg2-` 前缀），保留 hover、展开动画与主题变量，不再使用内联样式对象。
- Styles are injected once as CSS (`lg2-` prefix) instead of inline style objects; hover, expand animation and theme variables are kept.

## 0.1.7（2026-12-05）

- 删除 0.1.5 的临时诊断日志，收尾提醒回到干净实现。
- Removed the temporary diagnostics added in 0.1.5.
- 修复回合号读取：登记改动时优先用 `turn/start` 记下的 `state.turn`，不再依赖在当前版本上返回 0 的 `turnOf`。收尾提醒恢复正常触发，已在真实回合验证。
- Fixed turn resolution: changes now record `state.turn` from `turn/start` instead of the `turnOf` helper that returns 0 on DSH 0.2.2, so the end-of-turn reminder fires again (verified in a real turn).

## 0.1.6（2026-12-05）

- 修复收尾提醒不触发的根因：登记改动时用 `turnOf(agent)` 读当前回合号，在 0.2.2 上返回 0，导致 `turn-stopping` 因回合号不匹配而跳过。改为优先用 `turn/start` 事件记下的 `state.turn`。
- Root cause fix: the recorded turn was 0 while `turn-stopping` carried the real turn number, so the reminder was skipped.
- 保留 0.1.5 的诊断日志，确认修复后删除。
- Kept the 0.1.5 diagnostics until the fix was verified, then removed them.

## 0.1.5（2026-12-05）

- 临时诊断版：在 `tools/result`、`markPending`、`turn/start`、`turn-stopping` 各分支写入 `$DSH_HOME/storages/linkage-guard/debug.log`，用于定位收尾提醒不触发的原因。定位完成后删除。
- Temporary diagnostics build writing each branch to `storages/linkage-guard/debug.log`, used to locate why the end-of-turn reminder did not fire.

## 0.1.4（2026-12-05）

- 面板证据可展开：检查项卡片点一下展开完整证据；历史记录点一下展开当次的文件清单与六项证据。
- Checklist evidence and history entries are expandable.
- 历史记录开始保存每项的 status 与 evidence（旧记录只有文件清单）。
- History now stores per-item status and evidence.

## 0.1.3（2026-12-05）

- `record` 一次登记齐全时自动结算：写历史、清 pending、直接返回检查报告，不再要求再调一次 `finish`。`finish` 仍保留给分步登记的场景。
- `record` settles automatically once every enabled item is recorded; `finish` remains for step-by-step recording.
- 消除「模型刚把六项 record 完、准备 finish 的瞬间被收尾提醒催一次」的时机问题。
- Remove the timing issue where the agent got nudged right after recording all six items.

## 0.1.2（2026-12-05）

- 收尾提醒文案改成条件式：明确「如果还有没做完的工作，先继续做完，不要现在结算；任务全部完成后，再走最后一步」。避免模型收到提醒后打断任务先结算。
- End-of-turn reminder wording now tells the agent to continue unfinished work before settling.

## 0.1.1（2026-12-05）

- 修复：任务没做完就收到「立刻结算」提醒，打断正在做的工作。去掉写文件后的提前 `agent.inject`，改为只在回合收尾（`agent/turn-stopping`）时提醒；提醒文案改成「任务已经完成的话，现在做最后一步」。
- Removed the mid-task inject; reminders fire only at turn end.
- README 与 DETAIL 同步说明：提醒只在收尾触发，任务中途不打扰。
- README and DETAIL updated to match.

## 0.1.0（2026-12-04）

首个公开发布版，在本地 1.2.0 的基础上做了三处改动。

- 检查项可裁剪：新增 `items` 配置，默认仍为六项；留空或写错 id 时回退到全部默认项。
- Configurable checklist via the `items` config key; empty or unknown ids fall back to all six.
- 「索引与缓存」通用化：有知识库时对比 vault 与索引时间，没有时改为扫构建产物目录与锁文件，不再输出「跳过」。
- The index/cache check is generalized: compare vault and index timestamps when a knowledge base exists, otherwise scan build artifacts and lockfiles.
- 发布准备：包名改为 `dsh-linkage-guard`，去掉 `private`，补 `LICENSE`、英文 README、`.gitignore`，`engines` 标明 DSH 版本范围。
- Publishing prep: renamed the package to `dsh-linkage-guard`, removed `private`, added `LICENSE`, an English README, `.gitignore`, and an `engines` range.

## 1.2.0（2026-12-04，本地开发版 / local dev）

- 视图 UI 重做：去掉重复的大标题，顶部改成状态工具条（状态胶囊、上次检查、checks / waived / missed 计数、刷新与扫描按钮）。
- Reworked the view UI: dropped the duplicate title and added a status toolbar.
- 六项检查改成两列自适应网格卡片，左侧色条表示结论，证据最多三行，超出省略。
- The six checks became responsive cards with a status color bar and clipped evidence.
- 待检查改动与历史改成紧凑列表，空状态用虚线框提示。
- Pending changes and history became compact lists with dashed empty states.
- 内容宽度从 800 放宽到 980，内边距收紧，一屏能看到更多内容。
- Widened the content column to 980 and tightened padding.
- 顶部统计标签跟随界面语言（中文显示「通过 / 豁免 / 未结算」）。
- Top stats follow the UI language.

## 1.1.1（2026-12-04，本地开发版 / local dev）

- 修语义：`na` 只表示本轮没有这类改动，不是「不适用」。面板文案从「不适用」改成「无此类改动」，finish 报告与 status 文本同步。
- Semantics fix: `na` means "no such changes this turn", not "not applicable"; panel, report and status text were updated to match.
- 工具参数与 SKILL 写清 pass / fail / na 的边界：查不了但写明依据的用 `pass`，不要用 `na` 逃过去。
- Tool parameters and the skill now spell out the pass / fail / na boundaries.

## 1.1.0（2026-12-04，本地开发版 / local dev）

- 入口从左侧栏改为会话视图：注册 `conversation.view`，id 为 `linkage`，在会话头部的 View 标签里与「对话」「轨迹」并列。理由是联动检查按会话隔离，左侧栏入口不随会话切换。
- Moved the entry point from the sidebar to a session view (`conversation.view`, id `linkage`), because the guard is scoped per session.
- 视图直接使用 owner 注入的 `sessionId`，不再自己从会话列表里挑当前会话。
- The view uses the owner-injected `sessionId` instead of picking a session itself.
- 面板布局适配会话内容区，收紧内边距与标题字号。
- Panel layout adapted to the session content area.
- 删除 `sidebar.panellist` 与 `main` 两个左侧栏注册。
- Removed both sidebar registrations.

## 1.0.0（2026-12-04，本地开发版 / local dev）

首个版本。

- Host 半：`linkage_check` 工具（status、run、record、finish、waive、history、panel-url）、`/linkage` 命令、写操作登记、`agent.inject` 提前提醒、`agent/turn-stopping` 兜底强制。
- Host half: the `linkage_check` tool, the `/linkage` command, write registration, early inject and the turn-stopping fallback.
- 机械扫描：文件证据（大小、mtime、sha256）、关键词同类命中、Markdown 双链与相对链接、知识库索引新鲜度、git 改动面、可用校验脚本。
- Mechanical scan: file stats and hashes, keyword hits, Markdown links, index freshness, git status and available test scripts.
- Client 半：左侧栏「联动检查」入口与面板（状态、待检查文件、六项结论、扫描结果、历史）。
- Client half: sidebar entry and panel.
- 全局技能 `home\skills\linkage-check`：六项定义、证据写法、豁免条件与硬边界。
- Global skill `home\skills\linkage-check`.
- `home\AGENTS.md` 第 14 条补 `linkage_check` 工具引用。
- Added the `linkage_check` reference to `home\AGENTS.md`.
- 修复：`run` 的 `files` 参数与已登记文件按绝对路径去重，不再重复列同一文件。
- Fix: dedupe the `run` files argument against registered files by absolute path.
- 降低噪音：`.tmp`、`node_modules` 等 `ignorePaths` 目录下的写入不登记。
- Reduced noise: writes under `ignorePaths` are not registered.
