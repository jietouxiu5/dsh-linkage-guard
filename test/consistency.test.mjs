import test from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { scanConsistency } from '../lib/consistency.js'

test('一致性规则能查禁止词和缺少必需词', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'lg-consistency-'))
  await fsp.mkdir(path.join(root, 'docs'), { recursive: true })
  await fsp.writeFile(path.join(root, 'docs', 'a.md'), '# A\n旧接口\n', 'utf8')
  await fsp.writeFile(path.join(root, 'docs', 'b.md'), '# B\n新接口\n', 'utf8')
  try {
    const [bad] = await scanConsistency(root, [{
      id: 'contract',
      label: '接口命名',
      roots: ['docs'],
      extensions: ['.md'],
      forbid: ['旧接口'],
      require: ['新接口', '不存在的词'],
    }], { scanLimit: 100, scanMaxBytes: 1024 * 1024 })
    assert.equal(bad.ok, false)
    assert.equal(bad.checked, 2)
    assert.ok(bad.violations.some((item) => item.kind === 'forbid' && item.token === '旧接口'))
    assert.ok(bad.violations.some((item) => item.kind === 'require' && item.token === '不存在的词'))
    assert.ok(!bad.violations.some((item) => item.kind === 'require' && item.token === '新接口'))
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('一致性规则通过时不报错', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'lg-consistency-ok-'))
  await fsp.writeFile(path.join(root, 'rules.md'), '# 规则\n新接口\n', 'utf8')
  try {
    const [result] = await scanConsistency(root, [{
      id: 'contract',
      roots: ['rules.md'],
      extensions: ['.md'],
      forbid: ['旧接口'],
      require: ['新接口'],
    }], { scanLimit: 100, scanMaxBytes: 1024 * 1024 })
    assert.equal(result.ok, true)
    assert.equal(result.checked, 1)
    assert.equal(result.violations.length, 0)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
})
