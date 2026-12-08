/**
 * 适配器注册表。
 *
 * 每个适配器：detect({ cwd, files }) 判断项目里有没有可用条件，
 * run({ cwd, files, opts, runFile, ...detection }) 返回 { candidates, notes }。
 * 单个适配器出错只记录，不影响其它适配器与联动检查本身。
 */

import { depsAdapter } from './deps.js'
import { tscAdapter } from './tsc.js'
import { testsAdapter } from './tests.js'
import { openapiAdapter } from './openapi.js'

const ADAPTERS = [depsAdapter, tscAdapter, testsAdapter, openapiAdapter]

export async function runAdapters({ cwd, files, opts, runFile }) {
  const results = []
  for (const adapter of ADAPTERS) {
    const enabled = opts.adapters?.[adapter.id] !== false
    if (!enabled) {
      results.push({ id: adapter.id, label: adapter.label, available: false, reason: '配置里已关闭' })
      continue
    }
    let detection
    try {
      detection = await adapter.detect({ cwd, files, opts })
    } catch (error) {
      results.push({ id: adapter.id, label: adapter.label, available: false, reason: `检测失败：${error.message}` })
      continue
    }
    if (!detection.available) {
      results.push({ id: adapter.id, label: adapter.label, available: false, reason: detection.reason })
      continue
    }
    try {
      const output = await adapter.run({ cwd, files, opts, runFile, ...detection })
      results.push({
        id: adapter.id,
        label: adapter.label,
        available: true,
        candidates: Array.isArray(output.candidates) ? output.candidates : [],
        notes: Array.isArray(output.notes) ? output.notes : [],
      })
    } catch (error) {
      results.push({ id: adapter.id, label: adapter.label, available: false, reason: `运行失败：${error.message}` })
    }
  }
  return results
}

export function renderAdapters(results) {
  const lines = ['#### 适配器结果']
  for (const result of results) {
    if (!result.available) {
      lines.push(`- ${result.label}：跳过（${result.reason}）`)
      continue
    }
    lines.push(`- ${result.label}：${result.candidates.length} 条候选`)
    for (const note of result.notes) lines.push(`  - ${note}`)
    for (const candidate of result.candidates) {
      const location = candidate.line > 0
        ? `${candidate.file}:${candidate.line}`
        : candidate.file || candidate.symbol
      lines.push(`  - [${candidate.kind}] ${location}  ${candidate.snippet}`)
    }
  }
  return lines
}
