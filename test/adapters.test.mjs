import test from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { runAdapters } from '../lib/adapters/index.js'

const stubRunFile = async () => ({ ok: false, stdout: '', stderr: '', message: 'stub' })

const opts = {
  scanLimit: 4000,
  scanMaxBytes: 524288,
  impactSymbolLimit: 12,
  impactCandidateLimit: 40,
  adapters: { deps: true, tsc: true, tests: true, openapi: true },
  tscTimeoutMs: 1000,
  testsTimeoutMs: 1000,
}

async function makeFixture() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'lg-adapters-'))
  await fsp.writeFile(path.join(root, 'a.ts'), "import { b } from './b'\nconsole.log(b)\n")
  await fsp.writeFile(path.join(root, 'b.ts'), 'export const b = 1\n')
  await fsp.writeFile(path.join(root, 'c.vue'), "<script setup>\nimport './b'\n</script>\n")
  await fsp.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'fixture', version: '0.0.0' }))
  return root
}

test('依赖图适配器能找到直接引用改动文件的地方', async () => {
  const root = await makeFixture()
  try {
    const results = await runAdapters({ cwd: root, files: [path.join(root, 'b.ts')], opts, runFile: stubRunFile })
    const deps = results.find((item) => item.id === 'deps')
    assert.ok(deps !== undefined, '缺少 deps 适配器结果')
    assert.equal(deps.available, true)
    const files = deps.candidates.map((candidate) => candidate.file)
    assert.ok(files.includes('a.ts'), `候选里没有 a.ts：${files.join(',')}`)
    assert.ok(files.includes('c.vue'), `候选里没有 c.vue：${files.join(',')}`)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('没有测试框架与 OpenAPI 时明确跳过而不是报错', async () => {
  const root = await makeFixture()
  try {
    const results = await runAdapters({ cwd: root, files: [path.join(root, 'b.ts')], opts, runFile: stubRunFile })
    const tests = results.find((item) => item.id === 'tests')
    const openapi = results.find((item) => item.id === 'openapi')
    assert.equal(tests.available, false)
    assert.match(tests.reason, /测试框架/)
    assert.equal(openapi.available, false)
    assert.match(openapi.reason, /openapi/i)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('没有 tsconfig 时 tsc 适配器跳过', async () => {
  const root = await makeFixture()
  try {
    const results = await runAdapters({ cwd: root, files: [path.join(root, 'b.ts')], opts, runFile: stubRunFile })
    const tsc = results.find((item) => item.id === 'tsc')
    assert.equal(tsc.available, false)
    assert.match(tsc.reason, /tsconfig/)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})
