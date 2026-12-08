/**
 * 测试选择适配器。
 *
 * 有 vitest / jest 时，按改动文件找受影响的测试并给出建议命令；
 * 检测到框架但运行失败或超时，只报告不阻塞。没有测试框架时明确说不可用。
 *
 * 边界：
 * - 只检测本地安装的 vitest / jest（node_modules/.bin），不联网安装。
 * - vitest related 与 jest --findRelatedTests 的语义不同，输出里分别标注。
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

async function readPackage(cwd) {
  try {
    return JSON.parse(await fsp.readFile(path.join(cwd, 'package.json'), 'utf8'))
  } catch {
    return null
  }
}

function hasDep(pkg, name) {
  if (pkg === null) return false
  const deps = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) }
  return Object.prototype.hasOwnProperty.call(deps, name)
}

export const testsAdapter = {
  id: 'tests',
  label: '受影响测试',
  async detect({ cwd }) {
    const pkg = await readPackage(cwd)
    const vitest = hasDep(pkg, 'vitest') || (await exists(path.join(cwd, 'node_modules', 'vitest')))
    const jest = hasDep(pkg, 'jest') || (await exists(path.join(cwd, 'node_modules', 'jest')))
    if (!vitest && !jest) return { available: false, reason: '项目没有测试框架（vitest / jest 都没有）' }
    return { available: true, runner: vitest ? 'vitest' : 'jest' }
  },
  async run({ cwd, files, runner, opts, runFile }) {
    const rel = files
      .map((file) => path.relative(cwd, path.resolve(cwd, file)).split(path.sep).join('/'))
      .filter((file) => file !== '' && !file.startsWith('..'))
    if (rel.length === 0) return { candidates: [], notes: ['没有可传给测试框架的相对路径'] }

    const notes = []
    const candidates = []
    if (runner === 'vitest') {
      const bin = path.join(cwd, 'node_modules', 'vitest', 'vitest.mjs')
      if (!(await exists(bin))) return { candidates: [], notes: ['找到 vitest 依赖但找不到本地可执行文件，跳过'] }
      const result = await runFile(process.execPath, [bin, 'related', ...rel, '--run'], cwd, opts.testsTimeoutMs ?? 180000)
      const text = `${result.stdout}\n${result.stderr}`
      const testLines = text.split(/\r?\n/).filter((line) => /\.(test|spec)\.[a-z]+/i.test(line))
      for (const line of testLines.slice(0, 15)) {
        candidates.push({ file: line.trim().slice(0, 160), line: 0, symbol: 'vitest related', kind: 'test', self: false, snippet: line.trim().slice(0, 160) })
      }
      notes.push(`vitest related 退出码 ${result.ok ? 0 : 1}，识别到 ${testLines.length} 条测试输出`)
    } else {
      const bin = path.join(cwd, 'node_modules', 'jest', 'bin', 'jest.js')
      if (!(await exists(bin))) return { candidates: [], notes: ['找到 jest 依赖但找不到本地可执行文件，跳过'] }
      const result = await runFile(process.execPath, [bin, '--listTests', '--findRelatedTests', ...rel], cwd, opts.testsTimeoutMs ?? 180000)
      const tests = result.stdout.split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '')
      for (const file of tests.slice(0, 20)) {
        candidates.push({ file, line: 0, symbol: 'jest --findRelatedTests', kind: 'test', self: false, snippet: file })
      }
      notes.push(`jest --findRelatedTests 列出 ${tests.length} 个相关测试`)
    }
    return { candidates, notes }
  },
}
