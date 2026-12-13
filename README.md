# dsh-linkage-guard

<img src="icon.svg" width="72" align="right" alt="dsh-linkage-guard icon" />

[![npm version](https://img.shields.io/npm/v/dsh-linkage-guard)](https://www.npmjs.com/package/dsh-linkage-guard)
[![npm downloads](https://img.shields.io/npm/dm/dsh-linkage-guard)](https://www.npmjs.com/package/dsh-linkage-guard)
[![license](https://img.shields.io/npm/l/dsh-linkage-guard)](https://github.com/jietouxiu5/dsh-linkage-guard/blob/main/LICENSE)
[![DSH](https://img.shields.io/badge/DeepSeek%20Harness-plugin-4f6ef7)](https://github.com/deepseek-ai/deepseek-harness)

> 把「改完记得查影响面」从提示词约定，变成运行时机制。

联动检查守卫，一个 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 插件。改完任何文件，模型必须走完一份可配置的检查清单、写下证据、完成结算，本轮才算结束。它不审查代码质量，只逼模型回答一个问题：**这次改动还牵动了哪里，证据在哪。**

**语言**：[中文](README.md) · [English](README.en.md)

## 0.11.0 亮点

- **发布版不再假设项目**：`knowledgeRoot`、`archiveIndex`、`archiveRoot` 默认关闭，不会把作者本机的 `NeuralNetwork` 带出去。
- **自用配置独立**：个人集成写到 `DSH_HOME/storages/linkage-guard/local.json`，加载时合并，本地优先。
- **跨根检查**：`scanRoots` 把工作区外的目录或文件纳入关键词扫描，改动文件在外部时也会自动加入。
- **可配置一致性规则**：`consistencyRules` 支持 `roots`、`extensions`、`forbid`、`require`，规则命中直接出现在 `run` 的输出里。
- **索引与归档可选**：只有配置了知识库或归档索引才启用，未配置时明确显示未配置或走通用回退。

| 模式 | 包内配置 | 个人集成 |
|---|---|---|
| 发布版 | 全部为空，不假设项目 | 不包含 |
| 自用版 | 仍为空 | `local.json` 指向自己的知识库、归档和规则 |

## 为什么需要它

在 `AGENTS.md` 里写「每次改动都要检查影响面」，模型答应得很好，赶工时照样跳过。文档约定靠自觉，自觉不可靠。

这个插件把约定下沉到宿主层：写文件就登记，回合收尾还挂着未结算就拦一次，结算要有证据，历史留痕。

## 它怎么工作

1. **登记**：工具结果里出现写文件（`write`、`edit`、`apply_patch`）或命令里出现写痕迹（重定向、`Set-Content`、`git commit`、安装依赖等）时，登记本会话的待检查项；同时读取内核 `workspace/changes` 事件里的真实改动清单。
2. **收尾提醒**：本轮即将结束仍未结算时，`agent/turn-stopping` 用 `agent.steer` 把提醒塞回同一轮。任务中途不提醒，不打断正在做的工作。
3. **限次**：每轮最多提醒 `maxNudges` 次，避免死循环。
4. **结算**：`record` 一次登记齐全时自动结算并出报告；`finish` 留给分步登记。出现失败项时进入「待修复」状态，回合收尾会把模型拉回来修，修完必须重新 run、record、finish 并通过；超过修复轮次上限才放行。
5. **留痕**：通过、豁免、未结算都写进面板历史与 `$DSH_HOME/storages/linkage-guard/history.json`。

## 检查项

通用六项默认启用，`archive` 在配置 `archiveIndex` 后启用；可以用 `items` 裁剪。

| id | 检查项 | 查什么 |
|---|---|---|
| `same-spots` | 同类展示点与同源问题 | 关键词在工作目录内的命中，查旧字段名、旧路径、旧文案有没有残留 |
| `reverse` | 反向逻辑 | `git status` 与 `git diff --stat`；非 git 目录明确写「无法机械验证」 |
| `persistence` | 持久化 | 改动文件的存在性、大小、mtime、sha256 |
| `index` | 索引与缓存 | 配置 `knowledgeRoot` 时对比知识库正文与索引时间；未配置或找不到就扫构建产物与锁文件 |
| `archive` | 归档 | 配置 `archiveIndex` 后读取归档索引，显示最新会话 id、标题、归档时间、副本大小、sha256 与 meta 是否完整 |
| `docs` | 文档与配置 | 改动 Markdown 的双链与相对链接完整性 |
| `regression` | 回归 | `package.json` 里可用的测试或校验脚本 |

## 安装

```sh
dsh plugin --profile <profile> add dsh-linkage-guard
```

从源码安装：

```sh
dsh plugin --profile <profile> add github:jietouxiu5/dsh-linkage-guard
```

装完按 DSH 的提示重启或刷新页面。

## 三个入口

| 入口 | 位置 | 用途 |
|---|---|---|
| 会话视图 | 会话头部 View 标签「联动检查」 | 看状态、待检查文件、各检查项证据、历史；归档卡片随打开或刷新只读更新；手动扫描；补检查 |
| 工具 `linkage_check` | 模型调用 | status、run、record、finish、waive、history |
| 命令 `/linkage` | 输入框 | status、panel、check、waive、recheck、recheck-all、history |

## 机械扫描

`linkage_check { action: "run" }` 给出的证据可以直接粘进回复：

- 影响面候选：从改动文件自动提取变更符号（导出名、声明名、配置键），在整个工作目录里找引用，按代码、配置、样式、文档分类列出
- 适配器结果：依赖图（内置 import 解析，找直接引用改动文件的文件）、TypeScript 类型检查（有 tsconfig 时跑 tsc --noEmit）、受影响测试（有 vitest / jest 时按改动找测试）、OpenAPI 契约（有 spec 时列出路径的调用点）；缺工具的适配器明确跳过并说明原因
- 改动文件的存在性、大小、mtime、sha256 前 16 位
- 关键词在工作目录内的命中文件数与样例
- 改动 Markdown 的双链与相对链接完整性
- 知识库正文与索引时间（配置 `knowledgeRoot` 时），或构建产物与锁文件时间
- `git status --porcelain` 与 `git diff --stat`（非 git 目录会明确说明无法机械验证）
- `package.json` 里可用的测试或校验脚本

机械扫描只覆盖可机械化的部分。反向逻辑、语义层面的同类问题仍要模型自己判断并写进证据。

影响面分析是文本与正则级检索，不是语言服务器：会漏报（例如运行时拼接的字符串引用、动态 import），也会有噪声（同名但无关的符号）。候选清单只负责把可疑点摆到桌面上，不能替代逐条判断。

适配器也各有边界：依赖图只解析相对路径，tsconfig 的路径别名与包名引用不展开；tsc 只跑项目根的 tsconfig；测试选择只认本地安装的 vitest / jest；OpenAPI 只读 spec 的 paths 做字符串匹配，不做两版 spec 的破坏性变更分类。缺工具时适配器跳过并在结果里写明原因，不会让整次检查失败。

修复闭环管的是「失败项必须重新结算通过」，不保证模型真的改对了：它只能看到模型再次登记的改动与再次提交的证据，无法判断代码语义。修复轮次达到上限后会放行，并在报告与历史里标记未修复，避免把会话卡死。

## 配置

在 profile 的 `cordis.patch.yml` 里改 `linkage-guard` 行的 `config`：

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 关掉后整个守卫不激活 |
| `items` | 全部七项 | 启用的检查项 id 数组；`archive` 未配置时自动隐藏；留空或写错时回退到可用项 |
| `maxNudges` | `2` | 每轮最多提醒几次，0 表示只登记不提醒 |
| `writeTools` | `write`、`edit`、`apply_patch`、`notebook_edit` | 视为写操作的工具有哪些 |
| `commandTools` | `pwsh`、`bash`、`shell`、`terminal` | 用命令文本判断是否可能落盘 |
| `ignorePaths` | `.tmp`、`tmp`、`node_modules`、`.git`、`dist`、`build`、`out`、`.cache` | 这些相对路径下的写入不登记 |
| `scanLimit` | `4000` | 关键词扫描最多看多少个文件 |
| `scanMaxBytes` | `524288` | 单个文件超过这个大小不扫 |
| `scanRoots` | `[]` | 额外参与关键词扫描的根目录或文件；跨工作区/跨项目检查时配置，相对路径按 cwd 解析 |
| `consistencyRules` | `[]` | 通用一致性规则：指定根、扩展名、禁止词与必需词；`run` 会输出结果，不新增检查项 |
| `keywordLimit` | `16` | 一次最多扫多少个关键词 |
| `impact` | `true` | 是否在 `run` 里自动做影响面分析 |
| `impactSymbolLimit` | `12` | 一次最多从改动文件提取多少个变更符号 |
| `impactCandidateLimit` | `40` | 一次最多列多少条引用候选 |
| `adapters` | 全部开启 | 适配器开关：`deps`、`tsc`、`tests`、`openapi`，写 `false` 关闭 |
| `tscTimeoutMs` | `180000` | tsc --noEmit 的超时 |
| `testsTimeoutMs` | `180000` | 测试选择命令的超时 |
| `maxRepairRounds` | `3` | 检查失败后最多自动拉回修复几轮，超过后放行并标记未修复 |
| `maxRepairNudges` | `2` | 每一轮修复最多提醒几次 |
| `knowledgeRoot` | 空（禁用） | 知识库目录名；配置后才检查它的 `data/vault` 与 `data/index/brain.db` |
| `archiveIndex` | 空（禁用） | 归档索引文件；相对路径按 `DSH_HOME` 的父目录解析，也可写绝对路径 |
| `archiveRoot` | 空（自动） | 归档副本根目录；不填时取索引文件上两级 |
| `localConfigFile` | 空（默认位置） | 本地覆盖配置；默认 `DSH_HOME/storages/linkage-guard/local.json` |
| `historyLimit` | `20` | 每个会话保留多少条历史 |

`scanRoots` 和 `consistencyRules` 是通用能力，插件不认识任何业务词。示例：

```yaml
scanRoots:
  - ../shared
  - ../docs
consistencyRules:
  - id: contract
    label: 接口契约
    roots:
      - ../shared
      - docs
    extensions: [.md, .ts]
    forbid: [旧接口名]
    require: [新接口名]
```

`run` 会多出一节「一致性规则（自定义）」；违反禁止词或缺少必需词时列出文件和词。规则命中要写进 `same-spots` 或 `docs` 的证据里，不会自动替你登记检查项。

### 发布版与本地配置

包里的 `cordis.patch.yml` 保持通用：`knowledgeRoot`、`archiveIndex`、`archiveRoot` 默认都为空，不会假设任何项目。安装后可以在 `DSH_HOME/storages/linkage-guard/local.json` 写本地覆盖，这个文件不属于发布包：

```json
{
  "knowledgeRoot": "MyStore",
  "archiveRoot": "MyStore",
  "archiveIndex": "MyStore/sessions/index.jsonl",
  "scanRoots": ["../shared"],
  "consistencyRules": [
    {
      "id": "contract",
      "roots": ["../shared"],
      "extensions": [".md"],
      "forbid": ["旧接口名"],
      "require": ["新接口名"]
    }
  ]
}
```

本地配置在插件加载时合并，优先级高于包内配置；改完需要重载插件。`knowledgeRoot` 和 `archiveRoot` 的相对路径按 `DSH_HOME` 的父目录解析，`scanRoots` 与一致性规则的 `roots` 按当前 cwd 解析。

## 限制

- 命令工具靠文本启发式判断，`python script.py` 这类间接写文件无法识别；有 git 仓库时内核的改动快照会补齐，没有 git 时需要模型显式传 `files`。
- `ignorePaths` 目录下的写入不登记，避免临时脚本和依赖文件淹没有效改动；要检查这些目录，临时把 `ignorePaths` 设为空数组。
- 待检查状态只存在 Host 内存，应用重启后清空；历史会持久化，但只用于展示。
- 不改变工具结果，也不改写其它插件的输出。
- 只管「有没有检查、有没有证据」，不判断代码对错。

## 开发

```sh
node --check index.js
node --check client.js
npm test
```

插件由 Host 半（`index.js`）与 Client 半（`client.js`）组成，样式以 `lg2-` 前缀注入一次，跟随 DSH 主题变量。影响面分析在 `lib/impact.js`，一致性扫描在 `lib/consistency.js`，测试在 `test/` 目录。

## License

MIT
