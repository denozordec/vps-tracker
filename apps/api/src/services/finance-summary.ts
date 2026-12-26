import { getCurrentSpaceId, getSqlite } from '@cfdm/db'
import { financeRows } from '@cfdm/db/repositories/finance-rows'
import type { AnnualCharts, ExpensePeriod, ReportSummary } from '@cfdm/shared/contracts/finance-report'
import { canonicalPaymentType, financeDay, financeOperations, isExpense, transactionAmounts, type FinanceOperation, type FxMode } from '@cfdm/shared/utils/finance'
import type { RatesData } from '@cfdm/shared/utils/billing'
import { moneyProduct, MoneySum } from '@cfdm/shared/utils/money'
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
function journals(start: Date | undefined, end: Date, today: Date, zone: string) {
  const day = financeDay(zone)
  const lo = start && localDateKey(start)
  const hi = localDateKey(end)
  const from = start ? shift(start, -2) : undefined
  const until = shift(end, 3)
  let selectedRows = 0
  function rows(data: FinanceOperation[]) {
    for (const row of data) {
      row.date = day(row.date) ?? ''
      if ((!lo || row.date >= lo) && row.date && row.date <= hi) selectedRows++
    }
    return data
  }
  const operations = financeOperations(rows(financeRows('payments', from, until)),
    rows(financeRows('balance_ledger', from, until)), today, start, end)
  return { operations, selectedRows, day }
}

function context(baseCurrency: string, mode: FxMode, rates: RatesData | null, onMissingRate?: () => void) {
  const db = getSqlite()
  const space = getCurrentSpaceId()
  const providers = db.prepare('SELECT id,name,baseCurrency,usdRate,eurRate FROM providers WHERE spaceId=?').all(space) as
    { id: string; name: string; baseCurrency: string; usdRate: string; eurRate: string }[]
  const providerAccounts = db.prepare('SELECT id,providerId,currency,balance_currency FROM provider_accounts WHERE spaceId=?').all(space) as
    { id: string; providerId: string; currency: string; balance_currency: string }[]
  return transactionAmounts({ settings: [{ baseCurrency }], providers, providerAccounts }, rates, mode, onMissingRate)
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

type Value = ReturnType<typeof moneyProduct>
function amount(sum: MoneySum) {
  const n = sum.rounded()
  return Number.isFinite(n) ? n : null
}

type Money = ReturnType<typeof context>
function annual(data: ReturnType<typeof journals>, year: number, today: Date, money: Money, currency: string): AnnualCharts {
  // Only timestamps close to New Year can move to another year. Keep the rest grouped in SQL.
  const yearKey = `CASE WHEN length(date)>10 AND substr(date,6,5) IN ('12-30','12-31','01-01','01-02')
    THEN date ELSE substr(date,1,4) END`
  const keys = getSqlite().prepare(`SELECT ${yearKey} FROM payments WHERE spaceId=?
    UNION SELECT ${yearKey} FROM balance_ledger WHERE spaceId=? AND direction='debit'`)
    .pluck().all(getCurrentSpaceId(), getCurrentSpaceId()) as string[]
  const years = new Set<number>()
  for (const key of keys) {
    const y = Number(key.length === 4 ? key : data.day(key)?.slice(0, 4))
    if (y > 0 && y <= today.getFullYear()) years.add(y)
  }
  const payments = Array.from({ length: 12 }, () => new MoneySum())
  const expenses = Array.from({ length: 12 }, () => new MoneySum())
  let expenseCount = 0
  for (const { row, date } of data.operations) {
    if ('direction' in row && !isExpense(row)) continue
    const value = row.amount === 0 ? 0 : moneyProduct(row.amount, money.transactionRate(row))
    if (!('direction' in row)) payments[date.getMonth()].add(value)
    if (isExpense(row)) {
      expenses[date.getMonth()].add(value)
      expenseCount++
    }
  }
  return { year, years: [...years].sort((a,b) => a-b), payments: payments.map(amount),
    expenses: expenses.map(amount), expenseCount, currency }
}

function periodTotals(start: Date, end: Date) {
  const months = new Map<string, MoneySum>()
  const missing = new Set<string>()
  let count = 0
  const sum = new MoneySum()
  return {
    add(month: string, value: Value, currency: string) {
      count++
      sum.add(value)
      if (value === null) missing.add(currency)
      months.set(month, (months.get(month) ?? new MoneySum()).add(value))
    },
    month(key: string) { return months.has(key) ? amount(months.get(key)!) : null },
    result(): ExpensePeriod {
      return { start: localDateKey(start), end: localDateKey(end), count, total: amount(sum), months: months.size, missing: [...missing].sort() }
    },
  }
}

function breakdown() {
  const entries = new Map<string, { key: string; name: string; color?: string | null; expense: MoneySum }>()
  return {
    add(group: { key: string; name: string; color?: string | null }, value: Value) {
      const current = entries.get(group.key) ?? { ...group, expense: new MoneySum() }
      current.expense.add(value)
      entries.set(group.key, current)
    },
    result: () => [...entries.values()].map(row => ({ ...row, expense: amount(row.expense) }))
      .sort((a,b) => (b.expense ?? NaN) - (a.expense ?? NaN)),
  }
}

function amounts() {
  const sums = new Map<string, MoneySum>()
  return {
    add(key: string, value: Value) { sums.set(key, (sums.get(key) ?? new MoneySum()).add(value)) },
    types: () => Array.from(sums, ([type, sum]) => ({ type, amount: amount(sum) })),
    months: () => Array.from(sums, ([month, sum]) => ({ month, amount: amount(sum) })).sort((a,b) => a.month.localeCompare(b.month)),
  }
}

export function financeSummary(filter: FinanceFilter, currency: string, rates: RatesData | null,
  detail: boolean | 'current' = false, onMissingRate?: () => void) {
  const { period, today, projects, mode, zone, year } = filter
  const money = context(currency, mode, rates, onMissingRate)
  if (year != null) {
    const end = year === today.getFullYear() ? today : new Date(year, 11, 31)
    return annual(journals(new Date(year, 0, 1), end, today, zone), year, today, money, currency)
  }
  const { start, length, priorStart, priorEnd } = reportPeriod(period, today)
  const all = period === 'all'
  const data = journals(all ? undefined : detail === 'current' ? start : priorStart, today, today, zone)
  const vps = projectIndex()
  const selected = new Set(projects)
  const operations = selected.size ? data.operations.filter(({ row }) =>
    selected.has(vps.get(row.vpsId ?? '')?.project.key ?? '')) : data.operations
  if (detail) {
    const payments: FinanceOperation[] = []
    const balanceLedger: FinanceOperation[] = []
    for (const { row } of operations) {
      if (onMissingRate && row.amount) money.transactionRate(row)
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
  const paymentTotal = new MoneySum()
  const paymentMonths = amounts()
  let operationCount = 0
  for (const { row, date } of operations) {
    const month = row.date.slice(0, 7)
    const prior = !all && date < start
    if (prior && (date > priorEnd || !isExpense(row))) continue
    if (!prior) operationCount++
    if ('direction' in row && !isExpense(row)) continue
    const value = row.amount === 0 ? 0 : moneyProduct(row.amount, money.transactionRate(row))
    if (prior) {
      previous.add(month, value, money.transactionCurrency(row))
      continue
    }
    if (!('direction' in row)) {
      paymentTypes.add(canonicalPaymentType(row.type), value)
      paymentTotal.add(value)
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
    paymentTotal: amount(paymentTotal), paymentMonths: paymentMonths.months(), projects: byProject.result(), providers: byProvider.result(),
    operationCount, selectedRows: data.selectedRows, currency } satisfies ReportSummary
}
