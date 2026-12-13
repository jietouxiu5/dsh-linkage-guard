import fsp from 'node:fs/promises'
import path from 'node:path'

const TEXT_EXT = new Set([
  '.md', '.txt', '.json', '.jsonl', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte',
  '.py', '.ps1', '.psm1', '.sh', '.bat', '.cmd', '.go', '.rs', '.java', '.kt',
  '.css', '.scss', '.less', '.html', '.xml', '.sql', '.lua', '.rb',
])

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '.pnpm', 'dist', 'build', 'out', '.next', '.nuxt', '.cache',
  '.tmp', 'tmp', 'cache', 'coverage', '.venv', 'venv', '__pycache__', 'target', 'obj',
  'bin', '.idea', '.vscode', '.gradle', '.mvn', '.backup', 'backup', 'backups',
])

async function collect(root, extensions, exclude, opts, out, seen) {
  let stat
  try {
    stat = await fsp.stat(root)
  } catch {
    return
  }
  if (stat.isFile()) {
    if (!seen.has(root)) {
      seen.add(root)
      out.push(root)
    }
    return
  }
  if (!stat.isDirectory()) return
  let entries
  try {
    entries = await fsp.readdir(root, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name) && !exclude.some((part) => full.includes(part))) {
        await collect(full, extensions, exclude, opts, out, seen)
      }
      continue
    }
    if (!entry.isFile() || seen.has(full)) continue
    if (exclude.some((part) => full.includes(part))) continue
    if (extensions.length > 0 && !extensions.includes(path.extname(entry.name).toLowerCase())) continue
    seen.add(full)
    out.push(full)
    if (out.length >= opts.scanLimit) return
  }
}

/**
 * 通用一致性扫描：在指定根目录里检查 forbid/require 词。
 * 具体项目规则由调用方配置，插件本身不认识任何业务词。
 */
export async function scanConsistency(cwd, rules, opts = {}) {
  const results = []
  for (const rule of Array.isArray(rules) ? rules : []) {
    if (!rule || typeof rule !== 'object') continue
    const id = String(rule.id || rule.label || 'rule')
    const label = String(rule.label || id)
    const roots = (Array.isArray(rule.roots) && rule.roots.length > 0 ? rule.roots : ['.'])
      .map((root) => path.resolve(cwd, String(root)))
    const extensions = Array.isArray(rule.extensions) && rule.extensions.length > 0
      ? rule.extensions.map((value) => String(value).toLowerCase())
      : []
    const exclude = Array.isArray(rule.exclude) ? rule.exclude.map(String) : []
    const forbid = Array.isArray(rule.forbid) ? rule.forbid.map(String).filter(Boolean) : []
    const require = Array.isArray(rule.require) ? rule.require.map(String).filter(Boolean) : []
    const files = []
    const seen = new Set()
    for (const root of roots) await collect(root, extensions, exclude, opts, files, seen)
    const violations = []
    const requiredSeen = new Map(require.map((token) => [token, false]))
    let checked = 0
    for (const file of files.slice(0, opts.scanLimit || 4000)) {
      let text
      try {
        const stat = await fsp.stat(file)
        if (stat.size > (opts.scanMaxBytes || 512 * 1024)) continue
        text = await fsp.readFile(file, 'utf8')
      } catch {
        continue
      }
      checked += 1
      const rel = path.relative(cwd, file).split(path.sep).join('/')
      for (const token of forbid) {
        let index = -1
        let count = 0
        while (count < 20) {
          index = text.indexOf(token, index + 1)
          if (index < 0) break
          count += 1
        }
        if (count > 0) violations.push({ kind: 'forbid', token, file: rel, count })
      }
      for (const token of require) {
        if (text.includes(token)) requiredSeen.set(token, true)
      }
    }
    for (const [token, found] of requiredSeen) {
      if (!found) violations.push({ kind: 'require', token, file: null, count: 0 })
    }
    results.push({
      id,
      label,
      ok: violations.length === 0,
      checked,
      files: files.length,
      violations: violations.slice(0, 20),
      totalViolations: violations.length,
    })
  }
  return results
}
