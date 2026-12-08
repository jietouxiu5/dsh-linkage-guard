import test from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { analyzeImpact, renderImpact } from '../lib/impact.js'

const root = path.resolve(import.meta.dirname, '..')
const SKIP = new Set(['node_modules', '.git', 'dist', 'build', 'out', '.tmp'])
const TEXT = new Set(['.md', '.json', '.js', '.mjs', '.yml', '.yaml'])

async function collectFiles(dir, opts) {
  const out = []
  async function walk(current) {
    if (out.length >= opts.scanLimit) return
    let entries
    try {
      entries = await fsp.readdir(current, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (out.length >= opts.scanLimit) return
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) {
        if (!SKIP.has(entry.name)) await walk(full)
        continue
      }
      if (!entry.isFile()) continue
      if (!TEXT.has(path.extname(entry.name).toLowerCase())) continue
      out.push(full)
    }
  }
  await walk(dir)
  return out
}

const opts = { scanLimit: 500, scanMaxBytes: 512 * 1024, impactSymbolLimit: 12, impactCandidateLimit: 40 }
const runFile = async () => ({ ok: false, stdout: '', stderr: '' })

test('从导出的符号找到跨文件引用', async () => {
  const impact = await analyzeImpact({
    cwd: root,
    files: [path.join(root, 'lib', 'impact.js')],
    opts,
    collectFiles,
    runFile,
  })
  const names = impact.symbols.map((symbol) => symbol.name)
  assert.ok(names.includes('analyzeImpact'), `缺少 analyzeImpact：${names.join(',')}`)
  assert.ok(names.includes('renderImpact'), `缺少 renderImpact：${names.join(',')}`)
  const outside = impact.candidates.filter((candidate) => !candidate.self)
  assert.ok(
    outside.some((candidate) => candidate.file.endsWith('index.js')),
    'index.js 对 impact.js 的引用没有被识别为跨文件候选',
  )
})

test('渲染文本包含影响面标题与逐条判断提示', async () => {
  const impact = await analyzeImpact({
    cwd: root,
    files: [path.join(root, 'lib', 'impact.js')],
    opts,
    collectFiles,
    runFile,
  })
  const text = renderImpact(impact).join('\n')
  assert.match(text, /影响面候选/)
  assert.match(text, /不等于必须同步/)
})
