import { expect, it } from 'vitest'
import { dashboardTotals, vpsTariffComparableDailyRate } from '@cfdm/shared/utils/billing'
import { estimatedBalances } from '@cfdm/shared/utils/estimated-balance'
import { expenseForecast } from '@cfdm/shared/utils/forecast'
import { reconcileCosts } from '@cfdm/shared/utils/reconciliation'
import { calendarDate } from '@cfdm/shared/utils/paid-until'
import fixture from '../../../../packages/shared/test/runway.json'
import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot, Vps } from '@/types/entities'
import { budgetCsvRows, budgetGroups, budgetTotals, planningSelection } from './finance-planning'
import { buildRenewalSchedule, renewalCsvRows } from './finance-renewals'

const now = new Date(fixture.now)
const seed = snapshotFixture()
const server: Vps = { ...seed.vps[0], id: 'v', tariffType: 'daily', status: 'active', dailyRate: 30, monthlyRate: null,
  currency: 'RUB', paidUntil: undefined, createdAt: '2026-12-01', providerAccountId: 'a', providerId: 'p' }
const data: DataSnapshot = { ...seed, vps: [server], providers: [{ ...seed.providers[0], id: 'p', baseCurrency: 'RUB' }],
  providerAccounts: [{ id: 'a', providerId: 'p', name: 'Аккаунт', currency: 'RUB', balanceApi: 90, balanceUpdatedAt: fixture.snapshot }],
  payments: [], balanceLedger: [] }

it.each(fixture.cases)('срок оплаты в календаре и CSV — $name', test => {
  const snapshot = structuredClone(data)
  snapshot.vps = Array.from({ length: test.servers }, (_, id) => ({ ...server, id: 'v' + id }))
  snapshot.balanceLedger = fixture.rows.slice(0, test.rows).map(row => ({
    ...row, type: 'manual', direction: row.direction === 'credit' ? 'credit' : 'debit', currency: 'RUB', providerAccountId: 'a',
  }))
  if (test.amount === 0) Object.assign(snapshot.providerAccounts[0], { balanceApi: 0, balanceUpdatedAt: fixture.now })
  const history = snapshot.vps.map(v => ({ ...v, vpsId: v.id, effectiveFrom: test.amount === null ? '2026-12-26' : '2026-12-01',
    source: 'manual', billingState: 'paid' as const }))
  const balances = estimatedBalances(snapshot, null, history, now)
  expect(balances.get('a')?.amount).toBe(test.amount)
  const calendar = buildRenewalSchedule(snapshot, null, now, 30, {}, balances)
  const csv = renewalCsvRows(calendar, 'RUB')
  expect(csv).toHaveLength(test.days == null ? 0 : test.servers)
  for (const row of csv) expect(row).toMatchObject({ Срок: test.expiry, 'Дней до срока': test.days })
})

it.each(['daily', 'monthly'] as const)('бесплатный %s с устаревшей ставкой не влияет на срок или бюджет', tariffType => {
  const free = { ...server, id: 'free', tariffType, dailyRate: tariffType === 'daily' ? 0 : 30,
    monthlyRate: tariffType === 'monthly' ? 0 : 300 }
  expect(vpsTariffComparableDailyRate(free)).toBe(0)
  for (const vps of [[server, free], [free, server], [free]]) {
    const snapshot = { ...data, vps, providerAccounts: [{ ...data.providerAccounts[0], balanceUpdatedAt: fixture.now }] }
    const totals = dashboardTotals(snapshot, null)
    expect(totals.monthlyBurnEstimate).toBe(vps.length === 2 ? 900 : 0)
    expect(totals.pricedVpsCount).toBe(vps.length)
    const balances = estimatedBalances(snapshot, null, [], now)
    const calendar = buildRenewalSchedule(snapshot, null, now, 30, {}, balances)
    expect(calendar.rows.map(row => row.days)).toEqual(vps.length === 2 ? [3] : [])
    const report = expenseForecast(snapshot, null, balances, [], now, 30, now)
    expect(budgetTotals(report.rows).cost).toBe(totals.monthlyBurnEstimate)
    const csv = budgetCsvRows(report, report.rows, planningSelection(snapshot, {}), report.coverage, 'RUB')
    expect(csv.find(row => row['ID VPS'] === 'free')).toMatchObject({
      'Стоимость услуг': 0, 'К оплате': 0, 'К пополнению': 0, 'Оценка за 30 дней': 0,
    })
  }
})

it('расходует остаток журнала один раз, исключает чужие и будущие операции, переходит на нулевой API', () => {
  const snapshot = structuredClone(data)
  const account = snapshot.providerAccounts[0]
  account.balanceApi = null
  const credit = { id: 'posted', date: '2026-12-26T09:00:00', providerAccountId: 'a', amount: 90, currency: 'RUB',
    type: 'manual' as const, direction: 'credit' as const }
  snapshot.balanceLedger = [credit, { ...credit, id: 'late', date: '2026-12-26T13:00:00' },
    { ...credit, id: 'other', providerAccountId: 'other' }]
  const budget = () => expenseForecast(snapshot, null, estimatedBalances(snapshot, null, [], now), [], now, 30, now)
  const report = budget()
  const selected = planningSelection(snapshot, {})
  expect(budgetTotals(report.rows)).toMatchObject({ due: 900, topUp: 810 })
  expect(budgetGroups(report.rows, selected, 'account')[0]).toMatchObject({ sources: 'Журнал · 2026-12-26', topUp: 810 })
  expect(budgetCsvRows(report, report.rows, selected, report.coverage, 'RUB')[0]).toMatchObject({
    'Источник остатка': 'Журнал', 'Дата остатка': '2026-12-26', 'К пополнению': 810,
  })
  snapshot.vps.push({ ...server, id: 'v2', projectId: 'p2' })
  expect(budget().rows.map(row => row.topUp)).toEqual([855, 855])
  snapshot.vps.pop()
  account.currency = ''
  snapshot.balanceLedger.push({ ...credit, id: 'usd', currency: 'USD' })
  expect(budget().rows[0]).toMatchObject({ topUp: null, balanceReason: 'Не определена валюта журнала' })
  Object.assign(account, { balanceApi: 0, balanceUpdatedAt: fixture.now, currency: 'RUB' })
  expect(budget().rows[0]).toMatchObject({ topUp: 900, balance: { source: 'api', amount: 0 } })
})

it.each([['free', 60], ['paid', 90], ['unknown', null], [null, null]] as const)(
  'сверка и остаток одинаково учитывают паузу с условиями %s', (billingState, expected) => {
    const snapshot = structuredClone(data)
    snapshot.providerAccounts[0].balanceUpdatedAt = '2026-12-21'
    snapshot.vps[0].createdAt = '2026-12-23'
    snapshot.vps[0].status = 'paused'
    const tariff = { ...server, source: 'manual', vpsId: 'v', billingState: 'paid' as const }
    const history = [
      { ...tariff, effectiveFrom: '2026-12-21' },
      { ...tariff, effectiveFrom: '2026-12-24', billingState },
      { ...tariff, effectiveFrom: '2026-12-25' },
      { ...tariff, effectiveFrom: '2026-12-26', billingState: 'unknown' as const },
    ]
    snapshot.balanceLedger = [{ id: 'posted', providerAccountId: 'a', date: '2026-12-24', amount: 5, currency: 'RUB',
      vpsId: 'v', type: 'manual', direction: 'debit' }]
    const row = reconcileCosts(snapshot, null, history, calendarDate('2026-12-21')!, calendarDate('2026-12-25')!, now).rows[0]
    expect(row).toMatchObject({ expected, actual: 5 })
    expect(estimatedBalances(snapshot, null, history, now).get('a')?.amount).toBe(expected == null ? null : 85 - expected)
    if (expected == null) expect(row).toMatchObject({ limitations: ['Неизвестны условия начисления'], difference: null, percent: null })
  })
