import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot } from '@/types/entities'
import { buildRenewalSchedule, RenewalCalendar } from './renewal-calendar'

it('группирует активные VPS по местной дате и учитывает просрочку и последний день периода', () => {
  const data: DataSnapshot = snapshotFixture()
  const template = data.vps[0]
  data.vps = ['2027-01-03', '2026-12-26', '2026-12-27', '2027-01-03', '2027-01-04', '2026-12-28'].map(
    (paidUntil, i) => ({ ...template, paidUntil, id: String(i), monthlyRate: 500, status: i === 5 ? 'paused' : 'active' }),
  )
  const today = new Date(2026, 11, 27, 21)
  const week = buildRenewalSchedule(data, null, today, 7)
  expect(week.groups.map(g => [g.days, g.tone, g.rows.length])).toEqual([
    [-1, 'overdue', 1], [0, 'soon', 1], [7, 'soon', 2],
  ])
  expect(week).toMatchObject({ count: 4, overdue: 1, total: 2000 })
  expect(buildRenewalSchedule(data, null, today, 30).groups.at(-1)?.tone).toBe('later')
  const html = renderToStaticMarkup(<RenewalCalendar schedule={week} />)
  expect(html).toContain('декабрь 2026')
  expect(html).toContain('январь 2027')
  expect(html).toContain('3 января 2027 г., 2 VPS')
  expect(html).not.toContain('<button')
})

it('считает общий остаток дней по аккаунту и цену за месяц из тех же ставок, что в списке', () => {
  const data: DataSnapshot = snapshotFixture()
  data.vps = data.vps.filter(v => v.tariffType === 'daily')
  const account = data.providerAccounts.find(a => a.id === data.vps[0].providerAccountId)!
  account.balanceUpdatedAt = '2026-12-01'
  account.balanceApi = 1030
  const today = new Date(2026, 11, 1)
  const plan = buildRenewalSchedule(data, null, today, 90)
  expect(plan.groups).toHaveLength(1)
  expect(plan.groups[0].days).toBe(10)
  expect(plan.groups[0].rows.map(r => r.cost)).toEqual([1080, 570, 1440])
  expect(plan.total).toBe(3090)
  data.vps.forEach(v => { v.currency = 'USD' })
  account.currency = 'USD'
  const mismatch = buildRenewalSchedule(data, null, today, 90)
  expect(mismatch.rows).toHaveLength(0)
  expect(mismatch.undated).toHaveLength(3)
  account.balanceCurrency = 'USD'
  expect(buildRenewalSchedule(data, null, today, 90).total).toBeNaN()
})
