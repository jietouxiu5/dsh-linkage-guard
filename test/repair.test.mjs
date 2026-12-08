import test from 'node:test'
import assert from 'node:assert/strict'
import { computeRepair } from '../index.js'

test('检查失败时进入修复状态并累计轮次', () => {
  const first = computeRepair(null, ['same-spots'], 3)
  assert.ok(first !== null)
  assert.equal(first.rounds, 1)
  assert.equal(first.exceeded, false)
  assert.deepEqual(first.failedItems, ['same-spots'])

  const second = computeRepair(first, ['docs'], 3)
  assert.equal(second.rounds, 2)
  assert.equal(second.exceeded, false)
})

test('达到修复上限后标记 exceeded', () => {
  let repair = null
  for (let i = 0; i < 4; i += 1) repair = computeRepair(repair, ['docs'], 3)
  assert.equal(repair.rounds, 4)
  assert.equal(repair.exceeded, true)
})

test('检查通过时返回 null，清空修复状态', () => {
  assert.equal(computeRepair({ rounds: 2, failedItems: ['docs'], nudges: 1 }, [], 3), null)
})
