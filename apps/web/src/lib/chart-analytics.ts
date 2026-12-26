import {
  financeOperations, isExpense, isExpensePayment, transactionAmounts as amounts, type FxMode,
} from '@cfdm/shared/utils/finance'
import { roundMoney } from '@cfdm/shared/utils/billing'
import { calendarDate } from '@/lib/paid-until'
import type {
  Payment,
  DataSnapshot,
  Settings,
  RatesData,
  Vps,
  Provider,
  BalanceLedgerRow,
} from '@/types/entities'
import { convertVpsMonthlyBurnToBase, monthKey } from '@/lib/format'
import { providerByIdMap } from '@/lib/billmanager'

export { isExpensePayment }

const MONTH_SHORT_RU = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
] as const

export type PaymentChartFilter = 'all' | 'expense'

export type DashboardExpenseChartMode = 'actual' | 'estimate'

export function formatMonthShortRu(monthIndex: number): string {
  return MONTH_SHORT_RU[monthIndex] ?? ''
}

function yearFromDateString(dateString: string): number | null {
  const key = monthKey(dateString)
  if (!key) return null
  const year = Number(key.slice(0, 4))
  return Number.isFinite(year) ? year : null
}

export type TransactionValue = (row: Payment | BalanceLedgerRow) => number

export function transactionAmounts(
  snapshot: Pick<DataSnapshot, 'settings' | 'providerAccounts' | 'providers'> | undefined,
  rates: RatesData | null,
  mode: FxMode = 'current',
) {
  return amounts(snapshot, rates, mode)
}

function bucketsToRows(buckets: number[]): { month: string; amount: number }[] {
  return buckets.map((amount, index) => ({
    month: formatMonthShortRu(index),
    amount: roundMoney(amount),
  }))
}

export function availablePaymentYears(payments: Payment[]): number[] {
  const years = new Set<number>()
  for (const p of payments) {
    const year = yearFromDateString(p.date)
    if (year != null) years.add(year)
  }
  years.add(new Date().getFullYear())
  return Array.from(years).sort((a, b) => b - a)
}

export function availableExpenseYears(
  payments: Payment[],
  balanceLedger: BalanceLedgerRow[],
  today = new Date(),
): number[] {
  const years = new Set([today.getFullYear()])
  for (const { row, date } of financeOperations(payments, balanceLedger, today)) {
    if (isExpense(row)) years.add(date.getFullYear())
  }
  return Array.from(years).sort((a, b) => b - a)
}

export function aggregatePaymentsByMonthYear(
  payments: Payment[],
  year: number,
  transactionValue: TransactionValue,
  filter: PaymentChartFilter = 'all',
): { month: string; amount: number }[] {
  const byMonth = Array.from({ length: 12 }, () => 0)
  for (const row of payments) {
    if (filter === 'expense' && !isExpensePayment(row.type)) continue
    const date = calendarDate(row.date)
    if (date?.getFullYear() === year) byMonth[date.getMonth()] += transactionValue(row)
  }
  return bucketsToRows(byMonth)
}

export function aggregateEstimatedVpsBurnByMonthYear(
  vps: Vps[],
  providers: Provider[],
  year: number,
  settings: Settings[],
  ratesData: RatesData | null,
  now = new Date(),
): { month: string; amount: number }[] {
  const providerById = providerByIdMap(providers)
  const byMonth = Array.from({ length: 12 }, () => 0)

  // Без факта списаний не выдумываем историю: оценка = текущий burn только в текущем месяце.
  if (year !== now.getFullYear()) {
    return bucketsToRows(byMonth)
  }

  const monthlyBurn = vps
    .filter((item) => item.status === 'active')
    .reduce(
      (sum, item) =>
        sum +
        convertVpsMonthlyBurnToBase(item, providerById.get(item.providerId), settings, ratesData),
      0,
    )

  byMonth[now.getMonth()] = monthlyBurn
  return bucketsToRows(byMonth)
}

export function aggregateDashboardExpensesByMonthYear(
  payments: Payment[],
  balanceLedger: BalanceLedgerRow[],
  vps: Vps[],
  providers: Provider[],
  year: number,
  settings: Settings[],
  ratesData: RatesData | null,
  transactionValue: TransactionValue = transactionAmounts({ settings, providers, providerAccounts: [] }, ratesData).transactionValue,
  today = new Date(),
): { rows: { month: string; amount: number }[]; mode: DashboardExpenseChartMode } {
  const combined = Array.from({ length: 12 }, () => 0)
  let actual = false
  const end = year < today.getFullYear() ? new Date(year, 11, 31) : today
  for (const { row, date } of financeOperations(payments, balanceLedger, end, new Date(year, 0, 1))) {
    if (!isExpense(row)) continue
    actual = true
    combined[date.getMonth()] += transactionValue(row)
  }
  const rows = bucketsToRows(combined)

  if (actual) {
    return { rows, mode: 'actual' }
  }

  const estimated = aggregateEstimatedVpsBurnByMonthYear(
    vps,
    providers,
    year,
    settings,
    ratesData,
    today,
  )
  if (estimated.some((row) => row.amount !== 0)) {
    return { rows: estimated, mode: 'estimate' }
  }

  return { rows, mode: 'actual' }
}
