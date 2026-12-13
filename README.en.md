# dsh-linkage-guard

<img src="icon.svg" width="72" align="right" alt="dsh-linkage-guard icon" />

[![npm version](https://img.shields.io/npm/v/dsh-linkage-guard)](https://www.npmjs.com/package/dsh-linkage-guard)
[![npm downloads](https://img.shields.io/npm/dm/dsh-linkage-guard)](https://www.npmjs.com/package/dsh-linkage-guard)
[![license](https://img.shields.io/npm/l/dsh-linkage-guard)](https://github.com/jietouxiu5/dsh-linkage-guard/blob/main/LICENSE)
[![DSH](https://img.shields.io/badge/DeepSeek%20Harness-plugin-4f6ef7)](https://github.com/deepseek-ai/deepseek-harness)

> Turn "check what else your change touched" from a prompt convention into a runtime mechanism.

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin. After any file change, the agent must walk a configurable checklist, write down its evidence, and settle it before the turn can close. It is not a code reviewer: it makes the agent answer one question, **what else did this change touch, and where is the evidence.**

**Language**: [English](README.en.md) · [中文](README.md)

## What's new in 0.11.0

- **No project assumptions in the published package**: `knowledgeRoot`, `archiveIndex`, and `archiveRoot` are off by default, so the author's `NeuralNetwork` paths are not shipped to anyone else.
- **Personal config stays local**: put integrations in `DSH_HOME/storages/linkage-guard/local.json`; it is merged at load time and wins over the package config.
- **Cross-root scans**: `scanRoots` brings directories or files outside the workspace into keyword scans; explicitly passed external files are included automatically.
- **Configurable consistency rules**: `consistencyRules` supports `roots`, `extensions`, `forbid`, and `require`; results appear in `run`.
- **Optional index and archive checks**: they activate only when a knowledge store or archive index is configured.

| Mode | Package config | Personal integration |
|---|---|---|
| Published | Empty, no project assumptions | Not included |
| Self-hosted | Still empty | `local.json` points at your store, archive, and rules |

## Why it exists

You write "always check the impact surface after a change" in `AGENTS.md`. The model agrees, then skips it when it is in a hurry. Documents rely on discipline, and discipline is unreliable.

This plugin moves the rule into the host layer: a file write registers the change, an unsettled turn gets steered back once, settling requires evidence, and history is kept.

## How it works

1. **Register**: tool results that write files (`write`, `edit`, `apply_patch`) or commands with write traces (redirection, `Set-Content`, `git commit`, package installs) register the session's pending items; the host `workspace/changes` event supplies the real changed-file list.
2. **End-of-turn nudge**: if the checklist is still unsettled when the turn is about to close, `agent/turn-stopping` steers a reminder back into the same turn. No interruption mid-task.
3. **Bounded**: at most `maxNudges` reminders per turn.
4. **Settle**: `record` settles automatically once every enabled item is recorded; `finish` remains for step-by-step recording. A failed item enters a repairing state; turn-stopping steers the model back to fix it, and it must re-run, re-record and pass before the turn can close; the round limit releases it.
5. **Trail**: passes, waivers and missed turns go to the panel history and `$DSH_HOME/storages/linkage-guard/history.json`.

## The checks

The six generic checks are on by default; `archive` activates when `archiveIndex` is configured. Trim them with the `items` config key.

| id | Check | What it looks at |
|---|---|---|
| `same-spots` | Same spots / same source | Keyword hits in the working directory: stale field names, paths, copy |
| `reverse` | Inverse logic | `git status` and `git diff --stat`; non-git dirs state "cannot be verified mechanically" |
| `persistence` | Persistence | Existence, size, mtime, sha256 of changed files |
| `index` | Index and cache | With `knowledgeRoot`, compares vault and index timestamps; without it, scans build artifacts and lockfiles |
| `archive` | Archive | With `archiveIndex`, reads the archive index and shows the latest session id, title, archive time, copy size, sha256, and meta status |
| `docs` | Docs and config | Double links and relative links in changed Markdown |
| `regression` | Regression | Available test or verification scripts in `package.json` |

## Install

```sh
dsh plugin --profile <profile> add dsh-linkage-guard
```

From source:

```sh
dsh plugin --profile <profile> add github:jietouxiu5/dsh-linkage-guard
```

Restart or reload the page when DSH asks.

## Three entry points

| Entry | Where | What it does |
|---|---|---|
| Session view | "Linkage check" view in the session header | Status, pending files, evidence per item, history; manual scan; recheck |
| Tool `linkage_check` | Called by the model | status, run, record, finish, waive, history |
| Command `/linkage` | Input box | status, panel, check, waive, recheck, recheck-all, history |

## Mechanical scan

`linkage_check { action: "run" }` returns evidence you can paste straight into a reply:

- Impact candidates: changed symbols extracted from the files (export names, declarations, config keys), with references found across the workspace grouped as code, config, style and docs
- Adapter results: dependency graph (built-in import parsing, finds files that import a changed file), TypeScript check (tsc --noEmit when a tsconfig exists), affected tests (vitest / jest related tests), OpenAPI contract (call sites of spec paths); adapters without their tool skip with a stated reason
- Existence, size, mtime, first 16 hex chars of sha256 for changed files
- Keyword hit counts and samples in the working directory
- Double-link and relative-link integrity of changed Markdown
- Knowledge-base content and index timestamps when `knowledgeRoot` is configured, or build-artifact and lockfile timestamps
- `git status --porcelain` and `git diff --stat` (non-git dirs state the limitation)
- Available test or verification scripts in `package.json`

The scan covers only what can be mechanized. Inverse logic and semantic same-spot checks still require the model's own judgment and written evidence.

Impact analysis is text and regex based, not a language server: it misses runtime-composed references and dynamic imports, and it produces same-name noise. The candidate list only puts suspicious spots on the table; it cannot replace judgement, and when `same-spots` evidence mentions none of the candidates the tool prints a hint.

Adapters have their own limits: the dependency graph only resolves relative paths, the tsconfig path aliases and package imports are not expanded; tsc only runs the project root tsconfig; test selection only recognizes a locally installed vitest or jest; the OpenAPI adapter reads spec paths and matches strings, it does not classify breaking changes between two spec versions. A missing tool makes the adapter skip with a stated reason instead of failing the whole check.

The repair loop only enforces that failed items are re-settled as passing; it cannot prove the code was fixed. It sees the next registered change and the next evidence, not semantics. When the round limit is reached it releases the turn and marks the failure as unrepaired, so a session never gets stuck.

## Configuration

Edit the `config` of the `linkage-guard` row in the profile's `cordis.patch.yml`:

| Key | Default | Meaning |
|---|---|---|
| `enabled` | `true` | Disable the whole guard |
| `items` | all seven | Enabled check ids; `archive` is hidden until configured; empty or unknown falls back to available items |
| `maxNudges` | `2` | Reminders per turn, 0 registers without nudging |
| `writeTools` | `write`, `edit`, `apply_patch`, `notebook_edit` | Tools treated as writes |
| `commandTools` | `pwsh`, `bash`, `shell`, `terminal` | Command tools inspected for write traces |
| `ignorePaths` | `.tmp`, `tmp`, `node_modules`, `.git`, `dist`, `build`, `out`, `.cache` | Writes under these paths are not registered |
| `scanLimit` | `4000` | Max files scanned for keywords |
| `scanMaxBytes` | `524288` | Skip files larger than this |
| `scanRoots` | `[]` | Extra roots or files for keyword scans, resolved against cwd |
| `consistencyRules` | `[]` | Generic rules: roots, extensions, forbidden and required tokens; `run` prints the result |
| `keywordLimit` | `16` | Max keywords per scan |
| `impact` | `true` | Run impact analysis inside `run` |
| `impactSymbolLimit` | `12` | Max changed symbols extracted per run |
| `impactCandidateLimit` | `40` | Max reference candidates listed per run |
| `adapters` | all on | Adapter switches: `deps`, `tsc`, `tests`, `openapi`; set `false` to disable |
| `tscTimeoutMs` | `180000` | Timeout for tsc --noEmit |
| `testsTimeoutMs` | `180000` | Timeout for the test selection command |
| `maxRepairRounds` | `3` | Repair rounds after a failed check before releasing the turn |
| `maxRepairNudges` | `2` | Repair reminders per round |
| `knowledgeRoot` | empty (disabled) | Knowledge-store directory name; enables checking its `data/vault` and `data/index/brain.db` |
| `archiveIndex` | empty (disabled) | Archive index file; relative paths resolve from the parent of `DSH_HOME`, absolute paths are allowed |
| `archiveRoot` | empty (auto) | Root for archived copies; defaults to two levels above the index |
| `localConfigFile` | empty (default location) | Local override file; defaults to `DSH_HOME/storages/linkage-guard/local.json` |
| `historyLimit` | `20` | History entries kept per session |

`scanRoots` and `consistencyRules` are generic: the plugin does not know any project vocabulary. Example:

```yaml
scanRoots:
  - ../shared
  - ../docs
consistencyRules:
  - id: contract
    label: API contract
    roots:
      - ../shared
      - docs
    extensions: [.md, .ts]
    forbid: [oldApiName]
    require: [newApiName]
```

`run` adds a "Consistency rules" section with file and token hits. Copy the result into `same-spots` or `docs` evidence; it does not create a checklist item automatically.

### Published package and local configuration

The package's `cordis.patch.yml` stays generic: `knowledgeRoot`, `archiveIndex`, and `archiveRoot` are empty and assume no project. After installation, put local overrides in `DSH_HOME/storages/linkage-guard/local.json`; that file is not part of the published package:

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
      "forbid": ["oldApiName"],
      "require": ["newApiName"]
    }
  ]
}
```

Local configuration is merged at load time and wins over the package config. Reload the plugin after editing it. Relative `knowledgeRoot` and `archiveRoot` paths resolve from the parent of `DSH_HOME`; `scanRoots` and consistency-rule `roots` resolve from cwd.

## Limitations

- Command tools are heuristic: `python script.py` that writes files indirectly is not detected. With git the host change snapshot fills the gap; without git the model must pass `files` explicitly.
- Writes under `ignorePaths` are not registered, so temporary scripts and dependencies do not drown real changes. Set `ignorePaths` to an empty array to include them.
- Pending state lives in host memory and clears on restart; history is persisted for display only.
- The plugin does not alter tool results or other plugins' output.
- It checks whether a check happened with evidence, not whether the code is correct.

## Development

```sh
node --check index.js
node --check client.js
npm test
```

The plugin has a host half (`index.js`) and a client half (`client.js`); styles are injected once with the `lg2-` prefix and follow DSH theme variables. Impact analysis lives in `lib/impact.js`, consistency scanning in `lib/consistency.js`, and tests in `test/`.

## License

MIT
