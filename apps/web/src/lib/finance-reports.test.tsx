import { renderToStaticMarkup } from 'react-dom/server'
import { FinanceCoverage } from '@/components/domain/finance-coverage'
import { expect, it } from 'vitest'
import { MonthlyTrendChart, PaymentsPieChart, ReportComparison, ReportPie } from '@/components/domain/charts'
import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot, Payment } from '@/types/entities'
import { transactionAmounts } from './chart-analytics'
import { financeReport, financeReportRows } from './finance-reports'
import { formatCurrency, localDateKey } from './format'

const today = new Date(2026, 2, 15)

it('показывает в центре диаграммы точный общий итог, когда группы округлены отдельно', () => {
  const rows = [{ type:'daily_debit', amount:85.31 }, { type:'monthly_debit', amount:90.01 }]
  const html = renderToStaticMarkup(<ReportPie rows={rows} total={175.31} baseCurrency="RUB" description="3 месяца" />)
  expect(html).toContain(formatCurrency(175.31, 'RUB'))
  expect(html).not.toContain(formatCurrency(175.32, 'RUB'))
})

it('считает покрытие по выбранным активным VPS и не показывает 100% на пустом списке', () => {
  const data = snapshotFixture()
  const vps = data.vps.slice(0, 3)
  const render = () => renderToStaticMarkup(<FinanceCoverage snapshot={{ ...data, vps }} rates={null} />)
  expect(render()).toContain('3 из 3 VPS · 100%')
  vps.length = 0
  expect(render()).toContain('Нет активных VPS')
})

async function fixture() {
  const data: DataSnapshot = snapshotFixture()
  const vps = data.vps[0]
  const payment: Payment = {
    id: 'one', type: 'direct_vps_payment', date: '2026-03-15', amount: 10, currency: 'RUB',
    providerAccountId: vps.providerAccountId, vpsId: vps.id,
  }
  data.payments = [payment]
  data.balanceLedger = []
  return { data, payment }
}

it('после смены базы CSV сохраняет 1 USD и пересчитывает в 0,90 EUR в обоих режимах', async () => {
  const { data, payment } = await fixture()
  data.settings[0].baseCurrency = 'EUR'
  Object.assign(data.providers[0], { baseCurrency: 'RUB', usdRate: '90' })
  Object.assign(payment, { amount: 1, currency: 'USD', fxRate: 0.9, fxBase: 'EUR', fxDate: payment.date, fxSource: 'global' })
  const rates = { base: 'USD', rates: { RUB: 90, EUR: 0.9 } }
  for (const mode of ['current', 'historical'] as const) {
    const report = financeReport(data, transactionAmounts(data, rates, mode), data.vps, false, '3m', today)
    expect(financeReportRows(report.operations, 'EUR')).toMatchObject([
      { Сумма: 1, Валюта: 'USD', Курс: 0.9, 'Сумма в EUR': 0.9 },
    ])
  }
})

it('использует сохранённый курс в отчёте и CSV даже при изменении ставки хостера', async () => {
  const { data, payment } = await fixture()
  Object.assign(payment, { currency: 'USD', fxRate: 90, fxBase: 'RUB', fxDate: payment.date, fxSource: 'provider' })
  Object.assign(data.providers[0], { usdRate: '110' })
  const report = financeReport(data, transactionAmounts(data, null, 'historical'), data.vps, false, '3m', today)
  expect(report.current.total).toBe(900)
  expect(financeReportRows(report.operations, 'RUB')).toMatchObject([
    { Курс: 90, 'Расчёт курса': 'На дату операции', 'Сумма в RUB': 900 },
  ])
  expect(transactionAmounts(data, null).transactionValue(payment)).toBe(1100)
})

it('сравнивает равные части календарных периодов и исключает будущие операции', async () => {
  const { data, payment } = await fixture()
  data.payments = ['2025-10-01', '2025-11-30', '2025-12-15', '2025-12-16', '2026-01-01', '2026-02-28', '2026-03-15', '2026-03-16']
    .map(date => ({ ...payment, id: date, date, amount: date.startsWith('2026') ? 15 : 10 }))
  const report = financeReport(data, transactionAmounts(data, null), data.vps, false, '3m', today)
  expect(report.current.total).toBe(45)
  expect(report.previous?.total).toBe(30)
  expect(report.change).toBe(0.5)
  expect(report.trend[2]).toEqual({ month: '2026-03', priorMonth: '2025-12', amount: 15, prior: 10 })
  expect(report.operations).toHaveLength(3)
  const html = renderToStaticMarkup(<ReportComparison report={report} currency="RUB" projectOnly={false} />)
  expect(html).toContain(formatCurrency(45, 'RUB'))
  expect(html).toContain(formatCurrency(30, 'RUB'))
  expect(html).toContain('+50')
})

it('считает зеркальные записи один раз, отделяет пополнения и не приписывает списания аккаунта проекту', async () => {
  const { data, payment } = await fixture()
  const { providerAccountId, date, currency, amount } = payment
  const debit = { providerAccountId, date, currency, amount, id: 'charge', type: 'manual', direction: 'debit' as const }
  data.payments.push({ ...payment, id: debit.id, type: 'daily_debit', vpsId: null },
    { ...payment, id: 'deposit', type: 'topup', vpsId: null, amount: 100 })
  data.balanceLedger = [{ ...debit, vpsId: payment.vpsId }, { ...debit, id: 'deposit', amount: 100, direction: 'credit' }, { ...debit, id: 'separate' }]
  const money = transactionAmounts(data, null)
  const report = financeReport(data, money, data.vps, false, '3m', today)
  expect(report.current.total).toBe(30)
  expect(report.projects.map(p => p.expense)).toEqual([20, 10])
  expect(report.providers.map(p => p.expense)).toEqual([30])
  const pie = renderToStaticMarkup(<ReportPie rows={report.types} description="3 месяца" baseCurrency="RUB" expenses />)
  expect(pie).toContain('Списание с баланса')
  expect(pie).not.toContain('Пополнение')
  const rows = financeReportRows(report.operations, 'RUB')
  expect(rows).toHaveLength(4)
  expect(rows.filter(row => row.Расход === 'Нет')).toMatchObject([{ Сумма: 100 }])
  const selected = financeReport(data, money, [data.vps[0]], true, '3m', today)
  expect(selected.current.total).toBe(20)
  expect(selected.operations).toHaveLength(2)
  expect(selected.payments).toMatchObject([{ id: payment.id }, { id: debit.id, vpsId: payment.vpsId }])
  expect(data.payments[1].vpsId).toBeNull()
})

it('включает в проект и CSV только движения его VPS, сохраняя разбивку по проектам', async () => {
  const { data, payment } = await fixture()
  const first = data.vps[0]
  const second = data.vps.find(v => v.projectId !== first.projectId)!
  const debit = { ...payment, type: 'manual', direction: 'debit' as const, amount: 120 }
  data.payments = []
  data.balanceLedger = [
    debit,
    { ...debit, id: 'account', vpsId: null },
    { ...debit, id: 'other', providerAccountId: second.providerAccountId, vpsId: second.id, amount: 30 },
    { ...debit, id: 'credit', providerAccountId: second.providerAccountId, vpsId: second.id, direction: 'credit' },
  ]
  const money = transactionAmounts(data, null)
  const selected = financeReport(data, money, [first], true, '3m', today)
  expect(selected.current.total).toBe(120)
  expect(financeReportRows(selected.operations, 'RUB')).toMatchObject([
    { ID: debit.id, Журнал: 'Баланс', VPS: first.ip, Проект: first.project, Сумма: 120 },
  ])
  const other = financeReport(data, money, [second], true, '3m', today)
  expect(other.operations.map(entry => entry.row.id)).toEqual(['other', 'credit'])
  const both = financeReport(data, money, [first, second], true, '3m', today)
  expect(both.current.total).toBe(150)
  expect(both.projects).toMatchObject([{ key: first.projectId, expense: 120 }, { key: second.projectId, expense: 30 }])
})

it('отделяет ручные движения обоих направлений от платежей на обоих графиках', async () => {
  const { data, payment } = await fixture()
  const debit = { ...payment, type: 'manual', id: 'debit', direction: 'debit' as const, amount: 120 }
  data.balanceLedger = [debit, { ...debit, id: 'credit', direction: 'credit' }]
  data.payments = []
  const money = transactionAmounts(data, null)
  const props = { settings: data.settings, transactionValue: money.transactionValue, period: '3m' as const }
  const empty = financeReport(data, money, data.vps, false, '3m', today)
  expect(empty.current.total).toBe(120)
  expect(empty.payments).toEqual([])
  expect(renderToStaticMarkup(<PaymentsPieChart {...props} payments={empty.payments} />)).toContain('Нет данных о платежах')
  expect(renderToStaticMarkup(<MonthlyTrendChart {...props} payments={empty.payments} />)).toContain('Нет данных за выбранный период')
  data.payments = [payment]
  const mixed = financeReport(data, money, data.vps, false, '3m', today)
  expect(mixed.current.total).toBe(130)
  expect(mixed.payments).toEqual([payment])
  for (const Chart of [PaymentsPieChart, MonthlyTrendChart]) {
    const html = renderToStaticMarkup(<Chart {...props} payments={mixed.payments} />)
    expect(html).toContain(formatCurrency(10, 'RUB'))
    expect(html).not.toContain('manual')
  }
})

it('применяет курс хостера, сохраняет валюту при пропусках и не показывает ложное изменение', async () => {
  const { data, payment } = await fixture()
  data.providers.find(p => p.id === data.vps[0].providerId)!.eurRate = '95,5'
  payment.currency = 'EUR'
  data.payments.push({ ...payment, id: 'prior', date: '2025-12-01' })
  const money = transactionAmounts(data, null)
  const partial = financeReport(data, money, data.vps, false, '3m', today)
  expect(partial.current.total).toBe(955)
  expect(partial.change).toBeNull()
  expect(partial.trend[0].amount).toBeNull()
  payment.currency = 'GBP'
  const report = financeReport(data, money, data.vps, false, 'all', today)
  expect(report.previous).toBeNull()
  expect(report.current.missing).toEqual(['GBP'])
  expect(financeReportRows(report.operations, 'RUB')[0]).toMatchObject({ Валюта: 'GBP', Сумма: 10, 'Сумма в RUB': 'Нет курса' })
  const html = renderToStaticMarkup(<ReportComparison report={report} currency="RUB" projectOnly={false} />)
  expect(html).toContain('Нет курса')
  expect(html).not.toContain('NaN')
})

it('ограничивает сравнение последним днём короткого месяца', async () => {
  const { data } = await fixture()
  const report = financeReport(data, transactionAmounts(data, null), data.vps, false, '3m', new Date(2026, 4, 31))
  expect(localDateKey(report.previous!.end)).toBe('2026-02-28')
  expect(report.change).toBeNull()
})

it('не рисует расходы из пополнений, недействительных дат и старых операций за пределами графика', async () => {
  const { data, payment } = await fixture()
  data.payments = [{ ...payment, date: '2021-01-01' }, { ...payment, id: 'invalid', date: '2026-02-31' },
    { ...payment, id: 'topup', type: 'provider_balance_topup', currency: 'GBP' }]
  const report = financeReport(data, transactionAmounts(data, null), data.vps, false, 'all', today)
  expect(report.operations).toHaveLength(2)
  expect(report.current.total).toBe(10)
  expect(report.current.missing).toEqual([])
  const html = renderToStaticMarkup(<ReportComparison report={report} currency="RUB" projectOnly={false} />)
  expect(html).toContain('За последние 12 месяцев расходов нет')
})
