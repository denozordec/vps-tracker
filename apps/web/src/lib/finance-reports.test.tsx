import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { ReportComparison, ReportPie } from '@/components/domain/charts'
import { snapshotFixture } from '@/test/snapshot'
import type { DataSnapshot, Payment } from '@/types/entities'
import { transactionAmounts } from './chart-analytics'
import { financeReport, financeReportRows } from './finance-reports'
import { formatCurrency, localDateKey } from './format'

const today = new Date(2026, 2, 15)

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
  const debit = { providerAccountId, date, currency, amount, id: 'charge', direction: 'debit' as const }
  data.payments.push({ ...payment, id: debit.id, type: 'daily_debit' },
    { ...payment, id: 'deposit', type: 'topup', vpsId: null, amount: 100 })
  data.balanceLedger = [debit, { ...debit, id: 'deposit', amount: 100, direction: 'credit' }, { ...debit, id: 'separate' }]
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
