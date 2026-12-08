/**
 * OpenAPI 契约适配器。
 *
 * 检测项目里的 OpenAPI / Swagger spec，提取接口路径，再在源码里找调用点。
 * 当 spec 本身被改动时，列出所有调用点作为「需要同步检查」的候选。
 * 没有 spec 时明确说不可用，不猜。
 *
 * 边界：
 * - 只读 JSON 与简单 YAML 的 paths，不解析完整 schema，不做两版 spec 的破坏性变更分类。
 * - 调用点靠字符串匹配（fetch、axios、request 等常见写法），动态拼接的 URL 会漏。
 */

import fsp from 'node:fs/promises'
import path from 'node:path'

const SPEC_NAMES = ['openapi.json', 'openapi.yaml', 'openapi.yml', 'swagger.json', 'swagger.yaml', 'swagger.yml']
const SPEC_DIRS = ['', 'api', 'docs', 'spec', 'openapi']
const SOURCE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte'])
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'release', 'coverage', '.tmp', 'tmp', '.backup', 'backup'])

async function exists(file) {
  try {
    await fsp.access(file)
    return true
  } catch {
    return false
  }
}

async function findSpec(cwd) {
  for (const dir of SPEC_DIRS) {
    for (const name of SPEC_NAMES) {
      const candidate = path.join(cwd, dir, name)
      if (await exists(candidate)) return candidate
    }
  }
  return null
}

async function readPaths(specFile) {
  const text = await fsp.readFile(specFile, 'utf8')
  if (specFile.toLowerCase().endsWith('.json')) {
    try {
      const json = JSON.parse(text)
      return Object.keys(json.paths ?? {})
    } catch {
      return []
    }
  }
  const paths = []
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s{2}\/?(\/[^:#\s]+)\s*:/.exec(line)
    if (match) paths.push(match[1])
  }
  return paths
}

async function listSources(root, limit) {
  const out = []
  const queue = [root]
  while (queue.length > 0 && out.length < limit) {
    const dir = queue.shift()
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (out.length >= limit) break
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) queue.push(full)
        continue
      }
      if (!entry.isFile()) continue
      if (SOURCE_EXT.has(path.extname(entry.name).toLowerCase())) out.push(full)
    }
  }
  return out
}

export const openapiAdapter = {
  id: 'openapi',
  label: 'OpenAPI 契约',
  async detect({ cwd }) {
    const spec = await findSpec(cwd)
    if (spec === null) return { available: false, reason: '没有找到 openapi / swagger 文件' }
    return { available: true, spec }
  },
  async run({ cwd, files, spec }) {
    const paths = await readPaths(spec)
    if (paths.length === 0) return { candidates: [], notes: ['找到 spec 但没有解析到 paths'] }
    const sources = await listSources(cwd, 4000)
    const candidates = []
    let callers = 0
    for (const file of sources) {
      if (file === spec) continue
      let text
      try {
        text = await fsp.readFile(file, 'utf8')
      } catch {
        continue
      }
      const lines = text.split(/\r?\n/)
      for (let i = 0; i < lines.length; i += 1) {
        for (const apiPath of paths) {
          if (!lines[i].includes(apiPath)) continue
          callers += 1
          candidates.push({
            file: path.relative(cwd, file).split(path.sep).join('/'),
            line: i + 1,
            symbol: apiPath,
            kind: 'code',
            self: false,
            snippet: lines[i].trim().slice(0, 160),
          })
          break
        }
        if (candidates.length >= 20) break
      }
      if (candidates.length >= 20) break
    }
    const specChanged = files.some((file) => path.resolve(cwd, file) === path.resolve(spec))
    const notes = [`spec ${path.relative(cwd, spec)} 含 ${paths.length} 个路径，代码里找到 ${callers} 处调用点`]
    if (specChanged) notes.push('spec 本身在本轮改动里，以上调用点需要逐个确认是否同步')
    else notes.push('spec 本轮未被改动，调用点仅作参考')
    return { candidates, notes }
  },
}
