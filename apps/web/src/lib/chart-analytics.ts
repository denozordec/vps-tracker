import { effectiveAccountBalanceCurrency } from '@cfdm/shared/utils/account-balance'
import { toIsoCurrency } from '@cfdm/shared/utils/currency'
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
import {
  canonicalPaymentType,
  convertWithProviderRate,
  convertVpsMonthlyBurnToBase,
  monthKey,
} from '@/lib/format'
import { providerByIdMap } from '@/lib/billmanager'

const INCOME_PAYMENT_TYPES = new Set(['provider_balance_topup'])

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

export function isExpensePayment(type: string): boolean {
  return !INCOME_PAYMENT_TYPES.has(canonicalPaymentType(type))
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
) {
  const providerById = providerByIdMap(snapshot?.providers ?? [])
  const accounts = new Map(snapshot?.providerAccounts.map((a) => [a.id, a]))
  const base = snapshot?.settings[0]?.baseCurrency || 'RUB'
  function transactionCurrency(row: Payment | BalanceLedgerRow) {
    if (row.currency?.trim()) return toIsoCurrency(row.currency)
    const account = accounts.get(row.providerAccountId)
    return toIsoCurrency(account ? effectiveAccountBalanceCurrency(account, providerById.get(account.providerId), base) : base)
  }
  const transactionValue: TransactionValue = (row) => {
    const account = accounts.get(row.providerAccountId)
    const provider = account && providerById.get(account.providerId)
    const converted = convertWithProviderRate(row.amount, transactionCurrency(row), provider, snapshot?.settings ?? null, rates)
    return converted.source === 'no-rates' ? NaN : converted.value
  }
  return { accounts, providerById, transactionCurrency, transactionValue }
}

function monthBuckets<T extends Payment | BalanceLedgerRow>(
  rows: T[],
  year: number,
  transactionValue: TransactionValue,
  include: (row: T) => boolean,
  byMonth = Array.from({ length: 12 }, () => 0),
): number[] {
  for (const row of rows) {
    if (!include(row)) continue
    const date = calendarDate(row.date)
    if (!date || date.getFullYear() !== year) continue
    byMonth[date.getMonth()]! += transactionValue(row)
  }
  return byMonth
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
): number[] {
  const years = new Set<number>()

  for (const p of payments) {
    if (!isExpensePayment(p.type)) continue
    const year = yearFromDateString(p.date)
    if (year != null) years.add(year)
  }

  for (const row of balanceLedger) {
    if (row.direction !== 'debit') continue
    const year = yearFromDateString(row.date)
    if (year != null) years.add(year)
  }

  years.add(new Date().getFullYear())
  return Array.from(years).sort((a, b) => b - a)
}

export function aggregatePaymentsByMonthYear(
  payments: Payment[],
  year: number,
  transactionValue: TransactionValue,
  filter: PaymentChartFilter = 'all',
): { month: string; amount: number }[] {
  return bucketsToRows(monthBuckets(payments, year, transactionValue, (p) => filter === 'all' || isExpensePayment(p.type)))
}

export function aggregateEstimatedVpsBurnByMonthYear(
  vps: Vps[],
  providers: Provider[],
  year: number,
  settings: Settings[],
  ratesData: RatesData | null,
): { month: string; amount: number }[] {
  const providerById = providerByIdMap(providers)
  const now = new Date()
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
  transactionValue = transactionAmounts({ settings, providers, providerAccounts: [] }, ratesData).transactionValue,
): { rows: { month: string; amount: number }[]; mode: DashboardExpenseChartMode } {
  const combined = monthBuckets(payments, year, transactionValue, (p) => isExpensePayment(p.type))
  monthBuckets(balanceLedger, year, transactionValue, (row) => row.direction === 'debit', combined)
  const rows = bucketsToRows(combined)

  if (combined.some((amount) => amount !== 0)) {
    return { rows, mode: 'actual' }
  }

  const estimated = aggregateEstimatedVpsBurnByMonthYear(
    vps,
    providers,
    year,
    settings,
    ratesData,
  )
  if (estimated.some((row) => row.amount !== 0)) {
    return { rows: estimated, mode: 'estimate' }
  }

  return { rows, mode: 'actual' }
}
