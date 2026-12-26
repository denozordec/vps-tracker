import { subMonths } from 'date-fns'
import { MoneySum } from '@cfdm/shared/utils/money'
import { financeOperations, isExpense, type FxMode } from '@cfdm/shared/utils/finance'
import { reportPeriod } from '@cfdm/shared/utils/report-period'
import type { transactionAmounts } from './chart-analytics'
import { canonicalPaymentType, downloadBlob, localDateKey, paymentTypeLabel } from './format'
import { financeCsv } from './finance-csv'
import { NO_PROJECT_KEY, projectLookup, vpsByIdMap, type ReportsPeriod } from './project-analytics'
import type { BalanceLedgerRow, DataSnapshot, Payment, Vps } from '@/types/entities'

type Operation = Payment | BalanceLedgerRow
type Money = ReturnType<typeof transactionAmounts>

function expenseSummary(entries: ReportEntry[], start: Date, end: Date) {
  const expenses = entries.filter(entry => isExpense(entry.row) && entry.date >= start && entry.date <= end)
  const amounts = new Map<string, MoneySum>()
  const missing = new Set<string>()
  const total = new MoneySum()
  for (const { date, row, rate, value, currency } of expenses) {
    if (!Number.isFinite(value)) missing.add(currency)
    const key = localDateKey(date).slice(0, 7)
    amounts.set(key, (amounts.get(key) ?? new MoneySum()).add(row.amount, rate))
    total.add(row.amount, rate)
  }
  const months = new Map(Array.from(amounts, ([key, sum]) => [key, sum.rounded()]))
  return { start, end, expenses, months, total: total.rounded(), missing: [...missing].sort() }
}

type ReportEntry = {
  row: Operation
  date: Date
  currency: string
  value: number
  mode: FxMode
  rate: number | null
  account: string
  ip: string
  project: { key: string; name: string; color?: string | null }
  provider: { key: string; name: string }
}

function breakdown(entries: ReportEntry[], group: 'project' | 'provider') {
  const groups = new Map<string, ReportEntry['project'] & { expense: MoneySum }>()
  for (const entry of entries) {
    const item = entry[group]
    const bucket = groups.get(item.key) ?? { ...item, expense: new MoneySum() }
    bucket.expense.add(entry.row.amount, entry.rate)
    groups.set(item.key, bucket)
  }
  return [...groups.values()].map(item => ({ ...item, expense: item.expense.rounded() }))
    .sort((a, b) => b.expense - a.expense)
}

export function reportEntries(
  snapshot: DataSnapshot | undefined, money: Money, vps: Vps[], projectOnly: boolean,
  today: Date, from?: Date,
) {
  const servers = vpsByIdMap(vps)
  const findProject = projectLookup(snapshot?.serverProjects ?? [])
  const rows = financeOperations(snapshot?.payments ?? [], snapshot?.balanceLedger ?? [], today, from)
  const entries: ReportEntry[] = []
  for (const { row, date } of rows) {
    const server = row.vpsId ? servers.get(row.vpsId) : undefined
    if (projectOnly && !server) continue
    const project = server && findProject(server)
    const account = money.accounts.get(row.providerAccountId)
    const providerId = account?.providerId ?? server?.providerId ?? ''
    const rate = money.transactionRate(row)
    entries.push({
      row, date, value: row.amount === 0 ? 0 : row.amount * (rate ?? NaN), currency: money.transactionCurrency(row),
      mode: money.mode, rate,
      account: account?.name ?? row.providerAccountId, ip: server?.ip ?? '',
      project: project ? { key: project.id, name: project.name, color: project.color }
        : server ? { key: NO_PROJECT_KEY, name: 'Без проекта' } : { key: '__unassigned__', name: 'Без привязки к VPS' },
      provider: { key: providerId, name: money.providerById.get(providerId)?.name ?? 'Неизвестный хостер' },
    })
  }
  return entries.sort((a, b) => b.date.getTime() - a.date.getTime())
}

export function financeReport(
  snapshot: DataSnapshot | undefined, money: Money, vps: Vps[], projectOnly: boolean,
  period: ReportsPeriod, today = new Date(),
) {
  const { length, start, priorStart, priorEnd } = reportPeriod(period, today)
  const entries = reportEntries(snapshot, money, vps, projectOnly, today, period === 'all' ? undefined : priorStart)
  const operations = period === 'all' ? entries : entries.filter(entry => entry.date >= start)
  const current = expenseSummary(operations, period === 'all' ? operations.at(-1)?.date ?? today : start, today)
  const previous = period === 'all' ? null : expenseSummary(entries, priorStart, priorEnd)
  const change = previous && previous.total > 0 && current.months.size === length && previous.months.size === length
    && Number.isFinite(current.total) && Number.isFinite(previous.total)
    ? (current.total - previous.total) / previous.total : null
  const trend = Array.from({ length }, (_, index) => {
    const month = localDateKey(subMonths(today, length - index - 1)).slice(0, 7)
    const priorMonth = localDateKey(subMonths(today, 2 * length - index - 1)).slice(0, 7)
    return { month, priorMonth, amount: current.months.get(month) ?? null, prior: previous?.months.get(priorMonth) ?? null }
  })
  return {
    current, previous, change, trend, operations,
    payments: operations.map(entry => entry.row).filter((row): row is Payment => !('direction' in row)),
    projects: breakdown(current.expenses, 'project'),
    providers: breakdown(current.expenses, 'provider'),
    types: current.expenses.map(({ row, value }) => ({
      type: 'direction' in row ? 'balance_debit' : canonicalPaymentType(row.type), amount: value,
    })),
  }
}

export function financeReportRows(operations: ReportEntry[], baseCurrency: string) {
  return operations.map(({ row, date, currency, value, mode, rate, account, ip, project, provider }) => ({
    ID: row.id, Дата: localDateKey(date),
    Журнал: 'direction' in row ? 'Баланс' : 'Платежи',
    Операция: 'direction' in row ? (isExpense(row) ? 'Списание с баланса' : 'Приход на баланс') : paymentTypeLabel(row.type),
    Хостер: provider.name, Аккаунт: account, Проект: project.name, VPS: ip,
    Сумма: row.amount, Валюта: currency,
    'Расчёт курса': mode === 'historical' ? 'На дату операции' : 'Текущий', Курс: rate ?? 'Нет курса',
    ['Сумма в ' + baseCurrency]: Number.isFinite(value) ? new MoneySum().add(row.amount, rate).rounded() : 'Нет курса',
    Расход: isExpense(row) ? 'Да' : 'Нет',
    'Начало услуги': row.serviceFrom ?? '', 'Конец услуги': row.serviceUntil ?? '',
    Заметка: row.note ?? '',
  }))
}

export function downloadReportCsv(filename: string, operations: ReportEntry[], currency: string) {
  // Bound temporary strings and row objects independently of the size of the history.
  const chunks: Blob[] = []
  for (let i = 0; i < operations.length; i += 1000) {
    const rows = financeReportRows(operations.slice(i, i + 1000), currency)
    chunks.push(new Blob([financeCsv(rows, i === 0)]))
  }
  downloadBlob(filename, new Blob(chunks, { type: 'text/csv;charset=utf-8;' }))
}
