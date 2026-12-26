import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { snapshotFixture } from '@/test/snapshot'
import * as reports from '@/lib/finance-reports'
import * as format from '@/lib/format'
import { financeCsv } from '@/lib/finance-csv'
import { aggregatePaymentsByMonthYear, transactionAmounts } from '@/lib/chart-analytics'
import { MoneySum } from '@cfdm/shared/utils/money'
import type { Payment } from '@/types/entities'
import { useReportDetail } from './report-detail'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const today = '2026-12-26'
const day = new Date(2026, 11, 26)
const snapshot = snapshotFixture()
const server = snapshot.vps[0]
Object.assign(snapshot.providers.find(p => p.id === server.providerId)!, { baseCurrency: 'RUB', usdRate: '90.005', eurRate: '93.05' })
const payment: Payment = { id: 'usd', date: today, type: 'daily_debit', providerAccountId: server.providerAccountId,
  vpsId: server.id, amount: 1, currency: 'USD', fxBase: 'RUB', fxRate: 90.005 }

it.each([100, 107, 109])('rounds %i source products once across current, historical, group and CSV calculations', n => {
  const expected = Number((BigInt(n) * 90005n + 5n) / 10n) / 100
  const payments = Array.from({ length:n }, (_, i) => ({ ...payment, id:String(i) }))
  const data = { ...snapshot, payments, balanceLedger: [] }
  for (const mode of ['current', 'historical'] as const) {
    const report = reports.financeReport(data, transactionAmounts(data, null, mode), data.vps, false, '3m', day)
    expect(report.current.total).toBe(expected)
    expect(report.providers[0].expense).toBe(expected)
    expect(report.trend[2].amount).toBe(expected)
    const csv = financeCsv(reports.financeReportRows(report.operations, 'RUB')).split('\r\n')
    const headings = csv[0].split(';')
    const sum = csv.slice(1).reduce((total, line) => {
      const fields = line.split(';')
      return total + BigInt(fields[headings.indexOf('"Сумма"')]) * BigInt(fields[headings.indexOf('"Курс"')].replace(',', ''))
    }, 0n)
    expect(Number((sum + 5n) / 10n) / 100).toBe(expected)
  }
})

it('preserves mixed signs, exponents, grouping and exact products past the safe integer range', () => {
  const fractional = { ...payment, amount:0.6, fxRate:95.125 }
  const money = transactionAmounts(snapshot, null, 'historical')
  expect(aggregatePaymentsByMonthYear([fractional], 2026, money.transactionValue)[11].amount).toBe(57.08)
  const max = Number.MAX_SAFE_INTEGER
  expect(new MoneySum().add(max).add(2).add(-max).add(-2.005).rounded()).toBe(-0.01)
  expect(new MoneySum().add(-2.005).add(2).add(max).add(-max).rounded()).toBe(-0.01)
  expect(new MoneySum().add(1e-7, 5e4).rounded()).toBe(0.01)
  expect(new MoneySum().add(-1, 90.005, 107).rounded()).toBe(-9630.54)
  expect(new MoneySum().add(0, null).rounded()).toBe(0)
  expect(new MoneySum().add(1, null).rounded()).toBeNaN()
})

it.each(['current','historical'] as const)('exports the same ordered %s rows as the full report, with metadata and missing rates', async mode => {
  const payments = [
    { ...payment, id:'prior', date:'2026-09-10' },
    { ...payment, id:'eur', date:'2026-10-01', amount:-2, currency:'EUR', fxRate:88 },
    { ...payment, vpsId:null },
    { ...payment, id:'gbp', currency:'GBP', date:'2026-11-15', fxRate:null },
  ]
  const balanceLedger = [{ ...payment, direction:'debit' as const, type:'manual', date:'2026-09-15',
    serviceFrom:'2026-12-01', serviceUntil:today }]
  const data = { ...snapshot, payments, balanceLedger }
  const money = transactionAmounts(data, null, mode)
  const report = reports.financeReport(data, money, [server], true, '3m', day)
  const rows = reports.financeReportRows(report.operations, 'RUB')
  expect(rows).toMatchObject([
    { ID:'usd', Дата:today, Валюта:'USD', Курс:90.005, Сумма:1, 'Сумма в RUB':90.01, VPS:server.ip, 'Начало услуги':'2026-12-01', 'Конец услуги':today },
    { ID:'gbp', Дата:'2026-11-15', Валюта:'GBP', Курс:'Нет курса', 'Сумма в RUB':'Нет курса' },
    { ID:'eur', Дата:'2026-10-01', Валюта:'EUR', Курс:mode === 'current' ? 93.05 : 88, Сумма:-2, 'Сумма в RUB':mode === 'current' ? -186.1 : -176 },
  ])
  const selected = reports.reportEntries(data, money, [server], true, day, new Date(2026, 9, 1))
  expect(reports.financeReportRows(selected, 'RUB')).toEqual(rows)
  const save = vi.spyOn(format, 'downloadBlob').mockImplementation(() => {})
  const large = Array.from({ length: 1002 }, (_, i) => selected[i % selected.length])
  reports.downloadReportCsv('report.csv', large, 'RUB')
  const file = save.mock.calls[0][1]
  const csv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await file.arrayBuffer())
  expect(csv).toBe(financeCsv(reports.financeReportRows(large, 'RUB')))
})

it('reuses unchanged details on render, scheduled refresh and export, checking changed rows and summary-only exports', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry:false } } })
  const root = createRoot(document.createElement('div'))
  const calc = vi.spyOn(reports, 'financeReport')
  const save = vi.spyOn(reports, 'downloadReportCsv').mockImplementation(() => {})
  const requests: URLSearchParams[] = []
  vi.stubGlobal('localStorage', { getItem: () => null })
  let amount = 1
  vi.stubGlobal('fetch', vi.fn(async (path: string) => {
    const url = new URL(path, 'http://localhost')
    if (url.pathname === '/api/inventory') return Response.json({ ...snapshot, revision:'inventory' })
    const params = url.searchParams
    requests.push(params)
    const revision = String(amount).repeat(64)
    if (params.get('revision') === revision) return Response.json({ unchanged:true })
    const payments = [{ ...payment, amount }]
    if (params.get('detail') === '1') payments.push({ ...payment, id:'prior', date:'2026-09-15' })
    return Response.json({ revision, payments, balanceLedger:[], rates:null })
  }))
  let result!: ReturnType<typeof useReportDetail>
  function Screen({ enabled, space }: { enabled:boolean; space:string }) {
    result = useReportDetail({ snapshot, spaceId:space, enabled, filteredVps:snapshot.vps, projectOnly:false,
      today, mode:'current', period:'3m', params:new URLSearchParams({ today, mode:'current', period:'3m' }) })
    return null
  }
  const render = (enabled = true, space = 'a') => flushSync(() => root.render(
    <QueryClientProvider client={client}><Screen enabled={enabled} space={space} /></QueryClientProvider>))
  try {
    render()
    await vi.waitFor(() => expect(result.detail?.previous?.expenses).toHaveLength(1))
    render()
    await result.details.refetch()
    await result.download.mutateAsync()
    expect(calc).toHaveBeenCalledTimes(1)
    expect(requests.map(p => [p.get('detail'), !!p.get('revision')])).toEqual([['1',false],['1',true],['current',true]])
    expect(save.mock.calls[0][1]).toBe(result.detail!.operations)
    amount = 2
    await result.download.mutateAsync()
    expect(save.mock.calls[1][1].map(entry => entry.row.amount)).toEqual([2])
    await result.details.refetch()
    await vi.waitFor(() => expect(result.detail?.current.total).toBe(180.01))
    expect(calc).toHaveBeenCalledTimes(2)
    render(false, 'b')
    await result.download.mutateAsync()
    expect(requests.at(-1)?.get('detail')).toBe('current')
    expect(requests.at(-1)?.has('revision')).toBe(false)
    expect(calc).toHaveBeenCalledTimes(2)
  } finally {
    root.unmount()
    client.clear()
  }
})
