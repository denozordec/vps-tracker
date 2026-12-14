import { describe, expect, it, vi } from 'vitest'

import { fetchPlanCatalog, inferPlanPeriod, normalizePlanPeriod } from './operations.js'
import { userApiRequest } from './client.js'

vi.mock('./client.js', () => ({ userApiRequest: vi.fn() }))

it('читает группы и планы однократно, сохраняя ставки недоступных к заказу VPS', async () => {
  const request = vi.mocked(userApiRequest)
  request.mockResolvedValueOnce([{ id: 1, name: 'Group' }, { id: 2, name: 'Old', active: false }])
    .mockResolvedValueOnce([{ id: 7, name: 'Plan', cost: '1,55', period: 'day' }])
    .mockResolvedValueOnce([{ id: 7, name: 'Old plan', cost: 5 }])
  const { items, index } = await fetchPlanCatalog('https://api.test/v1', 'test', 'USD', true, 'macloud')
  expect(request).toHaveBeenCalledTimes(3)
  expect(items).toHaveLength(1)
  expect(items[0]?.price).toContain('1.55')
  expect(index.get('1:7')?.period).toBe('day')
  expect(index.get('2:7')?.period).toBe('month')
  expect(index.get('2:7')?.name).toBe('Old plan')
})

describe('normalizePlanPeriod', () => {
  it('detects day and month from period and period_name', () => {
    expect(normalizePlanPeriod('day')).toBe('day')
    expect(normalizePlanPeriod('month')).toBe('month')
    expect(normalizePlanPeriod(undefined, 'день')).toBe('day')
    expect(normalizePlanPeriod(undefined, 'месяц')).toBe('month')
  })

  it('returns null when period is unknown', () => {
    expect(normalizePlanPeriod()).toBeNull()
    expect(normalizePlanPeriod('', '')).toBeNull()
  })
})

describe('inferPlanPeriod', () => {
  it('defaults macloud to month when plan has no period', () => {
    expect(inferPlanPeriod({ id: 1, name: 'x', cost: 150 }, 'macloud')).toBe('month')
  })

  it('defaults vdsina to day when plan has no period', () => {
    expect(inferPlanPeriod({ id: 1, name: 'x', cost: 2.1 }, 'vdsina')).toBe('day')
  })

  it('respects explicit plan period over apiType default', () => {
    expect(
      inferPlanPeriod({ id: 1, name: 'x', cost: 2.1, period: 'day' }, 'macloud'),
    ).toBe('day')
  })

  it('uses account billingMode when plan period is missing', () => {
    expect(inferPlanPeriod({ id: 1, name: 'x', cost: 90 }, 'vdsina', 'monthly')).toBe('month')
  })
})
