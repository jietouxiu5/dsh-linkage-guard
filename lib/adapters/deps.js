/**
 * 依赖图适配器（零外部依赖）。
 *
 * 不要求项目装 dependency-cruiser 或 madge：直接解析源码里的 import / export from / require，
 * 把相对路径解析成真实文件，构建「谁引用了谁」的反向图。
 * 对每个改动文件，列出直接引用它的文件与行号，回答「改这个文件会牵动谁」。
 *
 * 边界：
 * - 只解析相对路径；tsconfig 的路径别名（@/xxx）与包名引用不展开，会在 notes 里注明。
 * - 只做一层反向依赖（直接引用者），不递归到间接依赖，避免候选爆炸。
 */

import fsp from 'node:fs/promises'
import path from 'node:path'

const SOURCE_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte'])
const RESOLVE_EXTS = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte']
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'release', 'coverage',
  '.tmp', 'tmp', 'cache', '.cache', '.backup', 'backup', 'backups', '.next', '.nuxt',
])

const IMPORT_PATTERNS = [
  /\bimport\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g,
  /\bexport\s+(?:[^'"]*?\s+from\s+)['"]([^'"]+)['"]/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
]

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

async function exists(file) {
  try {
    await fsp.access(file)
    return true
  } catch {
    return false
  }
}

async function resolveImport(fromFile, spec) {
  if (!spec.startsWith('.')) return null
  const base = path.resolve(path.dirname(fromFile), spec)
  if (await exists(base)) return base
  for (const ext of RESOLVE_EXTS) {
    if (await exists(base + ext)) return base + ext
  }
  for (const ext of RESOLVE_EXTS) {
    const index = path.join(base, `index${ext}`)
    if (await exists(index)) return index
  }
  return null
}

function importsOf(text) {
  const found = []
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const spec = match[1]
      if (!spec || !spec.startsWith('.')) continue
      found.push(spec)
    }
  }
  return found
}

/**
 * 构建反向依赖：目标文件 -> [{ importer, line, spec }]
 * 返回 { reverse, scanned, aliased }，aliased 记录无法解析的别名/包名数量。
 */
export async function buildReverseGraph({ cwd, limit = 4000 }) {
  const files = await listSources(cwd, limit)
  const reverse = new Map()
  let aliased = 0
  for (const file of files) {
    let text
    try {
      text = await fsp.readFile(file, 'utf8')
    } catch {
      continue
    }
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i += 1) {
      const specs = importsOf(lines[i])
      for (const spec of specs) {
        const target = await resolveImport(file, spec)
        if (target === null) {
          aliased += 1
          continue
        }
        if (!reverse.has(target)) reverse.set(target, [])
        reverse.get(target).push({ importer: file, line: i + 1, spec })
      }
    }
  }
  return { reverse, scanned: files.length, aliased }
}

export const depsAdapter = {
  id: 'deps',
  label: '依赖图（内置 import 解析）',
  async detect() {
    return { available: true }
  },
  async run({ cwd, files }) {
    const { reverse, scanned, aliased } = await buildReverseGraph({ cwd })
    const changed = files.map((file) => path.resolve(cwd, file))
    const candidates = []
    let hitFiles = 0
    for (const target of changed) {
      const importers = reverse.get(target) ?? []
      hitFiles += importers.length
      for (const entry of importers) {
        candidates.push({
          file: path.relative(cwd, entry.importer).split(path.sep).join('/'),
          line: entry.line,
          symbol: path.relative(cwd, target).split(path.sep).join('/'),
          kind: 'code',
          self: false,
          snippet: `import '${entry.spec}'`,
        })
      }
    }
    const notes = [`扫描 ${scanned} 个源文件，${hitFiles} 处直接引用改动文件`]
    if (aliased > 0) notes.push(`另有 ${aliased} 条非相对路径引用（包名或路径别名）未展开`)
    return { candidates, notes }
  },
}
