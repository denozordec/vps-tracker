import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { dashboardTotals, roundMoney } from '@cfdm/shared/utils/billing'
import { ledgerBalances } from '@cfdm/shared/utils/paid-until'
import cases from '../../../../packages/shared/test/finance-parity.json'
import { snapshotFixture } from '@/test/snapshot'
import { useFinanceDay } from '@/queries/finance'
import type { BalanceLedgerRow, DataSnapshot, Payment } from '@/types/entities'
import { aggregateDashboardExpensesByMonthYear, availableExpenseYears, transactionAmounts } from './chart-analytics'
import { financeCsv } from './finance-csv'
import { buildRenewalSchedule, renewalCsvRows } from './finance-renewals'
import { financeReport, financeReportRows } from './finance-reports'

const today = new Date(cases.today + 'T23:59:59')
const { server, expected, fleet } = cases

function fixture(): DataSnapshot {
  const data = snapshotFixture()
  data.providers = [{ ...data.providers[0], id: server.providerId }]
  data.providerAccounts = [{ id: server.providerAccountId, providerId: server.providerId, name: 'Test', currency: 'RUB' }]
  data.vps = [{ ...data.vps[0], ...server, tariffType: 'daily', paidUntil: undefined }]
  data.payments = structuredClone(cases.payments) as Payment[]
  data.balanceLedger = structuredClone(cases.ledger) as BalanceLedgerRow[]
  return data
}

function expenses(data: DataSnapshot, day: Date, money = transactionAmounts(data, null)) {
  const chart = aggregateDashboardExpensesByMonthYear(data.payments, data.balanceLedger,
    data.vps, data.providers, day.getFullYear(), data.settings, null, money.transactionValue, day)
  const report = financeReport(data, money, data.vps, false, '3m', day)
  return { chart, report, rows: financeReportRows(report.operations, 'RUB') }
}

it('график, отчёт и CSV учитывают одно списание, включая привязку к VPS только у движения', () => {
  const data = fixture()
  const { chart, report, rows } = expenses(data, today)
  expect(chart.rows[11].amount, 'Расход декабря на графике').toBe(expected.december)
  expect(report.current.total, 'Сумма отчёта').toBe(expected.december)
  expect(report.projects).toMatchObject([{ key: data.vps[0].projectId, expense: expected.december }])
  expect(rows.filter(row => row.Расход === 'Да')).toMatchObject([
    { ID: 'charge', VPS: data.vps[0].ip, 'Сумма в RUB': expected.december },
  ])
  expect(financeCsv(rows)).toContain('"charge"')
  expect(data.payments).toEqual(cases.payments)
  expect(data.balanceLedger).toEqual(cases.ledger)
  expect(availableExpenseYears(data.payments, data.balanceLedger, today)).toEqual([2026])

  const end = expenses(data, new Date(2026, 11, 31))
  expect(end.chart.rows[11].amount).toBe(expected.december31)
  expect(end.report.trend[2].amount).toBe(expected.december31)
  const next = expenses(data, new Date(2027, 0, 1))
  expect(next.chart.rows[0].amount).toBe(expected.january)
  expect(next.report.trend.map(row => row.amount)).toEqual([null, expected.december31, expected.january])
  data.payments = data.payments.slice(1)
  data.balanceLedger = data.balanceLedger.slice(1)
  const before = expenses(data, today)
  expect(before.chart.mode).toBe('estimate')
  expect(before.report.current.total).toBe(0)
  expect(expenses(data, new Date(2026, 11, 31)).chart.mode).toBe('actual')
})

it('разные ID, аккаунты и направления остаются разными операциями', () => {
  const data = fixture()
  const mirror = data.balanceLedger[0]
  for (const change of [{ id: 'other' }, { providerAccountId: 'other' }]) {
    data.balanceLedger = [{ ...mirror, ...change }]
    const { chart, report } = expenses(data, today)
    expect(chart.rows[11].amount).toBe(240)
    expect(report.current.total).toBe(240)
  }
  data.balanceLedger = [{ ...mirror, direction: 'credit' }]
  expect(expenses(data, today).report.operations).toHaveLength(2)
  expect(expenses(data, today).chart.rows[11].amount).toBe(120)
  data.payments = [{ ...data.payments[0], type: 'topup' }]
  data.balanceLedger = [mirror]
  expect(expenses(data, today).report.current.total).toBe(120)
})

it('обновляет факт на открытой вкладке в полночь и при возврате из фона', () => {
  const data = fixture()
  function ExpenseTotal() {
    const day = new Date(useFinanceDay() + 'T00:00:00')
    return String(expenses(data, day).chart.rows[day.getMonth()].amount)
  }
  const host = document.createElement('div')
  const root = createRoot(host)
  vi.useFakeTimers({ now: new Date(2026, 11, 30, 23, 59, 59) })
  try {
    flushSync(() => root.render(createElement(ExpenseTotal)))
    expect(host.textContent).toBe(String(expected.december))
    flushSync(() => vi.advanceTimersByTime(30_000))
    expect(host.textContent).toBe(String(expected.december31))
    vi.setSystemTime(new Date(2027, 0, 1))
    flushSync(() => window.dispatchEvent(new Event('focus')))
    expect(host.textContent).toBe(String(expected.january))
  } finally {
    root.unmount()
    vi.useRealTimers()
  }
})

it('сверяет календарь и CSV по остатку журнала, нулю API, отсутствию курса и общему курсу', () => {
  const data = fixture()
  expect(ledgerBalances(data.providerAccounts, data.balanceLedger, today).get(server.providerAccountId)).toBe(expected.ledger)
  const plan = buildRenewalSchedule(data, null, today, 30)
  expect(renewalCsvRows(plan, 'RUB')).toMatchObject([{ 'Срок': expected.expiry, 'Дней до срока': expected.days }])
  const account = data.providerAccounts[0]
  account.balanceApi = 0
  account.balanceCurrency = 'USD'
  expect(buildRenewalSchedule(data, null, today, 30).rows[0].days).toBe(0)
  account.balanceApi = cases.balanceUsd
  expect(buildRenewalSchedule(data, null, today, 30).undated).toHaveLength(1)
  const converted = buildRenewalSchedule(data, cases.rates, today, 30)
  expect(converted.rows.map(r => r.vps.id)).toEqual(expected.ids)
  expect(renewalCsvRows(converted, 'RUB')).toMatchObject([{ 'Срок': expected.expiry, 'Дней до срока': expected.days }])
})

it('платёжный срок на общем аккаунте учитывает оба проекта и остаток на дату оценки', () => {
  const data = fixture()
  Object.assign(data.providerAccounts[0], { balanceApi: 1000, balanceUpdatedAt: '2026-12-23' })
  data.vps = [
    { ...data.vps[0], dailyRate: 20, projectId: 'p1' },
    { ...data.vps[0], dailyRate: 10, id: 'v-2', projectId: 'p2' },
  ]
  const estimates = new Map([[server.providerAccountId, { amount: 910, currency: 'RUB' }]])
  const selected = buildRenewalSchedule(data, null, today, 60, { projectId: 'p1' }, estimates)
  expect(renewalCsvRows(selected, 'RUB')).toMatchObject([{ 'ID VPS': 'v-1', 'Дней до срока': 30, Срок: '2027-01-25' }])
  estimates.set(server.providerAccountId, { amount: 940, currency: 'RUB' })
  expect(buildRenewalSchedule(data, null, today, 60, {}, estimates).rows.map(r => r.days)).toEqual([31, 31])
})

it('сохраняет дробные копейки в CSV и округляет общую стоимость только после сложения', () => {
  const data = fixture()
  data.providers[0].usdRate = fleet.usdRate
  data.vps = Array.from({ length: fleet.count }, (_, i) => ({
    ...data.vps[0], id: String(i), currency: 'USD', monthlyRate: fleet.monthlyRate, dailyRate: null,
    paidUntil: expected.expiry, tariffType: 'monthly' as const,
  }))
  const plan = buildRenewalSchedule(data, null, today, 30)
  expect(dashboardTotals(data, null).monthlyBurnEstimate, 'Сумма дашборда').toBe(expected.fleetTotal)
  expect(plan.total, 'Сумма календаря').toBe(expected.fleetTotal)
  expect(plan.amounts.soon).toBe(expected.fleetTotal)
  const csv = financeCsv(renewalCsvRows(plan, 'RUB'))
  const values = csv.split('\r\n').slice(1).map(line => Number(line.split(';').at(-1)?.replace(',', '.')))
  expect(values).toHaveLength(100)
  expect(roundMoney(values.reduce((sum, value) => sum + value, 0)), 'Сумма строк CSV').toBe(expected.fleetTotal)
  data.vps[0].paidUntil = '2027-01-10'
  Object.assign(data.vps[1], { tariffType: 'daily', dailyRate: 1 / 30 })
  const grouped = buildRenewalSchedule(data, null, today, 30)
  expect(grouped.amounts.later).toBe(90.01)
  expect(grouped.total).toBe(expected.fleetTotal)
  expect(roundMoney(-1.005)).toBe(-1.01)
})

it('отличает исторический курс от текущего и показывает пробел при смене базы', () => {
  const data = fixture()
  data.payments = [{ ...data.payments[0], currency: 'USD', amount: 10, fxBase: 'RUB', fxRate: 90,
    fxDate: '2026-12-24', fxSource: 'provider' }]
  data.balanceLedger = []
  data.providers[0].usdRate = 100
  const current = expenses(data, today)
  expect(current.chart.rows[11].amount).toBe(1000)
  expect(current.rows[0]).toMatchObject({ 'Расчёт курса': 'Текущий', Курс: 100, 'Сумма в RUB': 1000 })
  const historical = () => expenses(data, today, transactionAmounts(data, null, 'historical'))
  expect(historical().report.current.total).toBe(900)
  data.providers[0].usdRate = 110
  expect(historical().chart.rows[11].amount).toBe(900)
  expect(historical().rows[0]).toMatchObject({ 'Расчёт курса': 'На дату операции', Курс: 90, 'Сумма в RUB': 900 })
  data.payments[0].fxBase = 'EUR'
  expect(historical().report.current.missing).toEqual(['USD'])
  data.payments[0].currency = ''
  data.payments[0].fxBase = 'RUB'
  expect(historical().rows[0].Валюта).toBe('XXX')
  expect(historical().report.current.total).toBe(900)
  data.payments[0].fxRate = null
  expect(historical().rows[0].Курс).toBe('Нет курса')
})

it('различает явный ноль, отсутствие ставки и неизвестную валюту в календаре и CSV', () => {
  const data = fixture()
  const vps = data.vps[0]
  Object.assign(vps, { tariffType: 'monthly', monthlyRate: 0, dailyRate: null, paidUntil: expected.expiry })
  expect(dashboardTotals(data, null).monthlyBurnEstimate).toBe(0)
  expect(buildRenewalSchedule(data, null, today, 30).total).toBe(0)
  data.providers[0].baseCurrency = ''
  data.vps.push({ ...vps, id: 'no-rate', monthlyRate: null }, { ...vps, id: 'no-currency', monthlyRate: 50, currency: '' })
  const plan = buildRenewalSchedule(data, null, today, 30)
  expect(plan.total).toBeNaN()
  expect(plan.rows.map(r => r.missing)).toEqual([undefined, 'rate', 'currency'])
  expect(renewalCsvRows(plan, 'RUB')).toMatchObject([
    { Ставка: 0, 'Прогноз за месяц в RUB': 0 },
    { Ставка: '', 'Прогноз за месяц в RUB': '' },
    { Ставка: 50, 'Валюта тарифа': '', 'Прогноз за месяц в RUB': '' },
  ])
})
