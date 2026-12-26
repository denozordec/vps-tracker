import { getCurrentSpaceId, getSqlite } from '@cfdm/db'
import { financeRows } from '@cfdm/db/repositories/finance-rows'
import type { AnnualCharts, ExpensePeriod, ReportSummary } from '@cfdm/shared/contracts/finance-report'
import { canonicalPaymentType, financeOperations, isExpense, transactionAmounts, type FinanceOperation, type FxMode } from '@cfdm/shared/utils/finance'
import { roundMoney, type RatesData } from '@cfdm/shared/utils/billing'
import { localDateKey } from '@cfdm/shared/utils/paid-until'
import { reportPeriod, type ReportPeriod } from '@cfdm/shared/utils/report-period'

export interface FinanceFilter {
  today: Date
  zone: string
  mode: FxMode
  projects: string[]
  period: ReportPeriod
  year?: number
}

function shift(date: Date, days: number) {
  return localDateKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() + days))
}

/** Allow offsets at both edges of an indexed range. Date-only values never change zone. */
function journals(start: Date | null, end: Date, zone: string) {
  const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
  const lo = start && localDateKey(start)
  const hi = localDateKey(end)
  const from = start ? shift(start, -2) : undefined
  const until = shift(end, 3)
  function rows(data: FinanceOperation[]) {
    return data.filter(row => {
      if (row.date.length > 10) {
        const d = new Date(row.date)
        if (!Number.isFinite(d.getTime())) return false
        row.date = fmt.format(d)
      }
      return (!lo || row.date >= lo) && row.date <= hi
    })
  }
  return { payments: rows(financeRows('payments', from, until)), balanceLedger: rows(financeRows('balance_ledger', from, until)) }
}

function context(baseCurrency: string, mode: FxMode, rates: RatesData | null) {
  const db = getSqlite()
  const space = getCurrentSpaceId()
  const providers = db.prepare('SELECT id,name,baseCurrency,usdRate,eurRate FROM providers WHERE spaceId=?').all(space) as
    { id: string; name: string; baseCurrency: string; usdRate: string; eurRate: string }[]
  const providerAccounts = db.prepare('SELECT id,providerId,currency,balance_currency FROM provider_accounts WHERE spaceId=?').all(space) as
    { id: string; providerId: string; currency: string; balance_currency: string }[]
  return transactionAmounts({ settings: [{ baseCurrency }], providers, providerAccounts }, rates, mode)
}

function projectIndex() {
  const db = getSqlite()
  const space = getCurrentSpaceId()
  const projects = db.prepare('SELECT id,name,color FROM server_projects WHERE spaceId=?').all(space) as
    { id: string; name: string; color: string | null }[]
  const byId = new Map(projects.map(p => [p.id, p]))
  const byName = new Map(projects.map(p => [p.name.trim().toLowerCase(), p]))
  const vps = db.prepare('SELECT id,projectId,project,providerId FROM vps WHERE spaceId=?').all(space) as
    { id: string; projectId: string; project: string; providerId: string }[]
  return new Map(vps.map(v => {
    const p = v.projectId ? byId.get(v.projectId) : byName.get(v.project?.trim().toLowerCase())
    return [v.id, { providerId: v.providerId, project: p
      ? { key: p.id, name: p.name, color: p.color }
      : { key: '__none__', name: 'Без проекта' } }]
  }))
}

function amount(n: number) {
  return Number.isFinite(n) ? roundMoney(n) : null
}

type Money = ReturnType<typeof context>
function annual(data: ReturnType<typeof journals>, year: number, today: Date, money: Money, currency: string): AnnualCharts {
  const years = getSqlite().prepare(`SELECT DISTINCT substr(date,1,4) FROM payments WHERE spaceId=?
    UNION SELECT DISTINCT substr(date,1,4) FROM balance_ledger WHERE spaceId=? AND direction='debit'`)
    .pluck().all(getCurrentSpaceId(), getCurrentSpaceId()).map(Number)
  const payments = Array<number>(12).fill(0)
  const expenses = Array<number>(12).fill(0)
  let expenseCount = 0
  for (const { row, date } of financeOperations(data.payments, data.balanceLedger, today)) {
    const value = money.transactionValue(row)
    if (!('direction' in row)) payments[date.getMonth()] += value
    if (isExpense(row)) {
      expenses[date.getMonth()] += value
      expenseCount++
    }
  }
  return { year, years: years.filter(y => y > 0 && y <= today.getFullYear()), payments: payments.map(amount),
    expenses: expenses.map(amount), expenseCount, currency }
}

function periodTotals(start: Date, end: Date) {
  const months = new Map<string, number>()
  const missing = new Set<string>()
  let count = 0
  let sum = 0
  return {
    add(month: string, value: number, currency: string) {
      count++
      sum += value
      if (!Number.isFinite(value)) missing.add(currency)
      months.set(month, (months.get(month) ?? 0) + value)
    },
    month(key: string) { return months.has(key) ? amount(months.get(key)!) : null },
    result(): ExpensePeriod {
      return { start: localDateKey(start), end: localDateKey(end), count, total: amount(sum), months: months.size, missing: [...missing].sort() }
    },
  }
}

function breakdown() {
  const entries = new Map<string, { key: string; name: string; color?: string | null; expense: number }>()
  return {
    add(group: { key: string; name: string; color?: string | null }, value: number) {
      const current = entries.get(group.key) ?? { ...group, expense: 0 }
      current.expense += value
      entries.set(group.key, current)
    },
    result: () => [...entries.values()].sort((a,b) => b.expense - a.expense)
      .map(row => ({ ...row, expense: amount(row.expense) })),
  }
}

function amounts() {
  const sums = new Map<string, number>()
  return {
    add(key: string, value: number) { sums.set(key, (sums.get(key) ?? 0) + value) },
    types: () => Array.from(sums, ([type, sum]) => ({ type, amount: amount(sum) })),
    months: () => Array.from(sums, ([month, sum]) => ({ month, amount: amount(sum) })).sort((a,b) => a.month.localeCompare(b.month)),
  }
}

export function financeSummary(filter: FinanceFilter, currency: string, rates: RatesData | null, detail = false) {
  const { period, today, projects, mode, zone, year } = filter
  const money = context(currency, mode, rates)
  if (year != null) {
    const end = year === today.getFullYear() ? today : new Date(year, 11, 31)
    return annual(journals(new Date(year, 0, 1), end, zone), year, today, money, currency)
  }
  const { start, length, priorStart, priorEnd } = reportPeriod(period, today)
  const all = period === 'all'
  const data = journals(all ? null : priorStart, today, zone)
  const vps = projectIndex()
  const selected = new Set(projects)
  const operations = financeOperations(data.payments, data.balanceLedger, today)
    .filter(({ row }) => !selected.size || selected.has(vps.get(row.vpsId ?? '')?.project.key ?? ''))
  if (detail) {
    const payments: FinanceOperation[] = []
    const balanceLedger: FinanceOperation[] = []
    for (const { row } of operations) {
      if ('direction' in row) balanceLedger.push(row)
      else payments.push(row)
    }
    return { payments, balanceLedger, rates }
  }

  const first = all ? operations.reduce((min, op) => op.date < min ? op.date : min, today) : start
  const current = periodTotals(first, today)
  const previous = periodTotals(priorStart, priorEnd)
  const byProject = breakdown()
  const byProvider = breakdown()
  const types = amounts()
  const paymentTypes = amounts()
  const paymentMonths = amounts()
  let operationCount = 0
  for (const { row, date } of operations) {
    const month = row.date.slice(0, 7)
    const value = money.transactionValue(row)
    if (!all && date < start) {
      if (date <= priorEnd && isExpense(row)) previous.add(month, value, money.transactionCurrency(row))
      continue
    }
    operationCount++
    if (!('direction' in row)) {
      paymentTypes.add(canonicalPaymentType(row.type), value)
      if (date >= start) paymentMonths.add(month, value)
    }
    if (!isExpense(row)) continue
    current.add(month, value, money.transactionCurrency(row))
    const server = vps.get(row.vpsId ?? '')
    const providerId = money.accounts.get(row.providerAccountId ?? '')?.providerId ?? server?.providerId ?? ''
    byProject.add(server?.project ?? { key: '__unassigned__', name: 'Без привязки к VPS' }, value)
    byProvider.add({ key: providerId, name: money.providerById.get(providerId)?.name ?? 'Неизвестный хостер' }, value)
    types.add('direction' in row ? 'balance_debit' : canonicalPaymentType(row.type), value)
  }
  const a = current.result()
  const b = all ? null : previous.result()
  const change = a.total != null && b?.total != null && b.total > 0 && a.months === length && b.months === length
    ? (a.total - b.total) / b.total : null
  const monthAt = (offset: number) => localDateKey(new Date(start.getFullYear(), start.getMonth() + offset, 1)).slice(0, 7)
  const trend = Array.from({ length }, (_, i) => {
    const month = monthAt(i)
    const priorMonth = monthAt(i - length)
    return { month, priorMonth, amount: current.month(month), prior: previous.month(priorMonth) }
  })
  return { current: a, previous: b, change, trend, types: types.types(), paymentTypes: paymentTypes.types(),
    paymentMonths: paymentMonths.months(), projects: byProject.result(), providers: byProvider.result(),
    operationCount, selectedRows: data.payments.length + data.balanceLedger.length, currency } satisfies ReportSummary
}
