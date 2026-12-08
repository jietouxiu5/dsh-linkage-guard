/**
 * 影响面分析（轻量版）。
 *
 * 目标：回答「改了 A，还有谁引用 A」，而不是只做关键词 grep。
 * 做法分两步：
 * 1. 从改动文件的 diff（没有 git 时从文件内容）提取变更符号：导出名、声明名、配置键。
 * 2. 用符号名在整个工作目录的文本文件里找引用，按代码、配置、文档、样式分类，
 *    产出结构化候选清单，交给模型逐条判断「要同步 / 不用同步 / 为什么」。
 *
 * 边界（写在实现里，不要对外承诺更多）：
 * - 这是文本与正则级检索，不是语言服务器；会有漏报，也会有噪声。
 * - 候选清单只负责「摆到桌面上」，不替模型判断该不该改。
 */

import fsp from 'node:fs/promises'
import path from 'node:path'

const KEYWORDS = new Set([
  'abstract', 'arguments', 'async', 'await', 'boolean', 'break', 'case', 'catch', 'class',
  'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum', 'export',
  'extends', 'false', 'finally', 'for', 'from', 'function', 'get', 'if', 'implements',
  'import', 'in', 'instanceof', 'interface', 'let', 'new', 'null', 'of', 'package',
  'private', 'protected', 'public', 'return', 'set', 'static', 'super', 'switch', 'this',
  'throw', 'true', 'try', 'type', 'typeof', 'undefined', 'var', 'void', 'while', 'with',
  'yield', 'def', 'lambda', 'pass', 'raise', 'self', 'cls', 'print', 'none', 'and', 'or',
  'not', 'is', 'as', 'except', 'global', 'nonlocal', 'requires', 'param', 'foreach',
  'begin', 'end', 'then', 'elseif', 'endif',
])

/** 太通用的词：即使出现在 diff 里也不当作变更符号，否则会命中整个仓库。 */
const COMMON = new Set([
  'data', 'value', 'values', 'name', 'names', 'id', 'ids', 'type', 'types', 'key', 'keys',
  'item', 'items', 'list', 'map', 'set', 'array', 'object', 'string', 'number', 'boolean',
  'result', 'results', 'error', 'errors', 'message', 'messages', 'text', 'content', 'body',
  'request', 'response', 'status', 'state', 'config', 'options', 'params', 'args', 'input',
  'output', 'file', 'files', 'path', 'paths', 'dir', 'root', 'main', 'index', 'app', 'src',
  'lib', 'test', 'tests', 'docs', 'readme', 'true', 'false', 'null', 'none', 'this',
  'title', 'label', 'description', 'meta', 'version', 'author', 'license', 'default',
  'module', 'exports', 'require', 'process', 'console', 'window', 'document', 'length',
  'push', 'slice', 'filter', 'foreach', 'then', 'catch', 'async', 'await', 'return',
  'const', 'function', 'class', 'import', 'export', 'from', 'let', 'var',
  'add', 'run', 'build', 'make', 'create', 'update', 'remove', 'parse', 'load', 'save',
  'read', 'write', 'scan', 'check', 'collect', 'format', 'find', 'list', 'open', 'close',
  'start', 'stop', 'init', 'handle', 'emit', 'call', 'test', 'spec', 'util', 'utils',
  'apply', 'inject', 'setup', 'teardown', 'default', 'name', 'walk',
])

const EXPORT_PATTERNS = [
  /\bexport\s+(?:async\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g,
  /\bexport\s*\{([^}]+)\}/g,
]

const DECL_PATTERNS = [
  /\b(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g,
  /\bclass\s+([A-Za-z_$][\w$]*)/g,
  /\bdef\s+([A-Za-z_][\w]*)/g,
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/g,
]

const CONFIG_KEY_PATTERN = /^\s{0,8}(["']?)([A-Za-z_$][\w$.-]{2,})\1\s*[:=]/gm

/** 配置文件的通用键是结构，不是变更符号，提取时直接跳过（比较前统一转小写）。 */
const CONFIG_IGNORE = new Set([
  'name', 'version', 'description', 'private', 'type', 'main', 'module', 'exports', 'files',
  'author', 'license', 'homepage', 'repository', 'bugs', 'keywords', 'engines', 'scripts',
  'packagemanager', 'dependencies', 'devdependencies', 'peerdependencies',
  'optionaldependencies', 'resolutions', 'publishconfig', 'funding', 'icon', 'os', 'cpu',
  'workspaces', 'pnpm', 'npm', 'dsh', 'node', 'url',
  'enabled', 'disabled', 'items', 'include', 'insert', 'config',
  'maxnudges', 'writetools', 'commandtools', 'scanlimit', 'scanmaxbytes', 'keywordlimit',
  'historylimit', 'impact', 'impactsymbollimit', 'impactcandidatelimit',
])

/** 锁文件是依赖解析结果，不参与符号扫描。 */
const LOCK_FILE_RE = /^(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|cargo\.lock|composer\.lock|poetry\.lock|gemfile\.lock)$/i

const DOC_EXT = new Set(['.md', '.txt', '.rst'])
const CONFIG_EXT = new Set(['.json', '.jsonl', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf'])
const STYLE_EXT = new Set(['.css', '.scss', '.less', '.sass'])
const CODE_EXT = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.py', '.ps1', '.psm1',
  '.sh', '.bat', '.cmd', '.go', '.rs', '.java', '.kt', '.lua', '.rb', '.php', '.cs', '.sql',
])

function kindOf(file) {
  const ext = file.toLowerCase().match(/\.[^.\\/]+$/)?.[0] ?? ''
  if (DOC_EXT.has(ext)) return 'doc'
  if (CONFIG_EXT.has(ext)) return 'config'
  if (STYLE_EXT.has(ext)) return 'style'
  if (CODE_EXT.has(ext)) return 'code'
  return 'text'
}

const KIND_WEIGHT = { code: 0, config: 1, style: 2, doc: 3, text: 4 }

function escapeRe(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isIdentifier(value) {
  if (typeof value !== 'string') return false
  if (value.length < 3) return false
  if (!/^[A-Za-z_$][\w$]*$/.test(value)) return false
  const lower = value.toLowerCase()
  if (KEYWORDS.has(lower) || COMMON.has(lower)) return false
  if (/^\d+$/.test(value)) return false
  return true
}

/** 从 diff 新增行提取标识符；没有 diff 时从文件内容提取声明名。 */
async function extractSymbols({ cwd, files, runFile, limit }) {
  const symbols = new Map()
  const add = (name, source, file) => {
    if (!isIdentifier(name)) return
    const entry = symbols.get(name) ?? { name, sources: new Set(), files: new Set() }
    entry.sources.add(source)
    entry.files.add(file)
    symbols.set(name, entry)
  }

  for (const file of files) {
    let diffOk = false
    try {
      const diff = await runFile('git', ['-C', cwd, 'diff', '-U0', '--', file], cwd, 15000)
      if (diff.ok && diff.stdout.trim() !== '') {
        diffOk = true
        for (const line of diff.stdout.split(/\r?\n/)) {
          if (!line.startsWith('+') || line.startsWith('+++')) continue
          const body = line.slice(1)
          for (const token of body.match(/[A-Za-z_$][\w$]*/g) ?? []) add(token, 'diff', file)
        }
      }
    } catch {
      diffOk = false
    }
    if (diffOk) continue

    let text
    try {
      text = await fsp.readFile(file, 'utf8')
    } catch {
      continue
    }
    const kind = kindOf(file)
    if (kind === 'config') {
      const isJson = /\.json$/i.test(file) || /\.jsonl$/i.test(file)
      if (!isJson) {
        for (const match of text.matchAll(CONFIG_KEY_PATTERN)) {
          if (CONFIG_IGNORE.has(match[2].toLowerCase())) continue
          add(match[2], 'decl', file)
        }
      }
      continue
    }
    const exported = []
    for (const pattern of EXPORT_PATTERNS) {
      for (const match of text.matchAll(pattern)) {
        if (match[1] !== undefined && !match[1].includes(',')) {
          exported.push(match[1])
        } else if (match[1] !== undefined) {
          for (const part of match[1].split(',')) {
            const name = part.trim().split(/\s+as\s+/).pop()?.trim()
            if (name) exported.push(name)
          }
        }
      }
    }
    if (exported.length > 0) {
      for (const name of exported) add(name, 'decl', file)
      continue
    }
    for (const pattern of DECL_PATTERNS) {
      for (const match of text.matchAll(pattern)) add(match[1], 'decl', file)
    }
  }

  const ranked = [...symbols.values()]
    .map((entry) => ({ ...entry, score: entry.sources.has('diff') ? 2 : 1 }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)

  return ranked.map((entry) => ({
    name: entry.name,
    source: entry.sources.has('diff') ? 'diff' : 'decl',
    files: [...entry.files],
  }))
}

/**
 * 在整棵目录里找符号引用。
 * collectFiles 由调用方传入，保证扫描范围（跳过目录、扩展名、大小上限）与插件其余部分一致。
 */
async function collectCandidates({ cwd, symbols, changed, collectFiles, opts }) {
  const candidates = []
  if (symbols.length === 0) return { candidates, scanned: 0, truncated: false }
  const patterns = symbols.map((symbol) => ({
    symbol,
    re: new RegExp(`\\b${escapeRe(symbol.name)}\\b`),
  }))
  const changedSet = new Set(changed)
  const files = await collectFiles(cwd, opts)
  let scanned = 0
  let truncated = false
  const selfSeen = new Set()
  // 先多收一些，排序后按类别权重截断，避免配置与文档命中挤掉代码引用。
  const hardCap = opts.impactCandidateLimit * 3

  for (const file of files) {
    if (LOCK_FILE_RE.test(path.basename(file))) continue
    let text
    try {
      const stat = await fsp.stat(file)
      if (stat.size > opts.scanMaxBytes) continue
      text = await fsp.readFile(file, 'utf8')
    } catch {
      continue
    }
    scanned += 1
    const relative = path.relative(cwd, file).split(path.sep).join('/')
    const kind = kindOf(file)
    const isSelf = changedSet.has(file)
    const lines = text.split(/\r?\n/)
    for (const pattern of patterns) {
      for (let i = 0; i < lines.length; i += 1) {
        if (!pattern.re.test(lines[i])) continue
        if (isSelf) {
          // 改动文件自身的引用每个符号只留一条，避免占满候选名额。
          const key = `${pattern.symbol.name}:${file}`
          if (selfSeen.has(key)) break
          selfSeen.add(key)
        }
        if (candidates.length >= hardCap) {
          truncated = true
          break
        }
        candidates.push({
          symbol: pattern.symbol.name,
          file: relative,
          line: i + 1,
          kind,
          self: isSelf,
          snippet: lines[i].trim().slice(0, 120),
        })
      }
      if (truncated) break
    }
    if (truncated) break
  }

  candidates.sort((a, b) => {
    const wa = KIND_WEIGHT[a.kind] ?? 9
    const wb = KIND_WEIGHT[b.kind] ?? 9
    if (wa !== wb) return wa - wb
    if (a.self !== b.self) return a.self ? 1 : -1
    if (a.symbol !== b.symbol) return a.symbol.localeCompare(b.symbol)
    return a.file.localeCompare(b.file) || a.line - b.line
  })

  return { candidates: candidates.slice(0, opts.impactCandidateLimit), scanned, truncated }
}

export async function analyzeImpact({ cwd, files, opts, collectFiles, runFile }) {
  const absolute = files.map((file) => path.resolve(cwd, file))
  const symbols = await extractSymbols({ cwd, files: absolute, runFile, limit: opts.impactSymbolLimit })
  const { candidates, scanned, truncated } = await collectCandidates({
    cwd,
    symbols,
    changed: absolute,
    collectFiles,
    opts,
  })
  return { symbols, candidates, scanned, truncated }
}

export function renderImpact(impact) {
  const lines = ['### ① 影响面候选（自动提取，必须逐条判断）']
  if (impact.symbols.length === 0) {
    lines.push('没有从改动文件里提取到可检索的符号（可能改动都在函数体内，或文件不是源码）。')
    lines.push('请改用关键词扫描（run 的 keywords 参数），或手工说明本轮改动牵动了哪些接口、字段、路由。')
    return lines
  }
  lines.push(`提取符号 ${impact.symbols.length} 个：${impact.symbols.map((symbol) => symbol.name).join('、')}（来源：${impact.symbols.every((symbol) => symbol.source === 'decl') ? '文件声明' : 'diff 新增行'}）`)
  lines.push(`扫描 ${impact.scanned} 个文本文件，命中 ${impact.candidates.length} 条引用候选${impact.truncated ? '（已达上限，可能还有更多）' : ''}。`)
  if (impact.candidates.length === 0) {
    lines.push('没有在其他文件里找到这些符号的引用。')
    return lines
  }
  const outside = impact.candidates.filter((candidate) => !candidate.self)
  const inside = impact.candidates.filter((candidate) => candidate.self)
  if (outside.length === 0) {
    lines.push('命中的引用都在改动文件自身，没有跨文件引用。')
  }
  // 命中文件过多的符号多半是通用词（enabled、name 之类），不逐条列，避免淹没结果。
  const fileCount = new Map()
  for (const candidate of outside) {
    const set = fileCount.get(candidate.symbol) ?? new Set()
    set.add(candidate.file)
    fileCount.set(candidate.symbol, set)
  }
  const noisy = new Set(
    [...fileCount.entries()].filter(([, files]) => files.size > 20).map(([symbol]) => symbol),
  )
  const shown = outside.filter((candidate) => !noisy.has(candidate.symbol))
  lines.push('')
  let lastSymbol = ''
  for (const candidate of shown) {
    if (candidate.symbol !== lastSymbol) {
      lines.push(`#### ${candidate.symbol}`)
      lastSymbol = candidate.symbol
    }
    lines.push(`- [${candidate.kind}] ${candidate.file}:${candidate.line}  ${candidate.snippet}`)
  }
  if (noisy.size > 0) {
    lines.push('')
    lines.push(`以下符号命中文件过多（超过 20 个），多半是通用词，已跳过逐条展示：${[...noisy].map((symbol) => `${symbol}（${fileCount.get(symbol).size} 个文件）`).join('、')}。` )
  }
  if (inside.length > 0) {
    if (outside.length > 0) lines.push('')
    lines.push(`改动文件自身另有 ${inside.length} 处引用（不展开）：${[...new Set(inside.map((candidate) => candidate.symbol))].join('、')}`)
  }
  lines.push('')
  lines.push('以上是自动匹配，不等于必须同步。请在 record 的 same-spots 证据里逐条说明：要改的改了哪里，不用改的为什么不用改。')
  return lines
}
