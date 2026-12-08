/**
 * TypeScript 类型检查适配器。
 *
 * 项目装了 typescript 且有 tsconfig.json 时，跑一次 tsc --noEmit，
 * 把类型错误按文件与行号列出来。类型错误是「改了 A、B 没跟上」最直接的证据之一。
 *
 * 边界：
 * - 只跑项目根的 tsconfig.json；monorepo 里的子项目配置不展开。
 * - 超时或 tsc 不存在时按不可用处理，不阻塞联动检查。
 */

import fsp from 'node:fs/promises'
import path from 'node:path'

async function exists(file) {
  try {
    await fsp.access(file)
    return true
  } catch {
    return false
  }
}

async function findTsc(cwd) {
  const roots = [cwd, path.resolve(cwd, '..'), path.resolve(cwd, '..', '..')]
  for (const root of roots) {
    const candidate = path.join(root, 'node_modules', 'typescript', 'lib', 'tsc.js')
    if (await exists(candidate)) return candidate
  }
  return null
}

const ERROR_RE = /^(.+?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)$/
const GLOBAL_ERROR_RE = /^error\s+(TS\d+):\s*(.+)$/

export const tscAdapter = {
  id: 'tsc',
  label: 'TypeScript 类型检查',
  async detect({ cwd, files }) {
    const hasTypeScript = files.some((file) => /\.(ts|tsx|vue|svelte)$/i.test(file))
    if (!hasTypeScript) return { available: false, reason: '本轮改动不含 TypeScript 或框架单文件组件' }
    if (!(await exists(path.join(cwd, 'tsconfig.json')))) {
      return { available: false, reason: '项目根没有 tsconfig.json' }
    }
    const tscPath = await findTsc(cwd)
    if (tscPath === null) return { available: false, reason: '项目没有安装 typescript' }
    return { available: true, tscPath }
  },
  async run({ cwd, files, tscPath, opts, runFile }) {
    const result = await runFile(
      process.execPath,
      [tscPath, '--noEmit', '-p', path.join(cwd, 'tsconfig.json')],
      cwd,
      opts.tscTimeoutMs ?? 180000,
    )
    const text = `${result.stdout}\n${result.stderr}`
    const errors = []
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim()
      const match = ERROR_RE.exec(trimmed)
      if (match !== null) {
        errors.push({
          file: path.relative(cwd, path.resolve(cwd, match[1])).split(path.sep).join('/'),
          line: Number(match[2]),
          symbol: match[4],
          kind: 'code',
          self: false,
          snippet: match[5].slice(0, 160),
        })
        continue
      }
      const global = GLOBAL_ERROR_RE.exec(trimmed)
      if (global !== null) {
        errors.push({
          file: '',
          line: 0,
          symbol: global[1],
          kind: 'code',
          self: false,
          snippet: global[2].slice(0, 160),
        })
      }
    }
    const changed = new Set(files.map((file) => path.relative(cwd, path.resolve(cwd, file)).split(path.sep).join('/')))
    const related = errors.filter((error) => error.file !== '' && changed.has(error.file))
    const notes = []
    if (result.ok && errors.length === 0) {
      notes.push('tsc --noEmit 通过，没有类型错误')
    } else if (errors.length === 0) {
      const raw = (result.stderr || result.stdout || result.message || '').trim().split(/\r?\n/)[0] ?? ''
      notes.push(`tsc 退出码非 0 但没有解析到错误行：${raw.slice(0, 200)}`)
    } else {
      notes.push(`tsc --noEmit 报 ${errors.length} 个类型错误，列出前 15 条`)
      notes.push(related.length > 0
        ? `其中 ${related.length} 条落在本轮改动文件里，优先处理`
        : '错误都没有落在本轮改动文件里，可能是项目已有的问题，确认不是本次引入的再说')
    }
    return { candidates: errors.slice(0, 15), notes }
  },
}
