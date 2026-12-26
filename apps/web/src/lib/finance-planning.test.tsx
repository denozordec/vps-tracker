import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { FinancialPlan } from '@cfdm/shared/contracts/financial-plan'
import { vpsTariffComparableDailyRate, vpsTariffMonthlyBurn } from '@cfdm/shared/utils/billing'
import { vpsCoverage } from '@cfdm/shared/utils/coverage'
import { estimatedBalances } from '@cfdm/shared/utils/estimated-balance'
import { expenseForecast, forecastHorizons } from '@cfdm/shared/utils/forecast'
import { calendarDate, localDateKey, paidUntilDates } from '@cfdm/shared/utils/paid-until'
import { calendarCost, calendarMonth, shiftDay, type TariffChange } from '@cfdm/shared/utils/planning'
import { costVariance, reconcileCosts } from '@cfdm/shared/utils/reconciliation'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { reconciliationQueryOptions } from '@/queries/planning'
import { CostReconciliation } from '@/components/domain/cost-reconciliation'
import { BudgetReport } from '@/components/domain/planning-reports'
import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot, Payment, Vps } from '@/types/entities'
import { budgetCsvRows, budgetGroups, budgetTotals, planningSelection } from './finance-planning'

const fixture = snapshotFixture()
const provider = { ...fixture.providers[0], id: 'h', baseCurrency: 'RUB' }
const account = { ...fixture.providerAccounts[0], id: 'a', providerId: 'h', balanceUpdatedAt: '2025-01-01', balanceApi: 120 }
const daily: Vps = { ...fixture.vps[0], id: 'v', providerId: 'h', providerAccountId: 'a', currency: 'RUB', tariffType: 'daily',
  createdAt: '2024-01-01', dailyRate: 10, monthlyRate: null, paidUntil: undefined }
const monthly: Vps = { ...daily, id: 'm', monthlyRate: 310, tariffType: 'monthly', dailyRate: null, paidUntil: '2025-01-31' }
const data: DataSnapshot = { ...fixture, vps: [daily], providerAccounts: [account], providers: [provider], payments: [], balanceLedger: [] }
const jan = new Date(2025, 0, 1)
const payment: Payment = { id: 'p', type: 'daily_debit', amount: 350, date: '2025-01-02', currency: 'RUB', providerAccountId: 'a', vpsId: 'v' }
const history: TariffChange[] = [{ ...daily, source: 'manual', effectiveFrom: '2025-01-01', vpsId: 'v', billingState: 'paid' }]
const usd = { base: 'RUB', rates: { USD: 0.01 } }

describe('Календарные границы и сопоставимая оценка', () => {
  it.each([['2025-02-28', 280], ['2028-02-29', 290], ['2025-04-30', 300], ['2025-01-31', 310], ['2025-03-30', 310]])('%s', (date, cost) => {
    const { start, end } = calendarMonth(calendarDate(date)!)
    expect(calendarCost(daily, start, end)).toBe(cost)
    expect(calendarCost(monthly, start, end)).toBe(310)
    expect(vpsTariffMonthlyBurn(daily)).toBe(300)
    expect([monthly, daily].sort((a, b) => vpsTariffComparableDailyRate(a) - vpsTariffComparableDailyRate(b))).toEqual([daily, monthly])
  })

  it('учитывает каждую дату ровно раз в неполных месяцах и на границе года', () => {
    expect(calendarCost(monthly, new Date(2024, 11, 31), new Date(2025, 0, 3))).toBe(30)
    expect(calendarCost(monthly, new Date(2025, 0, 31), new Date(2025, 1, 15))).toBe(165)
    expect(calendarCost({ ...daily, dailyRate: null }, jan, shiftDay(jan, 1))).toBeNull()
  })
})

describe('Оценка остатка API', () => {
  const snapshot = { ...data, vps: [daily, { ...daily, id: 'v2', projectId: 'p2', dailyRate: 20 }],
    providerAccounts: [{ ...account, balanceApi: 1000 }] }
  const today = shiftDay(jan, 3)
  const sharedHistory = [...history, { ...history[0], vpsId: 'v2', dailyRate: 20 }]
  it('вычитает 90 за три полных дня на общем аккаунте и согласуется со сроком', () => {
    const estimates = estimatedBalances(snapshot, null, sharedHistory, today)
    expect(estimates.get('a')?.amount).toBe(910)
    expect(localDateKey(paidUntilDates({ ...snapshot, estimates, now: today }).get('v')!)).toBe('2025-02-03')
    expect(snapshot.providerAccounts[0].balanceApi).toBe(1000)
  })

  it('исключает будущие операции, замещает фактическими суточными списаниями расчётные и не удваивает зеркала', () => {
    const debit = { ...payment, amount: 10 }
    const credit: Payment = { ...payment, type: 'topup', amount: 50, id: 'credit' }
    const balances = estimatedBalances({ ...snapshot,
      payments: [debit, credit, { ...credit, id: 'future', date: '2025-01-05' }, { ...credit, id: 'later', date: '2025-01-04T22:00:00' }],
      balanceLedger: [{ ...debit, direction: 'debit' }, { ...credit, direction: 'credit' }],
    }, null, sharedHistory, today)
    expect(balances.get('a')?.amount).toBe(960)
  })

  it('сбрасывает отсчёт по новому снимку и различает нулевой и отсутствующий балансы при частичной синхронизации', () => {
    const estimates = estimatedBalances({ ...data, payments: [payment], providerAccounts: [
      { ...account, balanceApi: 0, balanceUpdatedAt: '2025-01-03' },
      { ...account, id: 'b', balanceApi: null },
      { ...account, id: 'c', balanceUpdatedAt: undefined },
    ] }, null, history, today)
    expect(estimates.get('a')?.amount).toBe(-10)
    expect(estimates.get('b')).toMatchObject({ amount: null, reason: 'Нет баланса API' })
    expect(estimates.get('c')).toMatchObject({ amount: null, reason: 'Нет даты обновления' })
  })

  it('берёт ставку каждого интервала и не подменяет недостающий курс', () => {
    const changes = [...history, { ...history[0], effectiveFrom: '2025-01-02', dailyRate: 0.15, currency: 'USD' }]
    expect(estimatedBalances(data, usd, changes, today).get('a')?.amount).toBe(80)
    expect(estimatedBalances(data, null, changes, today).get('a')).toMatchObject({ amount: null, reason: 'Нет курса' })
    expect(estimatedBalances(data, usd, changes.slice(1), today).get('a')?.amount).toBeNull()
  })
})

describe('Планирование и доля рассчитанных VPS', () => {
  it('показывает в бюджете срок, дефицит и календарную оценку рядом с сопоставимой стоимостью', async () => {
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
    await router.load()
    const html = renderToStaticMarkup(<RouterContextProvider router={router}>
      <BudgetReport data={data} today={jan} rates={null} currency="RUB" selected={planningSelection(data, {})}
        accounts={new Map()} controls={null} estimates={estimatedBalances(data, null, [], jan)} plans={[]} />
    </RouterContextProvider>)
    expect(html).toContain('365 дней')
    expect(html).toContain('180,00')
    expect(html).toContain('310,00')
    expect(html).toContain('300,00')
  })

  it('показывает точный горизонт и сумму, отделяя неподтверждённое пополнение', () => {
    const plan: FinancialPlan = { ...payment, kind: 'payment', type: 'provider_balance_topup', amount: 3000, status: 'planned', postedId: null }
    for (const days of forecastHorizons) {
      const report = expenseForecast(data, null, estimatedBalances(data, null, [], jan),
        [plan, { ...plan, id: 'cancelled', status: 'cancelled' }], jan, days, new Date(2028, 1, 1))
      expect(report.rows[0]).toMatchObject({ cost: days * 10, topUp: Math.max(0, days * 10 - 120), month: 290, comparable: 300 })
      expect(report.end).toEqual(shiftDay(jan, days))
      expect(report.planned).toEqual([plan])
    }
  })

  it('использует остаток один раз до фильтрации и не переносит избыток другого аккаунта', () => {
    const snapshot = { ...data, providerAccounts: [account, { ...account, id: 'b', balanceApi: 9000 }],
      vps: [daily, { ...daily, id: 'v2', dailyRate: 0.2, currency: 'USD', projectId: 'p2' }, { ...daily, id: 'v3', providerAccountId: 'b' }] }
    const report = expenseForecast(snapshot, usd, estimatedBalances(snapshot, usd, [], jan), [], jan, 30, jan)
    expect(report.rows.map(r => r.topUp)).toEqual([260, 520, 0])
    expect(budgetTotals(report.rows)).toMatchObject({ topUp: 780, cost: 1200 })
    const selection = planningSelection(snapshot, {})
    expect(budgetGroups(report.rows, selection, 'account').map(g => g.topUp)).toEqual([780, 0])
    expect(budgetGroups(report.rows, selection, 'project').map(g => g.topUp)).toEqual([260, 520])
    const selected = planningSelection(snapshot, { projectId: 'p2' })
    const scoped = snapshot.vps.filter(v => selected.has(v.id))
    const coverage = vpsCoverage({ ...snapshot, vps: scoped }, usd, true)
    expect(coverage).toMatchObject({ total: 1, included: 1, percent: 100 })
    expect(budgetCsvRows(report, [report.rows[1]], selected, coverage, 'RUB')[0]).toMatchObject({
      'Оценка за 30 дней': 600, 'Оценка за 2025-01': 620, 'К пополнению': 520, 'Покрытие, %': 100,
    })
  })

  it('отделяет стоимость услуг от предоплаты, переносит край месяца и исключает правую границу', () => {
    const snapshot = { ...data, vps: [monthly] }
    const balances = estimatedBalances(snapshot, null, [], jan)
    expect(expenseForecast(snapshot, null, balances, [], jan, 30, jan).rows[0]).toMatchObject({ cost: 300, due: 0, topUp: 0 })
    expect(expenseForecast(snapshot, null, balances, [], jan, 90, jan).rows[0]).toMatchObject({ due: 930, topUp: 810 })
  })

  it('сохраняет дробный курс до итогового округления в бюджете и выгрузке', () => {
    const snapshot = { ...data, providers: [{ ...provider, usdRate: 90.005 }],
      vps: Array.from({ length: 100 }, (_, id) => ({ ...monthly, id: String(id), currency: 'USD', monthlyRate: 1 })) }
    const report = expenseForecast(snapshot, null, estimatedBalances(snapshot, null, [], jan), [], jan, 30, jan)
    expect(budgetTotals(report.rows)).toMatchObject({ month: 9000.5, comparable: 9000.5 })
    expect(budgetCsvRows(report, report.rows, planningSelection(snapshot, {}), report.coverage, 'RUB')[0])
      .toMatchObject({ 'Оценка за 30 дней': 90.005, 'Оценка за 2025-01': 90.005 })
  })

  it('учитывает несколько причин одного пропуска и обновляет процент при появлении курса', () => {
    const vps: Vps[] = [daily, { ...daily, id: '2' }, { ...daily, id: '3' }, { ...daily, id: '4', currency: 'USD' },
      { ...daily, id: '5', status: 'archived' }]
    expect(vpsCoverage({ ...data, vps }, null)).toMatchObject({ total: 4, included: 3, percent: 75, missing: { fx: ['4'] }, partialAmount: 900 })
    expect(vpsCoverage({ ...data, vps }, usd)).toMatchObject({ percent: 100 })
    expect(vpsCoverage({ ...data, vps: [] }, null)).toMatchObject({ percent: null, partialAmount: null })
    expect(vpsCoverage({ ...data, vps: [{ ...daily, dailyRate: 0 }] }, null))
      .toMatchObject({ included: 1, percent: 100, partialAmount: 0 })
    expect(vpsCoverage({ ...data, providers: [], vps: [{ ...monthly, monthlyRate: null, currency: '', paidUntil: undefined }] }, null, true))
      .toMatchObject({ total: 1, included: 0, missing: { rate: ['m'], currency: ['m'], date: ['m'] } })
  })
})

describe('Сверка', () => {
  const end = shiftDay(jan, 29)
  it('считает отклонение без пополнений, дублей и неподтверждённой привязки', () => {
    const result = reconcileCosts({ ...data,
      payments: [payment, { ...payment, id: 'credit', type: 'topup' }],
      balanceLedger: [{ ...payment, direction: 'debit' }, { ...payment, direction: 'debit', id: 'other', vpsId: null }],
    }, null, history, jan, end, end)
    expect(result.rows[0]).toMatchObject({ expected: 300, actual: 350, difference: 50, percent: 16.67 })
    expect(result.rows[0].operations).toHaveLength(1)
    expect(result.unassigned).toHaveLength(1)
    expect(costVariance(0, 3)).toEqual({ difference: 3, percent: null })
    expect(reconcileCosts({ ...data, payments: [payment] }, null, [{ ...history[0], dailyRate: 0 }], jan, end, end)
      .rows[0]).toMatchObject({ expected: 0, actual: 350, difference: 350, percent: null })
  })

  it('разносит предоплату за несколько месяцев по явным датам и сохраняет историю тарифов', () => {
    const snapshot: DataSnapshot = { ...data, payments: [{ ...payment, date: '2024-12-01', type: 'direct_vps_payment',
      serviceFrom: '2024-12-01', serviceUntil: '2025-02-28', currency: 'USD', amount: 12, fxBase: 'RUB', fxRate: 90 }] }
    const changes = [...history, { ...history[0], effectiveFrom: '2025-01-11', dailyRate: 15 },
      { ...history[0], effectiveFrom: '2025-01-31', dailyRate: 99 }]
    expect(reconcileCosts(snapshot, usd, changes, jan, end, end).rows[0]).toMatchObject({ expected: 400, actual: 400, difference: 0 })
    expect(reconcileCosts(snapshot, usd, changes, jan, end, end, 'historical').rows[0]?.actual).toBe(360)
    expect(reconcileCosts(snapshot, null, changes, jan, end, end).rows[0]?.actual).toBeNull()
    expect(reconcileCosts(snapshot, usd, changes.slice(1), jan, end, end).rows[0]?.expected).toBeNull()
    const direct = { ...data, payments: [{ ...payment, type: 'direct_vps_payment' } as Payment] }
    expect(reconcileCosts(direct, usd, changes, jan, end, end).rows[0]).toMatchObject({ actual: 350, difference: null })
  })

  it('отображает итог сверки и ограничения в таблице', async () => {
    const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() })
    await router.load()
    vi.stubGlobal('localStorage', { getItem: () => null })
    const client = new QueryClient()
    const range = reconciliationQueryOptions(localDateKey(shiftDay(end, -29)), localDateKey(end))
    client.setQueryData(range.queryKey, { payments: [payment], balanceLedger: [], history })
    const html = renderToStaticMarkup(<QueryClientProvider client={client}><RouterContextProvider router={router}>
      <CostReconciliation data={data} today={end} rates={null}
        currency="RUB" selected={planningSelection(data, {})} accounts={new Map()} controls={null} />
    </RouterContextProvider></QueryClientProvider>)
    vi.unstubAllGlobals()
    expect(html).toContain('Сверка стоимости VPS')
    expect(html).toContain('+16,67')
    expect(html).toContain('Ставки и строки')
  })
})
