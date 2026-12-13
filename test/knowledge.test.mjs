import test from 'node:test'
import assert from 'node:assert/strict'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { indexCheck } from '../index.js'

async function makeFixture() {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'lg-knowledge-'))
  const home = path.join(root, 'home')
  const neuralVault = path.join(root, 'NeuralNetwork', 'data', 'vault', '记忆', 'DSH')
  const neuralDb = path.join(root, 'NeuralNetwork', 'data', 'index')
  await fsp.mkdir(home, { recursive: true })
  await fsp.mkdir(neuralVault, { recursive: true })
  await fsp.mkdir(neuralDb, { recursive: true })
  await fsp.writeFile(path.join(neuralVault, '新库笔记.md'), '# 新库\n')
  await fsp.writeFile(path.join(neuralDb, 'brain.db'), 'db')
  return { root, home }
}

test('新神经网络库', async () => {
  const { root, home } = await makeFixture()
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const result = await indexCheck(path.join(root, 'cwd'), {})
    assert.equal(result.kind, 'knowledge')
    assert.equal(result.root, 'NeuralNetwork')
    assert.match(result.newestFile, /新库笔记\.md$/)
    assert.equal(result.vaultFiles, 1)
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('只有旧 Knowledge 库时不再回退，改扫构建产物', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'lg-knowledge-legacy-'))
  const home = path.join(root, 'home')
  const cwd = path.join(root, 'cwd')
  const legacyVault = path.join(root, 'Knowledge', 'vault')
  const legacyDb = path.join(root, 'Knowledge', '.index')
  await fsp.mkdir(home, { recursive: true })
  await fsp.mkdir(cwd, { recursive: true })
  await fsp.mkdir(legacyVault, { recursive: true })
  await fsp.mkdir(legacyDb, { recursive: true })
  await fsp.writeFile(path.join(legacyVault, '旧库笔记.md'), '# 旧库\n')
  await fsp.writeFile(path.join(legacyDb, 'memory.db'), 'db')
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const result = await indexCheck(cwd, {})
    assert.equal(result.kind, 'generic')
    assert.deepEqual(result.artifacts, [])
    assert.deepEqual(result.locks, [])
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fsp.rm(root, { recursive: true, force: true })
  }
})

test('新库和旧库都不存在时回退到构建产物与锁文件', async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'lg-knowledge-empty-'))
  const home = path.join(root, 'home')
  const cwd = path.join(root, 'cwd')
  await fsp.mkdir(home, { recursive: true })
  await fsp.mkdir(cwd, { recursive: true })
  const previous = process.env.DSH_HOME
  process.env.DSH_HOME = home
  try {
    const result = await indexCheck(cwd, {})
    assert.equal(result.kind, 'generic')
    assert.deepEqual(result.artifacts, [])
    assert.deepEqual(result.locks, [])
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await fsp.rm(root, { recursive: true, force: true })
  }
})
