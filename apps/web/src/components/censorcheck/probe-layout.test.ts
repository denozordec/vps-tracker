import { expect, it } from 'vitest'
import { historyPeriod } from './probe-layout'

it('показывает период истории по датам проверок без привязки к сортировке', () => {
  const first = { createdAt: '2026-12-01T04:30:00Z' }
  const last = { createdAt: '2026-12-14T04:30:00Z' }
  const invalid = { createdAt: '' }
  expect(historyPeriod([])).toBeNull()
  expect(historyPeriod([invalid])).toBeNull()
  const range = historyPeriod([first, last])
  expect(range).not.toBe(historyPeriod([last]))
  expect(historyPeriod([last, invalid, first])).toBe(range)
})
