import { startOfMonth, subMonths } from 'date-fns'
import { roundMoney } from '@cfdm/shared/utils/billing'
import { isExpensePayment, type transactionAmounts } from './chart-analytics'
import { canonicalPaymentType, localDateKey, paymentTypeLabel } from './format'
import { calendarDate } from './paid-until'
import { NO_PROJECT_KEY, projectLookup, vpsByIdMap, type ReportsPeriod } from './project-analytics'
import type { BalanceLedgerRow, DataSnapshot, Payment, Vps } from '@/types/entities'

type Operation = Payment | BalanceLedgerRow
type Money = ReturnType<typeof transactionAmounts>

function isExpense(row: Operation) {
  return 'direction' in row ? row.direction === 'debit' : isExpensePayment(row.type)
}

function operationKey(row: Operation) {
  return JSON.stringify([row.providerAccountId, row.id, isExpense(row)])
}

function expenseSummary(entries: ReportEntry[], start: Date, end: Date) {
  const expenses = entries.filter(entry => isExpense(entry.row) && entry.date >= start && entry.date <= end)
  const months = new Map<string, number>()
  const missing = new Set<string>()
  let total = 0
  for (const { date, value, currency } of expenses) {
    if (!Number.isFinite(value)) missing.add(currency)
    const key = localDateKey(date).slice(0, 7)
    months.set(key, (months.get(key) ?? 0) + value)
    total += value
  }
  return { start, end, expenses, months, total: roundMoney(total), missing: [...missing] }
}

type ReportEntry = {
  row: Operation
  date: Date
  currency: string
  value: number
  account: string
  ip: string
  project: { key: string; name: string; color?: string | null }
  provider: { key: string; name: string }
}

function breakdown(entries: ReportEntry[], group: 'project' | 'provider') {
  const groups = new Map<string, ReportEntry['project'] & { expense: number }>()
  for (const entry of entries) {
    const item = entry[group]
    const bucket = groups.get(item.key) ?? { ...item, expense: 0 }
    bucket.expense += entry.value
    groups.set(item.key, bucket)
  }
  return [...groups.values()].sort((a, b) => b.expense - a.expense)
}

export function financeReport(
  snapshot: DataSnapshot | undefined, money: Money, vps: Vps[], projectOnly: boolean,
  period: ReportsPeriod, today = new Date(),
) {
  const servers = vpsByIdMap(vps)
  const findProject = projectLookup(snapshot?.serverProjects ?? [])
  const payments = snapshot?.payments ?? []
  // Общий ID связывает зеркальные записи. Совпадения даты и суммы для этого недостаточно.
  const rows = new Map<string, Operation>(payments.map(row => [operationKey(row), row]))
  for (const row of snapshot?.balanceLedger ?? []) {
    const key = operationKey(row)
    const payment = rows.get(key)
    if (!payment) rows.set(key, row)
    else if (!payment.vpsId && row.vpsId) rows.set(key, { ...payment, vpsId: row.vpsId })
  }
  const length = period === 'all' ? 12 : parseInt(period, 10)
  const start = startOfMonth(subMonths(today, length - 1))
  const priorStart = subMonths(start, length)
  const priorEnd = subMonths(today, length)
  const entries: ReportEntry[] = []
  for (const row of rows.values()) {
    const date = calendarDate(row.date)
    if (!date || date > today || (period !== 'all' && date < priorStart)) continue
    const server = row.vpsId ? servers.get(row.vpsId) : undefined
    if (projectOnly && !server) continue
    const project = server && findProject(server)
    const account = money.accounts.get(row.providerAccountId)
    const providerId = account?.providerId ?? server?.providerId ?? ''
    entries.push({
      row, date, value: money.transactionValue(row), currency: money.transactionCurrency(row),
      account: account?.name ?? row.providerAccountId, ip: server?.ip ?? '',
      project: project ? { key: project.id, name: project.name, color: project.color }
        : server ? { key: NO_PROJECT_KEY, name: 'Без проекта' } : { key: '__unassigned__', name: 'Без привязки к VPS' },
      provider: { key: providerId, name: money.providerById.get(providerId)?.name ?? 'Неизвестный хостер' },
    })
  }
  const operations = entries.filter(entry => period === 'all' || entry.date >= start)
    .sort((a, b) => b.date.getTime() - a.date.getTime())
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
  return operations.map(({ row, date, currency, value, account, ip, project, provider }) => ({
    ID: row.id, Дата: localDateKey(date),
    Журнал: 'direction' in row ? 'Баланс' : 'Платежи',
    Операция: 'direction' in row ? (isExpense(row) ? 'Списание с баланса' : 'Приход на баланс') : paymentTypeLabel(row.type),
    Хостер: provider.name, Аккаунт: account, Проект: project.name, VPS: ip,
    Сумма: row.amount, Валюта: currency,
    ['Сумма в ' + baseCurrency]: Number.isFinite(value) ? roundMoney(value) : 'Нет курса',
    Расход: isExpense(row) ? 'Да' : 'Нет',
    Заметка: row.note ?? '',
  }))
}
