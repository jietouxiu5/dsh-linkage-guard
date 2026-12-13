/**
 * 联动检查守卫（Host 半）。
 *
 * 设计目标：把「改动联动铁律」（AGENTS.md 第 14 条）从提示词自律改成运行时机制。
 * 三件事：
 * 1. 观察：任何写文件、改配置、执行有副作用命令的工具结果，都会登记成本会话的待检查项；
 *    再叠加上内核 workspace/changes 事件里真实的改动文件清单。
 * 2. 强制：本轮即将结束仍未结算时，用 agent.steer 把提醒塞回同一轮，模型必须再做一步。
 *    每轮最多提醒 maxNudges 次，防止死循环。只在回合收尾时提醒，不在任务中途打断。
 * 3. 留证：linkage_check 工具负责机械扫描与检查项登记，finish 时校验启用的检查项齐全才允许结算。
 *
 * 取舍：
 * - 不改写工具结果，不碰别的插件的 waterfall，只观察 tools/result 与 turn-stopping。
 * - 状态只存内存，按会话隔离；历史另写 storages 目录，避免污染会话日志。
 * - 检查项定义与 AGENTS.md 第 14 条保持一致，不在这里另立一套；items 配置可以裁剪。
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { analyzeImpact, renderImpact } from './lib/impact.js'
import { runAdapters, renderAdapters } from './lib/adapters/index.js'
import { scanConsistency } from './lib/consistency.js'

export const name = 'linkage-guard'

/** 依赖的服务：缺一个就不激活，而不是抛错。 */
export const inject = ['commands', 'tools']

/** 默认检查项。id 是工具、面板与历史记录之间的契约，不要在别处另起名字。 */
const ITEMS = [
  { id: 'same-spots', label: '同类展示点与同源问题' },
  { id: 'reverse', label: '反向逻辑' },
  { id: 'persistence', label: '持久化' },
  { id: 'index', label: '索引与缓存' },
  { id: 'archive', label: '归档' },
  { id: 'docs', label: '文档与配置' },
  { id: 'regression', label: '回归' },
]
const ITEM_IDS = ITEMS.map((item) => item.id)
const ITEM_LABELS = Object.fromEntries(ITEMS.map((item) => [item.id, item.label]))

/** 本 profile 实际启用的检查项：配置 items 是子集；留空或写错时回退到全部默认项。 */
function activeItems(opts) {
  const available = ITEMS.filter((item) => item.id !== 'archive' || Boolean(opts?.archiveIndex))
  const wanted = Array.isArray(opts?.items) ? opts.items : []
  const picked = available.filter((item) => wanted.includes(item.id))
  return picked.length > 0 ? picked : available
}

function activeItemIds(opts) {
  return activeItems(opts).map((item) => item.id)
}

const DEFAULTS = {
  enabled: true,
  maxNudges: 2,
  items: ITEM_IDS,
  writeTools: ['write', 'edit', 'apply_patch', 'notebook_edit'],
  commandTools: ['pwsh', 'bash', 'shell', 'terminal'],
  ignorePaths: ['.tmp', 'tmp', 'node_modules', '.git', 'dist', 'build', 'out', '.cache'],
  scanLimit: 4000,
  scanMaxBytes: 512 * 1024,
  scanRoots: [],
  consistencyRules: [],
  keywordLimit: 16,
  historyLimit: 20,
  impact: true,
  impactSymbolLimit: 12,
  impactCandidateLimit: 40,
  adapters: { deps: true, tsc: true, tests: true, openapi: true },
  tscTimeoutMs: 180000,
  testsTimeoutMs: 180000,
  maxRepairRounds: 3,
  maxRepairNudges: 2,
  knowledgeRoot: '',
  archiveIndex: '',
  archiveRoot: '',
  localConfigFile: '',
}

/** 命令里出现这些痕迹时，认为它可能落盘。宁可多提醒一次，也不要漏掉改动。 */
const WRITE_COMMAND_RE = /(^|[\s;&|])(Set-Content|Add-Content|Out-File|Copy-Item|Move-Item|Remove-Item|New-Item|Rename-Item|rm|mv|cp|touch|mkdir|sed\s+-i|tee|git\s+(commit|apply|add|checkout|reset|stash|merge|rebase)|npm\s+(install|i|ci)|pnpm\s+(add|install|i)|pip\s+install|cargo\s+(build|test|run)|(^|\s)>{1,2}\s*\S)/i

const SKIP_DIRS = new Set([
  '.git', 'node_modules', '.pnpm', 'dist', 'build', 'out', '.next', '.nuxt', '.cache',
  '.tmp', 'tmp', 'cache', 'coverage', '.venv', 'venv', '__pycache__', 'target', 'obj',
  'bin', '.idea', '.vscode', '.gradle', '.mvn', '.backup', 'backup', 'backups',
])

const TEXT_EXT = new Set([
  '.md', '.txt', '.json', '.jsonl', '.yml', '.yaml', '.toml', '.ini', '.cfg', '.conf',
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte',
  '.py', '.ps1', '.psm1', '.sh', '.bat', '.cmd', '.go', '.rs', '.java', '.kt',
  '.css', '.scss', '.less', '.html', '.xml', '.sql', '.lua', '.rb',
])

const TOOL_DESCRIPTION = `联动检查的机械执行入口。任何会改变状态的改动完成后都要调用它，直到 finish 或 waive 结算。

- status：查看本会话待检查的改动与上次检查结果
- run：对改动文件做影响面分析与关键词扫描，返回可粘贴进回复的证据；影响面候选由插件自动提取，不需要先想关键词；依赖图、TypeScript、测试选择与 OpenAPI 四个适配器按项目条件自动启用，缺工具时跳过并说明
- record：登记检查项的结论与证据；一次登记齐全时自动结算
- finish：结算本次检查，启用的检查项齐全才通过（record 已自动结算时无需再调用）
- waive：声明本轮没有持久化改动并说明理由
- history：最近检查记录
- panel-url：把当前页面地址写入临时文件，供外部浏览器打开面板（地址含启动令牌，用完即删）`

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function normalizeConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const pick = (key, fallback) => (source[key] === undefined ? fallback : source[key])
  const list = (key, fallback) => {
    const value = pick(key, fallback)
    if (!Array.isArray(value)) return fallback
    const items = value.filter((item) => typeof item === 'string' && item.trim() !== '')
    return items.length > 0 ? items.map((item) => item.trim()) : fallback
  }
  return {
    enabled: pick('enabled', DEFAULTS.enabled) !== false,
    maxNudges: positiveInt(pick('maxNudges', DEFAULTS.maxNudges), DEFAULTS.maxNudges, 0),
    items: list('items', DEFAULTS.items),
    writeTools: list('writeTools', DEFAULTS.writeTools),
    commandTools: list('commandTools', DEFAULTS.commandTools),
    ignorePaths: list('ignorePaths', DEFAULTS.ignorePaths),
    scanLimit: positiveInt(pick('scanLimit', DEFAULTS.scanLimit), DEFAULTS.scanLimit, 50),
    scanMaxBytes: positiveInt(pick('scanMaxBytes', DEFAULTS.scanMaxBytes), DEFAULTS.scanMaxBytes, 1024),
    scanRoots: list('scanRoots', DEFAULTS.scanRoots),
    consistencyRules: normalizeConsistencyRules(pick('consistencyRules', DEFAULTS.consistencyRules)),
    keywordLimit: positiveInt(pick('keywordLimit', DEFAULTS.keywordLimit), DEFAULTS.keywordLimit, 1),
    historyLimit: positiveInt(pick('historyLimit', DEFAULTS.historyLimit), DEFAULTS.historyLimit, 1),
    impact: pick('impact', DEFAULTS.impact) !== false,
    impactSymbolLimit: positiveInt(pick('impactSymbolLimit', DEFAULTS.impactSymbolLimit), DEFAULTS.impactSymbolLimit, 1),
    impactCandidateLimit: positiveInt(pick('impactCandidateLimit', DEFAULTS.impactCandidateLimit), DEFAULTS.impactCandidateLimit, 1),
    adapters: normalizeAdapters(pick('adapters', DEFAULTS.adapters)),
    tscTimeoutMs: positiveInt(pick('tscTimeoutMs', DEFAULTS.tscTimeoutMs), DEFAULTS.tscTimeoutMs, 1000),
    testsTimeoutMs: positiveInt(pick('testsTimeoutMs', DEFAULTS.testsTimeoutMs), DEFAULTS.testsTimeoutMs, 1000),
    maxRepairRounds: positiveInt(pick('maxRepairRounds', DEFAULTS.maxRepairRounds), DEFAULTS.maxRepairRounds, 1),
    maxRepairNudges: positiveInt(pick('maxRepairNudges', DEFAULTS.maxRepairNudges), DEFAULTS.maxRepairNudges, 0),
    knowledgeRoot: typeof pick('knowledgeRoot', DEFAULTS.knowledgeRoot) === 'string'
      ? pick('knowledgeRoot', DEFAULTS.knowledgeRoot).trim()
      : '',
    archiveIndex: typeof pick('archiveIndex', DEFAULTS.archiveIndex) === 'string'
      ? pick('archiveIndex', DEFAULTS.archiveIndex).trim()
      : '',
    archiveRoot: typeof pick('archiveRoot', DEFAULTS.archiveRoot) === 'string'
      ? pick('archiveRoot', DEFAULTS.archiveRoot).trim()
      : '',
    localConfigFile: typeof pick('localConfigFile', DEFAULTS.localConfigFile) === 'string'
      ? pick('localConfigFile', DEFAULTS.localConfigFile).trim()
      : '',
  }
}

function normalizeConsistencyRules(raw) {
  if (!Array.isArray(raw)) return []
  const strings = (value) => Array.isArray(value)
    ? value.filter((item) => typeof item === 'string' && item.trim() !== '').map((item) => item.trim())
    : []
  return raw
    .filter((rule) => rule && typeof rule === 'object')
    .map((rule, index) => ({
      id: String(rule.id || rule.label || 'rule-' + (index + 1)),
      label: String(rule.label || rule.id || 'rule-' + (index + 1)),
      roots: strings(rule.roots),
      extensions: strings(rule.extensions).map((value) => value.toLowerCase()),
      exclude: strings(rule.exclude),
      forbid: strings(rule.forbid),
      require: strings(rule.require),
    }))
    .filter((rule) => rule.forbid.length > 0 || rule.require.length > 0)
}

function positiveInt(value, fallback, min) {
  const n = Number(value)
  return Number.isSafeInteger(n) && n >= min ? n : fallback
}

/** 适配器开关：显式写 false 才关闭，其余情况一律按开启处理。 */
function normalizeAdapters(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const out = {}
  for (const key of ['deps', 'tsc', 'tests', 'openapi']) out[key] = source[key] !== false
  return out
}

function nowIso() {
  return new Date().toISOString()
}

function fmtTime(ms) {
  const d = new Date(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
}

function relPath(root, file) {
  const rel = path.relative(root, file)
  return rel === '' ? '.' : rel.startsWith('..') ? file : rel
}

function isInside(root, file) {
  const rel = path.relative(root, file)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** 临时目录与依赖目录里的写入不登记：它们是会话产物，不是交付物。 */
function isIgnored(file, cwd, opts) {
  const absolute = path.resolve(cwd, file)
  const rel = path.relative(cwd, absolute).split(path.sep).join('/')
  if (rel === '' || rel.startsWith('..')) return false
  return opts.ignorePaths.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`))
}

function clip(text, max) {
  const value = String(text ?? '')
  return value.length <= max ? value : `${value.slice(0, max)}\n…（已截断，共 ${value.length} 字符）`
}

function hashFile(file) {
  return new Promise((resolve) => {
    try {
      const hash = crypto.createHash('sha256')
      const stream = fs.createReadStream(file)
      stream.on('data', (chunk) => hash.update(chunk))
      stream.on('end', () => resolve(hash.digest('hex').slice(0, 16)))
      stream.on('error', () => resolve(''))
    } catch {
      resolve('')
    }
  })
}

function runFile(file, args, cwd, timeoutMs) {
  return new Promise((resolve) => {
    execFile(file, args, {
      cwd,
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      encoding: 'utf8',
    }, (error, stdout, stderr) => {
      resolve({
        ok: error === null,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        message: error && error.message ? error.message : '',
      })
    })
  })
}

function userMessage(text, kind = 'user') {
  return {
    id: crypto.randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind },
  }
}

function dshHome() {
  return process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

/** 发布包之外的本地配置，默认在 DSH_HOME/storages/linkage-guard/local.json。 */
function localConfigPath(explicit) {
  if (typeof explicit === 'string' && explicit.trim() !== '') {
    return path.isAbsolute(explicit) ? explicit : path.join(dshHome(), explicit)
  }
  return path.join(dshHome(), 'storages', 'linkage-guard', 'local.json')
}

function readLocalConfig(explicit) {
  const file = localConfigPath(explicit)
  if (!fs.existsSync(file)) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch (error) {
    console.warn('[linkage-guard] 本地配置读取失败: ' + file + '（' + (error.message || error) + '）')
    return {}
  }
}

function mergeConfig(base, local) {
  const merged = { ...(base && typeof base === 'object' ? base : {}), ...(local && typeof local === 'object' ? local : {}) }
  if (base?.adapters || local?.adapters) {
    merged.adapters = { ...(base?.adapters || {}), ...(local?.adapters || {}) }
  }
  return merged
}

/** 面板调试用：带启动令牌的页面地址；缺服务时返回 undefined。 */
function appUrl(ctx) {
  try {
    const webServer = ctx.get('webServer')
    const connection = ctx.get('connection')
    if (typeof webServer?.getOrigin !== 'function' || typeof connection?.authenticatedUrl !== 'function') return undefined
    return connection.authenticatedUrl(webServer.getOrigin())
  } catch {
    return undefined
  }
}

function historyFile() {
  return path.join(dshHome(), 'storages', 'linkage-guard', 'history.json')
}

// ---------------------------------------------------------------------------
// 机械扫描
// ---------------------------------------------------------------------------

async function collectFiles(root, opts) {
  const files = []
  let rootStat
  try {
    rootStat = await fsp.stat(root)
  } catch {
    return files
  }
  if (rootStat.isFile()) return [root]
  if (!rootStat.isDirectory()) return files
  const queue = [root]
  while (queue.length > 0 && files.length < opts.scanLimit) {
    const dir = queue.shift()
    let entries
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const entry of entries) {
      if (files.length >= opts.scanLimit) break
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) queue.push(full)
        continue
      }
      if (!entry.isFile()) continue
      if (!TEXT_EXT.has(path.extname(entry.name).toLowerCase())) continue
      files.push(full)
    }
  }
  return files
}

async function scanKeywords(cwd, roots, keywords, opts) {
  const stats = new Map(keywords.map((kw) => [kw, { files: 0, hits: 0, samples: [] }]))
  const files = []
  const seen = new Set()
  for (const root of roots) {
    for (const file of await collectFiles(root, opts)) {
      if (seen.has(file)) continue
      seen.add(file)
      files.push(file)
    }
  }
  let scanned = 0
  for (const file of files) {
    let text
    try {
      const stat = await fsp.stat(file)
      if (stat.size > opts.scanMaxBytes) continue
      text = await fsp.readFile(file, 'utf8')
    } catch {
      continue
    }
    scanned += 1
    const rel = relPath(cwd, file)
    for (const keyword of keywords) {
      if (!text.includes(keyword)) continue
      const entry = stats.get(keyword)
      entry.files += 1
      let index = -1
      let count = 0
      while (count < 20) {
        index = text.indexOf(keyword, index + 1)
        if (index === -1) break
        count += 1
      }
      entry.hits += count
      if (entry.samples.length < 8) entry.samples.push(rel)
    }
  }
  return { scanned, listed: files.length, stats, truncated: files.length >= opts.scanLimit }
}

/** 双链可以跨记忆与知识两层，标题索引要从 vault 根建立。 */
function titleRootOf(file) {
  let dir = path.dirname(file)
  for (let i = 0; i < 10; i += 1) {
    const base = path.basename(dir)
    if (base === '记忆' || base === '知识') return path.dirname(dir)
    if (base === 'vault') return dir
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return undefined
}

async function markdownLinkCheck(root, files) {
  const cache = new Map()
  const titlesFor = async (dir) => {
    if (cache.has(dir)) return cache.get(dir)
    const map = new Map()
    const mdFiles = await collectFiles(dir, { scanLimit: 6000, scanMaxBytes: 1 })
    for (const file of mdFiles) {
      if (path.extname(file).toLowerCase() === '.md') map.set(path.basename(file, '.md'), file)
    }
    cache.set(dir, map)
    return map
  }
  const broken = []
  const checked = []
  let skipped = 0
  for (const file of files) {
    if (path.extname(file).toLowerCase() !== '.md') continue
    let text
    try {
      text = await fsp.readFile(file, 'utf8')
    } catch {
      continue
    }
    checked.push(relPath(root, file))
    const withoutCode = text.replace(/`[^`]*`/g, '')
    const titleRoot = titleRootOf(file)
    const titles = titleRoot === undefined ? undefined : await titlesFor(titleRoot)
    for (const match of withoutCode.matchAll(/\[\[([^\]|#]+)/g)) {
      const target = match[1].trim()
      if (target === '' || target.includes('...') || target.includes('…')) continue
      if (titles === undefined) {
        skipped += 1
        continue
      }
      if (!titles.has(target)) broken.push({ from: relPath(root, file), target: `[[${target}]]` })
    }
    for (const match of withoutCode.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const raw = match[1].trim()
      if (/^(https?:|mailto:|#)/i.test(raw)) continue
      const clean = raw.split('#')[0]
      if (clean === '') continue
      const target = path.resolve(path.dirname(file), decodeURI(clean))
      if (!fs.existsSync(target)) broken.push({ from: relPath(root, file), target: raw })
    }
  }
  return { checked, broken, skipped }
}

/** 没有知识库时退回扫这些：常见构建产物目录与锁文件。 */
const BUILD_DIRS = ['dist', 'build', 'out', '.next', '.nuxt', '.cache', 'coverage', 'target', 'node_modules/.cache']
const LOCK_FILES = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lockb', 'Cargo.lock', 'poetry.lock', 'uv.lock']

/**
 * 索引与缓存检查。
 * 配置 knowledgeRoot 时检查它的 data/vault 与 data/index/brain.db；
 * 未配置或找不到时退回通用扫法：工作目录里的构建产物目录与锁文件。
 */
export async function indexCheck(cwd, opts = {}) {
  const base = path.dirname(dshHome())
  const layouts = opts.knowledgeRoot
    ? [
        { root: opts.knowledgeRoot, vault: ['data', 'vault'], db: ['data', 'index', 'brain.db'] },
      ]
    : []
  let picked = null
  for (const layout of layouts) {
    const vault = path.join(base, layout.root, ...layout.vault)
    const db = path.join(base, layout.root, ...layout.db)
    if (fs.existsSync(vault) && fs.existsSync(db)) {
      picked = { vault, db, root: layout.root }
      break
    }
  }
  if (picked !== null) {
    let newest = 0
    let newestFile = ''
    const queue = [picked.vault]
    let count = 0
    while (queue.length > 0 && count < 8000) {
      const dir = queue.shift()
      let entries
      try {
        entries = await fsp.readdir(dir, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          queue.push(full)
          continue
        }
        if (!entry.name.endsWith('.md')) continue
        count += 1
        try {
          const stat = await fsp.stat(full)
          if (stat.mtimeMs > newest) {
            newest = stat.mtimeMs
            newestFile = full
          }
        } catch {
          // 单个文件读不到不影响整体结论。
        }
      }
    }
    const dbStat = await fsp.stat(picked.db)
    return {
      kind: 'knowledge',
      root: picked.root,
      newest,
      newestFile,
      dbTime: dbStat.mtimeMs,
      stale: newest > dbStat.mtimeMs,
      vaultFiles: count,
    }
  }

  const artifacts = []
  for (const dir of BUILD_DIRS) {
    try {
      const stat = await fsp.stat(path.join(cwd, dir))
      if (stat.isDirectory()) artifacts.push({ path: dir, mtime: stat.mtimeMs })
    } catch {
      // 目录不存在，正常。
    }
  }
  const locks = []
  for (const name of LOCK_FILES) {
    try {
      const stat = await fsp.stat(path.join(cwd, name))
      if (stat.isFile()) locks.push({ path: name, mtime: stat.mtimeMs })
    } catch {
      // 锁文件不存在，正常。
    }
  }
  return { kind: 'generic', artifacts, locks }
}

/** 归档检查：由 archiveIndex / archiveRoot 显式配置；不配置就跳过。 */
async function archiveCheck(opts = {}) {
  if (!opts.archiveIndex) {
    return { configured: false, ok: false, count: 0, duplicates: 0, invalid: 0, latest: null, error: null }
  }
  const base = path.dirname(dshHome())
  const index = path.isAbsolute(opts.archiveIndex)
    ? opts.archiveIndex
    : path.join(base, opts.archiveIndex)
  if (!fs.existsSync(index)) {
    return { configured: true, indexPath: index, ok: false, count: 0, duplicates: 0, invalid: 0, latest: null, error: '归档索引不存在: ' + index }
  }
  const archiveRoot = opts.archiveRoot
    ? (path.isAbsolute(opts.archiveRoot) ? opts.archiveRoot : path.join(base, opts.archiveRoot))
    : path.dirname(path.dirname(index))
  const rows = []
  let invalid = 0
  const seen = new Set()
  for (const line of (await fsp.readFile(index, 'utf8')).split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      const item = JSON.parse(line)
      if (item.id) {
        if (seen.has(item.id)) invalid++
        seen.add(item.id)
      }
      rows.push(item)
    } catch {
      invalid++
    }
  }
  rows.sort((a, b) => (Date.parse(a.archivedAt) || 0) - (Date.parse(b.archivedAt) || 0))
  const latest = rows[rows.length - 1] || null
  let fileOk = false
  let hashOk = false
  let metaOk = false
  if (latest && latest.path) {
    const full = path.isAbsolute(latest.path) ? latest.path : path.join(archiveRoot, latest.path)
    if (fs.existsSync(full)) {
      const stat = await fsp.stat(full)
      fileOk = !latest.bytes || stat.size === latest.bytes
      if (latest.sha256) hashOk = (await hashFile(full)) === latest.sha256.slice(0, 16)
      metaOk = fs.existsSync(path.join(path.dirname(full), 'meta.json'))
    }
  }
  return {
    configured: true,
    indexPath: index,
    ok: rows.length > 0 && invalid === 0 && fileOk && hashOk && metaOk,
    count: rows.length,
    duplicates: invalid,
    latest,
    fileOk,
    hashOk,
    metaOk,
    error: null,
  }
}

function packageScripts(cwd) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8'))
    const scripts = raw && typeof raw.scripts === 'object' ? raw.scripts : {}
    const wanted = ['test', 'check', 'lint', 'typecheck', 'build', 'validate']
    const found = []
    for (const [name, command] of Object.entries(scripts)) {
      if (wanted.some((key) => name.toLowerCase().includes(key))) {
        found.push({ name, command: String(command) })
      }
    }
    return found
  } catch {
    return []
  }
}

async function fileEvidence(root, file) {
  const absolute = path.resolve(root, file)
  try {
    const stat = await fsp.stat(absolute)
    if (!stat.isFile()) return `在    ${relPath(root, absolute)}: 目录`
    let hash = ''
    if (stat.size <= 8 * 1024 * 1024) hash = await hashFile(absolute)
    return `在    ${relPath(root, absolute)}  ${stat.size}B  ${fmtTime(stat.mtimeMs)}${hash === '' ? '' : `  sha256:${hash}`}`
  } catch {
    return `缺失  ${file}（已删除或路径写错）`
  }
}

function dedupeKeywords(list) {
  const seen = new Set()
  const out = []
  for (const raw of list) {
    const value = String(raw ?? '').trim()
    if (value === '' || seen.has(value)) continue
    seen.add(value)
    out.push(value)
  }
  return out
}

async function buildScan(ctx, agent, state, opts, input) {
  const cwd = workingDirectoryOf(ctx, agent)
  const files = []
  const seen = new Set()
  for (const raw of [...(Array.isArray(input.files) ? input.files : []), ...(state.pending ? [...state.pending.files.keys()] : [])]) {
    const absolute = path.resolve(cwd, String(raw ?? ''))
    if (seen.has(absolute)) continue
    seen.add(absolute)
    files.push(absolute)
  }
  const keywords = dedupeKeywords(Array.isArray(input.keywords) ? input.keywords : []).slice(0, opts.keywordLimit)
  const lines = []
  lines.push(`## 联动检查机械扫描`)
  lines.push('')
  lines.push(`工作目录：${cwd}`)
  lines.push(`时间：${fmtTime(Date.now())}`)
  lines.push('')

  lines.push('### ③ 持久化：改动文件')
  if (files.length === 0) {
    lines.push('没有登记到改动文件。若本轮确实改过文件，请用 files 参数显式传入。')
  } else {
    for (const file of files) lines.push(`- ${await fileEvidence(cwd, file)}`)
  }
  lines.push('')

  let impact = null
  if (opts.impact && files.length > 0) {
    impact = await analyzeImpact({ cwd, files, opts, collectFiles, runFile })
    lines.push(...renderImpact(impact))
    lines.push('')
  }

  let adapters = null
  if (opts.impact && files.length > 0) {
    adapters = await runAdapters({ cwd, files, opts, runFile })
    lines.push(...renderAdapters(adapters))
    lines.push('')
  }

  if (keywords.length > 0) {
    const roots = [cwd]
    for (const root of opts.scanRoots || []) roots.push(path.resolve(cwd, root))
    for (const file of files) {
      const absolute = path.resolve(cwd, file)
      if (!isInside(cwd, absolute)) roots.push(absolute)
    }
    const uniqueRoots = [...new Set(roots)]
    const scan = await scanKeywords(cwd, uniqueRoots, keywords, opts)
    lines.push('### ① 同类展示点与同源问题：关键词命中')
    lines.push(`扫描 ${scan.scanned} 个文本文件（候选 ${scan.listed}${scan.truncated ? '，已达上限' : ''}）`)
    for (const keyword of keywords) {
      const entry = scan.stats.get(keyword)
      const samples = entry.samples.length > 0 ? `：${entry.samples.join('、')}` : ''
      lines.push(`- 「${keyword}」命中 ${entry.files} 个文件、约 ${entry.hits} 处${samples}`)
    }
    lines.push('')
  } else {
    lines.push('### ① 同类展示点与同源问题')
    lines.push('没有传 keywords，跳过关键词扫描。请补充本轮改动涉及的关键词（旧字段名、旧路径、旧函数名、被改动的文案）。')
    lines.push('')
  }

  if (opts.consistencyRules.length > 0) {
    const consistency = await scanConsistency(cwd, opts.consistencyRules, opts)
    lines.push('### 一致性规则（自定义）')
    for (const rule of consistency) {
      lines.push(`- ${rule.label}：${rule.ok ? '通过' : '未通过'}（检查 ${rule.checked} 个文件）`)
      if (!rule.ok) {
        for (const violation of rule.violations) {
          if (violation.kind === 'forbid') {
            lines.push(`  禁止词「${violation.token}」：${violation.file}（${violation.count} 处）`)
          } else {
            lines.push(`  缺少必需词「${violation.token}」`)
          }
        }
        if (rule.totalViolations > rule.violations.length) {
          lines.push(`  另有 ${rule.totalViolations - rule.violations.length} 条未列出`)
        }
      }
    }
    lines.push('')
  }

  const links = await markdownLinkCheck(cwd, files.map((file) => path.resolve(cwd, file)))
  lines.push('### ⑥ 文档与配置：Markdown 引用完整性')
  if (links.checked.length === 0) {
    lines.push('改动文件里没有 Markdown，跳过双链与相对链接检查。')
  } else {
    lines.push(`检查 ${links.checked.length} 个 Markdown：${links.checked.join('、')}`)
    if (links.broken.length === 0) lines.push('未发现断链。')
    for (const item of links.broken.slice(0, 12)) lines.push(`- 断链：${item.from} -> ${item.target}`)
    if (links.broken.length > 12) lines.push(`- 另有 ${links.broken.length - 12} 条断链`)
    if (links.skipped > 0) lines.push(`另有 ${links.skipped} 条双链无法判定：改动文件不在记忆、知识或 vault 目录下。知识库断链请跑 check-linkage.py。`)
  }
  lines.push('')

  const index = await indexCheck(cwd, opts)
  lines.push('### ④ 索引与缓存')
  if (index.kind === 'knowledge') {
    lines.push(`知识库（${index.root}）最新文件：${index.newestFile}（${fmtTime(index.newest)}，共 ${index.vaultFiles} 篇）`)
    lines.push(`索引文件时间：${fmtTime(index.dbTime)}`)
    lines.push(index.stale ? '结论：索引落后于正文，需要重建索引（nn reindex --rebuild）。' : '结论：索引不早于正文，无需重建。')
  } else {
    const parts = []
    if (index.artifacts.length > 0) {
      parts.push(`构建产物目录 ${index.artifacts.length} 个：${index.artifacts.map((item) => `${item.path}（${fmtTime(item.mtime)}）`).join('、')}`)
    }
    if (index.locks.length > 0) {
      parts.push(`锁文件 ${index.locks.length} 个：${index.locks.map((item) => `${item.path}（${fmtTime(item.mtime)}）`).join('、')}`)
    }
    if (parts.length === 0) {
      lines.push('没有发现构建产物目录或锁文件。若改动涉及其它索引或缓存，请手工核对。')
    } else {
      lines.push(...parts)
      lines.push('结论：产物或锁文件若与源码不一致，需要重新构建或提交；一致则记录为已核对。')
    }
  }
  lines.push('')

  const archive = await archiveCheck(opts)
  lines.push('### ⑤ 归档')
  if (!archive.configured) {
    lines.push('未配置归档检查；设置 archiveIndex 与 archiveRoot 后启用。')
  } else if (archive.error) {
    lines.push(archive.error)
  } else if (archive.count === 0) {
    lines.push('归档索引为空，没有可显示的会话。')
  } else {
    const latest = archive.latest
    lines.push(`归档会话 ${archive.count} 条${archive.duplicates ? `，索引异常 ${archive.duplicates} 条` : ''}。`)
    if (latest) {
      const at = Number.isNaN(Date.parse(latest.archivedAt)) ? latest.archivedAt : fmtTime(Date.parse(latest.archivedAt))
      lines.push(`最新：${latest.title || '无标题'}｜会话 ${latest.id || '无 id'}｜${at}｜${latest.bytes || '?'}B`)
      lines.push(`副本：${latest.path || '无 path'}｜文件${archive.fileOk ? '在' : '缺失/大小不符'}｜哈希${archive.hashOk ? '匹配' : '不符/未校验'}｜meta${archive.metaOk ? '在' : '缺失'}`)
    }
    if (!archive.ok) lines.push('结论：最新归档副本不完整，需要重新检查复制与索引。')
  }
  lines.push('')

  const gitStatus = await runFile('git', ['-C', cwd, 'status', '--porcelain'], cwd, 15000)
  const gitDiff = await runFile('git', ['-C', cwd, 'diff', '--stat'], cwd, 15000)
  lines.push('### ② 反向逻辑：改动面')
  if (!gitStatus.ok) {
    lines.push('当前目录不是可用的 git 仓库，无法用 diff 证明改动面。请改用「本轮执行了几次新建、删除、移动」这类操作记录作为证据。')
  } else {
    const statusLines = gitStatus.stdout.split(/\r?\n/).filter(Boolean)
    lines.push(`git status：${statusLines.length} 项变更`)
    for (const line of statusLines.slice(0, 40)) lines.push(`- ${line}`)
    if (statusLines.length > 40) lines.push(`- 另有 ${statusLines.length - 40} 项`)
    if (gitDiff.ok && gitDiff.stdout.trim() !== '') {
      lines.push('git diff --stat：')
      for (const line of gitDiff.stdout.trim().split(/\r?\n/).slice(0, 40)) lines.push(`- ${line}`)
    }
  }
  lines.push('')

  const scripts = packageScripts(cwd)
  lines.push('### ⑦ 回归：可用的校验脚本')
  if (scripts.length === 0) {
    lines.push('没有发现 package.json 里的测试或校验脚本。请说明本轮改动的回归方式，或明确「无法机械验证」及其依据。')
  } else {
    for (const script of scripts) lines.push(`- npm run ${script.name}（${script.command}）`)
    lines.push('以上只是候选。实际跑过哪个、退出码与通过数，要写进 record 的证据里。')
  }

  return { text: clip(lines.join('\n'), 24000), cwd, files, keywords, impact, adapters }
}

// ---------------------------------------------------------------------------
// 会话状态
// ---------------------------------------------------------------------------

const states = new Map()

function ensureState(agent) {
  let state = states.get(agent.id)
  if (state === undefined) {
    state = {
      id: agent.id,
      createdAt: Date.now(),
      turn: 0,
      pending: null,
      last: null,
      history: [],
      checks: 0,
      waived: 0,
      missed: 0,
      repair: null,
    }
    states.set(agent.id, state)
  }
  return state
}

function workingDirectoryOf(ctx, agent) {
  try {
    const service = ctx.get('workingDirectory')
    const dir = service?.get?.(agent.session)
    if (typeof dir === 'string' && dir !== '') return dir
  } catch {
    // 缺服务时回落到会话头部。
  }
  return agent.session?.header?.cwd ?? process.cwd()
}

function markPending(state, toolName, turn, files) {
  if (state.pending === null) {
    state.pending = {
      turn,
      startedAt: Date.now(),
      files: new Map(),
      tools: new Set(),
      nudges: 0,
      notified: false,
      exhausted: false,
      settled: false,
    }
  }
  const pending = state.pending
  pending.turn = turn
  if (toolName) pending.tools.add(toolName)
  for (const file of files) {
    if (!pending.files.has(file.path)) {
      pending.files.set(file.path, { path: file.path, display: file.display ?? file.path, added: 0, deleted: 0 })
    }
    const entry = pending.files.get(file.path)
    if (file.added !== undefined) entry.added = file.added
    if (file.deleted !== undefined) entry.deleted = file.deleted
    if (file.display) entry.display = file.display
  }
}

function pendingSummary(state) {
  if (state.pending === null) return '无待检查改动'
  const files = [...state.pending.files.values()]
  return `${files.length} 个文件，第 ${state.pending.turn} 轮，已提醒 ${state.pending.nudges} 次`
}

function recordHistory(state, entry, limit) {
  state.history.unshift({ at: nowIso(), ...entry })
  if (state.history.length > limit) state.history.length = limit
  persistHistory()
}

let persistTimer
function persistHistory() {
  clearTimeout(persistTimer)
  persistTimer = setTimeout(() => {
    const payload = { updatedAt: nowIso(), sessions: {} }
    for (const [id, state] of states) {
      payload.sessions[id] = {
        history: state.history.slice(0, 20),
        checks: state.checks,
        waived: state.waived,
        missed: state.missed,
      }
    }
    try {
      const file = historyFile()
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
    } catch {
      // 历史写不进去不影响强制检查本身。
    }
  }, 800)
}

function loadHistory() {
  try {
    const raw = JSON.parse(fs.readFileSync(historyFile(), 'utf8'))
    if (raw && typeof raw.sessions === 'object') return raw.sessions
  } catch {
    // 没有历史文件时从空开始。
  }
  return {}
}

// ---------------------------------------------------------------------------
// 状态渲染
// ---------------------------------------------------------------------------

function statusText(state, cwd) {
  if (state.pending === null) {
    const repair = state.repair
    if (repair !== null) {
      const labels = repair.failedItems.map((id) => ITEM_LABELS[id] ?? id).join('、')
      return `联动检查：待修复。第 ${repair.rounds} 轮修复，失败项：${labels}。修复后重新 run → record → finish，通过之前不要给出最终答复。`
    }
    const last = state.last
    if (last === null) return '联动检查：空闲。本会话还没有登记过改动。'
    const verdict = last.verdict === 'passed' ? '已通过' : last.verdict === 'failed' ? '发现问题' : '已豁免'
    return `联动检查：空闲。上次检查 ${fmtTime(Date.parse(last.at))}，结论：${verdict}。`
  }
  const pending = state.pending
  const files = [...pending.files.values()]
  const lines = [
    `联动检查：待检查。${files.length} 个文件，第 ${pending.turn} 轮，已提醒 ${pending.nudges} 次。`,
  ]
  for (const file of files.slice(0, 20)) {
    lines.push(`- ${cwd ? relPath(cwd, file.path) : file.display}（+${file.added} -${file.deleted}）`)
  }
  if (files.length > 20) lines.push(`- 另有 ${files.length - 20} 个文件`)
  if (pending.tools.size > 0) lines.push(`触发工具：${[...pending.tools].join('、')}`)
  lines.push('下一步：linkage_check { action: "run" } 取机械证据，record 登记启用的检查项，finish 结算；没有持久化改动则 waive。')
  return lines.join('\n')
}

function lastResultText(state) {
  if (state.last === null) return ''
  const last = state.last
  const verdict = last.verdict === 'passed' ? '通过' : last.verdict === 'failed' ? '发现问题' : '豁免'
  const lines = [`上次检查：${fmtTime(Date.parse(last.at))}，${verdict}`]
  for (const item of last.items ?? []) {
    const mark = item.status === 'pass' ? '通过' : item.status === 'fail' ? '问题' : '无此类改动'
    lines.push(`- ${ITEM_LABELS[item.id] ?? item.id}：${mark}。${item.evidence}`)
  }
  if (last.notes) lines.push(`补充：${last.notes}`)
  return lines.join('\n')
}

async function panelPayload(ctx, agent, state, opts) {
  const cwd = workingDirectoryOf(ctx, agent)
  const pending = state.pending === null ? null : {
    turn: state.pending.turn,
    startedAt: new Date(state.pending.startedAt).toISOString(),
    nudges: state.pending.nudges,
    tools: [...state.pending.tools],
    files: [...state.pending.files.values()].slice(0, 100).map((file) => ({
      ...file,
      display: relPath(cwd, file.path),
    })),
  }
  return {
    sessionId: agent.id,
    cwd,
    archive: await archiveCheck(opts),
    status: state.pending === null ? (state.repair !== null ? 'repairing' : 'idle') : state.pending.settled ? 'checked' : 'pending',
    pending,
    repair: state.repair,
    last: state.last,
    items: activeItems(opts),
    history: state.history.slice(0, 20),
    stats: {
      checks: state.checks,
      waived: state.waived,
      missed: state.history.filter((item) => item.verdict === 'missed' && item.rechecked !== true).length,
    },
  }
}

// ---------------------------------------------------------------------------
// 动作
// ---------------------------------------------------------------------------

/**
 * 结算失败后的修复状态。
 * 每失败一次算一轮；达到上限后不再自动提醒，但状态保留给面板与报告。
 */
export function computeRepair(previous, failedItems, maxRounds) {
  if (failedItems.length === 0) return null
  const rounds = (previous?.rounds ?? 0) + 1
  return {
    failedItems,
    rounds,
    nudges: 0,
    exceeded: rounds > maxRounds,
    at: nowIso(),
  }
}

function buildRepairText(state, opts) {
  const repair = state.repair
  const labels = repair.failedItems.map((id) => ITEM_LABELS[id] ?? id).join('、')
  return [
    `【联动检查 · 待修复】上次检查有 ${repair.failedItems.length} 项未通过：${labels}。`,
    '请先修复这些问题，修复后重新调用 linkage_check { action: "run" } 取证据，record 登记并 finish 结算。',
    '没有重新结算为通过之前，不要给出最终答复。',
    `这是第 ${repair.nudges} 次修复提醒（本轮最多 ${opts.maxRepairNudges} 次，修复轮次上限 ${opts.maxRepairRounds} 次）。`,
  ].join('\n')
}

/**
 * 结算当前待检查项：校验齐全、写历史、清 pending、生成报告。
 * record 一次登记齐全时会自动调用它，finish 也走同一套逻辑。
 */
function settlePending(ctx, agent, state, opts, notes) {
  const pending = state.pending
  if (pending === null) return { ok: true, text: '当前没有待检查的改动，无需结算。' }
  const recorded = pending.recorded ?? new Map()
  const ids = activeItemIds(opts)
  const missing = ids.filter((id) => !recorded.has(id))
  if (missing.length > 0) {
    return {
      ok: false,
      text: `还有 ${missing.length} 项没有登记：${missing.map((id) => ITEM_LABELS[id]).join('、')}。请用 record 补齐后再结算。`,
    }
  }
  const items = ids.map((id) => recorded.get(id))
  const failed = items.filter((item) => item.status === 'fail')
  const verdict = failed.length > 0 ? 'failed' : 'passed'
  if (verdict === 'failed') {
    state.repair = computeRepair(state.repair, failed.map((item) => item.id), opts.maxRepairRounds)
  } else {
    state.repair = null
  }
  const files = [...pending.files.values()]
  state.last = {
    at: nowIso(),
    verdict,
    items,
    files,
    notes: typeof notes === 'string' ? notes : '',
    nudges: pending.nudges,
  }
  state.pending = null
  if (verdict === 'passed') state.checks += 1
  recordHistory(state, { verdict, files, nudges: pending.nudges, items }, opts.historyLimit)
  const lines = [
    `# 联动检查报告`,
    '',
    `结论：${verdict === 'passed' ? '通过' : '发现问题（证据已保留，未修复前不要声称完成）'}`,
    `时间：${fmtTime(Date.now())}`,
    `改动文件：${files.length} 个${files.length === 0 ? '（本轮由人工发起）' : ''}`,
    ...items.map((item) => `- ${ITEM_LABELS[item.id]}：${item.status === 'pass' ? '通过' : item.status === 'fail' ? '问题' : '无此类改动'}。${item.evidence}`),
  ]
  if (files.length > 0) {
    const cwd = workingDirectoryOf(ctx, agent)
    lines.push('', '改动清单：')
    for (const file of files.slice(0, 30)) lines.push(`- ${relPath(cwd, file.path)}（+${file.added} -${file.deleted}）`)
  }
  if (state.last.notes) lines.push('', `补充：${state.last.notes}`)
  if (verdict === 'failed') {
    lines.push('')
    if (state.repair !== null && state.repair.exceeded) {
      lines.push(`修复轮次已达上限（${opts.maxRepairRounds} 次），剩余失败项记为未修复，不再自动提醒。`)
    } else {
      lines.push('下一步：修复以上失败项，修复后重新 run → record → finish；通过之前不要给出最终答复。')
    }
  }
  return { ok: true, text: lines.join('\n') }
}

async function runAction(ctx, agent, args, opts) {
  const state = ensureState(agent)
  const action = String(args.action ?? '').trim()

  if (action === 'status') {
    const text = [statusText(state, workingDirectoryOf(ctx, agent)), lastResultText(state)].filter(Boolean).join('\n\n')
    return { ok: true, text }
  }

  if (action === 'history') {
    if (state.history.length === 0) return { ok: true, text: '没有历史记录。' }
    const lines = ['最近检查记录：']
    for (const entry of state.history.slice(0, 12)) {
      const verdict = entry.verdict === 'passed' ? '通过' : entry.verdict === 'failed' ? '发现问题' : entry.verdict === 'waived' ? '豁免' : '未结算'
      lines.push(`- ${fmtTime(Date.parse(entry.at))}  ${verdict}  ${entry.files?.length ?? 0} 个文件${entry.reason ? `，理由：${entry.reason}` : ''}`)
    }
    return { ok: true, text: lines.join('\n') }
  }

  if (action === 'run') {
    const input = {
      files: Array.isArray(args.files) ? args.files : [],
      keywords: Array.isArray(args.keywords) ? args.keywords : [],
    }
    if (input.files.length === 0 && state.pending !== null) {
      input.files = [...state.pending.files.keys()]
    }
    const scan = await buildScan(ctx, agent, state, opts, input)
    if (scan.files.length > 0) {
      markPending(state, 'run', state.turn, scan.files.map((file) => ({ path: file })))
    }
    state.lastRun = { at: nowIso(), cwd: scan.cwd, files: scan.files, keywords: scan.keywords, impact: scan.impact ?? null, adapters: scan.adapters ?? null }
    return { ok: true, text: scan.text }
  }

  if (action === 'record') {
    const items = Array.isArray(args.items) ? args.items : []
    if (items.length === 0) return { ok: false, text: 'record 需要 items 数组，每项含 id、status、evidence。' }
    if (state.pending === null) {
      markPending(state, 'manual', state.turn, [])
    }
    const recorded = state.pending.recorded ?? (state.pending.recorded = new Map())
    const rejected = []
    for (const item of items) {
      const id = String(item?.id ?? '').trim()
      const status = String(item?.status ?? '').trim()
      const evidence = String(item?.evidence ?? '').trim()
      if (!ITEM_LABELS[id]) {
        rejected.push(`未知检查项 ${id || '(空)'}`)
        continue
      }
      if (!['pass', 'fail', 'na'].includes(status)) {
        rejected.push(`${id} 的 status 只能是 pass / fail / na`)
        continue
      }
      if (evidence.length < 4) {
        rejected.push(`${id} 的 evidence 太短，至少写清查了什么、看到什么`)
        continue
      }
      recorded.set(id, { id, status, evidence })
    }
    const ids = activeItemIds(opts)
    const missing = ids.filter((id) => !recorded.has(id))
    const lines = [`已登记 ${recorded.size}/${ids.length} 项。`]
    const impact = state.lastRun?.impact
    if (impact && impact.candidates.length > 0) {
      const same = recorded.get('same-spots')
      if (same && same.status === 'pass') {
        const mentioned = impact.candidates.some((candidate) => (
          same.evidence.includes(candidate.symbol)
          || same.evidence.includes(path.basename(candidate.file))
        ))
        if (!mentioned) {
          lines.push(`提示：本次 run 提取了 ${impact.candidates.length} 条影响面候选，same-spots 的证据没有提到其中任何一个符号或文件。确认逐条判断过再结算。`)
        }
      }
    }
    if (missing.length > 0) lines.push(`还缺：${missing.map((id) => ITEM_LABELS[id]).join('、')}`)
    if (rejected.length > 0) lines.push(`未接受：\n- ${rejected.join('\n- ')}`)
    if (missing.length === 0 && rejected.length === 0) {
      const settled = settlePending(ctx, agent, state, opts, args.notes)
      return { ok: settled.ok, text: `检查项已全部登记，自动结算。\n\n${settled.text}` }
    }
    return { ok: rejected.length === 0, text: lines.join('\n') }
  }

  if (action === 'finish') {
    return settlePending(ctx, agent, state, opts, args.notes)
  }

  if (action === 'recheck') {
    const at = String(args.at ?? '').trim()
    if (at === '') return { ok: false, text: 'recheck 需要历史记录的时间戳。' }
    const entry = state.history.find((item) => item.at === at)
    if (entry === undefined) return { ok: false, text: '没找到对应的历史记录，可能已被清理。' }
    const files = (entry.files ?? []).filter((file) => file && typeof file.path === 'string')
    if (files.length === 0) return { ok: false, text: '这条记录没有文件清单，无法补检查。' }
    entry.rechecked = true
    markPending(state, 'recheck', state.turn, files)
    state.pending.fromRecheck = true
    try {
      agent.followup(userMessage(`【联动检查 · 补检查】用户把历史记录（${at}）里的 ${files.length} 个文件重新放回了待检查列表。请调用 linkage_check：先 run 取证据，再 record 登记各检查项，结算后给出结论。`))
    } catch {
      // 唤醒失败时用户仍可在对话里手动触发。
    }
    return { ok: true, text: `已把 ${files.length} 个文件重新登记为待检查（第 ${state.turn} 轮），并已提醒模型处理。` }
  }

  if (action === 'recheck-all') {
    const missed = state.history.filter((item) => item.verdict === 'missed' && item.rechecked !== true)
    if (missed.length === 0) return { ok: true, text: '没有需要补检查的未结算记录。' }
    const files = []
    for (const entry of missed) {
      for (const file of entry.files ?? []) {
        if (file && typeof file.path === 'string') files.push(file)
      }
      entry.rechecked = true
    }
    if (files.length === 0) return { ok: false, text: '这些未结算记录没有文件清单，无法补检查。' }
    markPending(state, 'recheck', state.turn, files)
    state.pending.fromRecheck = true
    const unique = new Set(files.map((file) => file.path))
    try {
      agent.followup(userMessage(`【联动检查 · 补检查】用户一次补上了 ${missed.length} 条未结算记录，共 ${unique.size} 个文件已放回待检查列表。请调用 linkage_check：先 run 取证据，再 record 登记各检查项，结算后给出结论。`))
    } catch {
      // 唤醒失败时用户仍可在对话里手动触发。
    }
    return { ok: true, text: `已把 ${missed.length} 条未结算记录的 ${unique.size} 个文件重新登记为待检查（第 ${state.turn} 轮），并已提醒模型处理。` }
  }

  if (action === 'waive') {
    const reason = String(args.reason ?? '').trim()
    if (reason.length < 8) return { ok: false, text: 'waive 需要 reason，写清为什么本轮没有持久化改动（至少 8 个字）。' }
    const pending = state.pending
    if (pending === null) {
      if (state.repair !== null) {
        const abandoned = state.repair
        state.repair = null
        recordHistory(state, { verdict: 'waived', files: [], reason, abandoned: abandoned.failedItems }, opts.historyLimit)
        return { ok: true, text: `已放弃本次修复要求（上一轮失败项：${abandoned.failedItems.map((id) => ITEM_LABELS[id] ?? id).join('、')}）。理由：${reason}` }
      }
      return { ok: true, text: '当前没有待检查的改动，无需豁免。' }
    }
    const files = [...pending.files.values()]
    state.last = { at: nowIso(), verdict: 'waived', items: [], files, notes: reason, nudges: pending.nudges }
    state.pending = null
    state.waived += 1
    const abandoned = state.repair
    state.repair = null
    recordHistory(state, { verdict: 'waived', files, reason, nudges: pending.nudges, abandoned: abandoned?.failedItems }, opts.historyLimit)
    const extra = abandoned === null || abandoned === undefined
      ? ''
      : `上一轮有 ${abandoned.failedItems.length} 项失败（${abandoned.failedItems.map((id) => ITEM_LABELS[id] ?? id).join('、')}）随本次豁免一并放弃，历史里仍可查。`
    return { ok: true, text: `已豁免本次联动检查。理由：${reason}${extra}` }
  }

  if (action === 'panel-url') {
    const url = appUrl(ctx)
    if (url === undefined) return { ok: false, text: '当前环境没有可用的页面地址（缺 webServer 或 connection 服务）。' }
    const file = path.join(dshHome(), 'storages', 'linkage-guard', 'panel-url.txt')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, url, 'utf8')
    return { ok: true, text: `面板地址已写入 ${file}。地址含启动令牌，用完请删除该文件。` }
  }

  return { ok: false, text: `未知动作 ${action || '(空)'}，可用：status / run / record / finish / waive / history` }
}

// ---------------------------------------------------------------------------
// 事件钩子
// ---------------------------------------------------------------------------

function writeLikeTool(opts, exec, result) {
  if (result?.isError === true) return false
  const toolName = String(exec.name ?? '')
  if (opts.writeTools.includes(toolName)) return true
  if (!opts.commandTools.includes(toolName)) return false
  const command = String(exec.arguments?.command ?? exec.arguments?.cmd ?? '')
  return WRITE_COMMAND_RE.test(command)
}

function filesFromToolCall(exec) {
  const args = exec.arguments ?? {}
  const file = typeof args.file_path === 'string' ? args.file_path
    : typeof args.path === 'string' ? args.path
      : ''
  return file === '' ? [] : [{ path: file, display: file }]
}

function turnOf(agent) {
  const events = agent.session?.events ?? []
  for (let i = events.length - 1; i >= 0; i -= 1) {
    if (events[i].type === 'turn/start') return events[i].data?.turn ?? 0
  }
  return 0
}

function lastChangesEvent(agent, turn) {
  const events = agent.session?.events ?? []
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]
    if (event.type === 'workspace/changes' && event.data?.turn === turn) return event
  }
  return undefined
}

function applyChangeSummary(ctx, agent, state, turn, opts) {
  const event = lastChangesEvent(agent, turn)
  if (event === undefined) return
  let summary
  try {
    summary = ctx.get('workspaceChanges')?.summary?.(agent.id, event.seq)
  } catch {
    summary = undefined
  }
  if (summary === undefined || !Array.isArray(summary.files) || summary.files.length === 0) return
  const cwd = workingDirectoryOf(ctx, agent)
  const files = summary.files
    .filter((file) => !isIgnored(file.path, cwd, opts))
    .map((file) => ({
      path: file.path,
      display: file.display ?? file.path,
      added: file.added,
      deleted: file.deleted,
    }))
  if (files.length === 0) return
  markPending(state, '', turn, files)
}

function buildSteerText(state) {
  const pending = state.pending
  const files = pending === null ? [] : [...pending.files.values()]
  return [
    `【联动检查 · 本轮收尾】本轮改动还没有结算（第 ${pending?.nudges ?? 1} 次提醒，共 ${files.length} 个文件）。`,
    '如果你还有没做完的工作，先继续做完，不要现在结算；任务全部完成后再走最后一步：',
    'linkage_check { action: "run" } 取证据，record 登记各检查项，finish 结算。',
    '确认没有持久化改动就 waive 并说明理由。结算完成之前不要给出最终答复。',
  ].join('\n')
}

export function apply(ctx, config) {
  const local = readLocalConfig(config?.localConfigFile)
  const opts = normalizeConfig(mergeConfig(config, local))
  if (!opts.enabled) return

  const loaded = loadHistory()
  for (const [id, entry] of Object.entries(loaded)) {
    const state = ensureState({ id, session: null })
    state.history = Array.isArray(entry.history) ? entry.history : []
    state.checks = Number(entry.checks) || 0
    state.waived = Number(entry.waived) || 0
    state.missed = Number(entry.missed) || 0
  }

  const agentHooks = new Map()

  /** 把一个已存在的 agent 挂上观察与提醒；插件热装时也要对当前会话生效。 */
  const attach = (agent) => {
      if (agentHooks.has(agent.id)) return
      const state = ensureState(agent)
      if (state.history.length === 0 && loaded[agent.id]) {
        state.history = Array.isArray(loaded[agent.id].history) ? loaded[agent.id].history : []
      }
      const dispose = agent.ctx.effect(() => {
        const offResult = agent.ctx.on('tools/result', (exec, result) => {
          const toolName = String(exec.name ?? '')
          if (!opts.writeTools.includes(toolName) && !opts.commandTools.includes(toolName)) return
          if (exec.agent?.id !== agent.id) return
          if (exec.name === 'linkage_check') return
          if (!writeLikeTool(opts, exec, result)) return
          const turn = state.turn || turnOf(agent)
          const cwd = workingDirectoryOf(ctx, agent)
          const files = filesFromToolCall(exec).filter((file) => !isIgnored(file.path, cwd, opts))
          if (files.length === 0) return
          markPending(state, exec.name, turn, files)
        })
        const offEvent = agent.ctx.on('session/event', (_session, event) => {
          if (event.type !== 'turn/start') return
          if (state.pending !== null && !state.pending.settled) {
            if (state.pending.fromRecheck === true) {
              // 补检查是用户主动发起的，pending 属于即将开始的这一轮，不能记成未结算。
              state.pending.fromRecheck = false
              state.pending.turn = event.data?.turn ?? state.turn
              state.turn = event.data?.turn ?? state.turn
              return
            }
            const pending = state.pending
            state.missed += 1
            recordHistory(state, {
              verdict: 'missed',
              turn: pending.turn,
              files: [...pending.files.values()],
              nudges: pending.nudges,
            }, opts.historyLimit)
          }
          state.pending = null
          state.turn = event.data?.turn ?? state.turn
        })
        const offStop = agent.ctx.on('agent/turn-stopping', async ({ agent: stoppingAgent, turn }) => {
          if (stoppingAgent.id !== agent.id) return
          if (state.pending === null || state.pending.settled) {
            // 没有待检查改动，但上一轮检查失败：把模型拉回来修复，修完必须重新结算。
            if (state.repair === null || state.repair.exceeded) return
            if (state.repair.nudges >= opts.maxRepairNudges) return
            state.repair.nudges += 1
            try {
              agent.steer(userMessage(buildRepairText(state, opts)))
            } catch {
              // steer 失败时本轮照常结束，状态留给面板与历史。
            }
            return
          }
          if (state.pending.turn !== turn) return
          applyChangeSummary(ctx, agent, state, turn, opts)
          if (state.pending === null) return
          const pending = state.pending
          if (pending.nudges >= opts.maxNudges) {
            pending.exhausted = true
            return
          }
          pending.nudges += 1
          try {
            agent.steer(userMessage(buildSteerText(state)))
          } catch {
            // steer 失败时本轮照常结束，状态保留给面板显示。
          }
        })
        return () => {
          offResult()
          offEvent()
          offStop()
          agentHooks.delete(agent.id)
        }
      }, 'linkage-guard: agent hooks')
      agentHooks.set(agent.id, dispose)
  }

  ctx.effect(() => {
    const off = ctx.on('agent/created', ({ agent }) => attach(agent))
    try {
      const agents = ctx.get('agents')
      if (typeof agents?.list === 'function') {
        for (const agent of agents.list()) attach(agent)
      }
    } catch {
      // 没有 agents 服务时只对后续创建的会话生效。
    }
    return () => {
      off()
      for (const dispose of agentHooks.values()) dispose()
      agentHooks.clear()
    }
  }, 'linkage-guard: agent lifecycle')

  ctx.effect(() => ctx.commands.register({
    definitionId: 'linkage-guard',
    name: 'linkage',
    description: '联动检查：查看待检查改动、跑机械扫描、结算或豁免',
    input: { hint: '[status|panel|check|waive <理由>|history]' },
    handler: async ({ agent, rawInput }) => {
      const text = String(rawInput ?? '').trim()
      const [head, ...rest] = text.split(/\s+/)
      const action = head === '' ? 'status' : head.toLowerCase()
      if (action === 'panel') {
        const state = ensureState(agent)
        return { kind: 'success', text: JSON.stringify(await panelPayload(ctx, agent, state, opts)) }
      }
      if (action === 'check') {
        const outcome = await runAction(ctx, agent, { action: 'run', files: rest }, opts)
        return { kind: outcome.ok ? 'success' : 'error', text: outcome.text }
      }
      if (action === 'waive') {
        const reason = text.slice(head.length).trim()
        const outcome = await runAction(ctx, agent, { action: 'waive', reason }, opts)
        return { kind: outcome.ok ? 'success' : 'error', text: outcome.text }
      }
      if (action === 'recheck') {
        const at = text.slice(head.length).trim()
        const outcome = await runAction(ctx, agent, { action: 'recheck', at }, opts)
        return { kind: outcome.ok ? 'success' : 'error', text: outcome.text }
      }
      if (action === 'recheck-all') {
        const outcome = await runAction(ctx, agent, { action: 'recheck-all' }, opts)
        return { kind: outcome.ok ? 'success' : 'error', text: outcome.text }
      }
      if (action === 'run' || action === 'record' || action === 'finish') {
        return { kind: 'error', text: `/${action} 只对模型开放，请用 linkage_check 工具；面板可用的命令是 status、panel、check、waive、recheck、history。` }
      }
      if (action === 'help') {
        return { kind: 'success', text: '用法：/linkage status | panel | check [文件...] | waive <理由> | recheck <历史时间> | history' }
      }
      const outcome = await runAction(ctx, agent, { action }, opts)
      return { kind: outcome.ok ? 'success' : 'error', text: outcome.text }
    },
  }), 'linkage-guard: command')

  ctx.effect(() => ctx.tools.register({
    name: 'linkage_check',
    description: TOOL_DESCRIPTION,
    timeoutMs: 90000,
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'run', 'record', 'finish', 'waive', 'history', 'panel-url'],
          description: '要执行的动作。status、history 与 panel-url 只读。',
        },
        files: {
          type: 'array',
          items: { type: 'string' },
          description: 'run 要核对的改动文件，相对工作目录或绝对路径。省略时取本会话登记的改动文件。',
        },
        keywords: {
          type: 'array',
          items: { type: 'string' },
          description: 'run 要扫的同类关键词：旧字段名、旧路径、旧函数名、被改动的文案。不传则跳过关键词扫描。',
        },
        items: {
          type: 'array',
          description: 'record 的检查项登记。id 用注册的检查项（same-spots、reverse、persistence、index、archive、docs、regression）；finish 只校验配置 items 里启用的项。',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['id', 'status', 'evidence'],
            properties: {
              id: { type: 'string', enum: ITEM_IDS },
              status: {
                type: 'string',
                enum: ['pass', 'fail', 'na'],
                description: 'pass 已核对，查不了但写明依据的也用 pass；fail 发现问题；na 只用于本轮完全没有这类改动，不是「没查」。',
              },
              evidence: { type: 'string', description: '查了什么、看到什么，至少一句可核对的事实。' },
            },
          },
        },
        reason: {
          type: 'string',
          description: 'waive 的理由：为什么本轮没有持久化改动。',
        },
        notes: {
          type: 'string',
          description: 'finish 的补充说明。',
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['ok', 'text'],
        properties: {
          ok: { type: 'boolean' },
          text: { type: 'string' },
        },
      },
      render(_args, value) {
        return [{ type: 'text', text: value.text }]
      },
    },
    async execute(args, exec) {
      if (exec.agent === undefined) return { ok: false, text: '没有关联会话，无法登记联动检查。' }
      return runAction(ctx, exec.agent, args, opts)
    },
  }), 'linkage-guard: tool')
}
