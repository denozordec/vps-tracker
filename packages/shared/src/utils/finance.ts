import { effectiveAccountBalanceCurrency } from './account-balance.js'
import { convertWithProviderRate, type Provider, type RatesData } from './billing.js'
import { toIsoCurrency } from './currency.js'
import { calendarDate, type PaidUntilAccount } from './paid-until.js'

export type FxMode = 'current' | 'historical'

export interface FinanceOperation {
  id: string
  spaceId?: string
  type: string
  providerAccountId?: string | null
  vpsId?: string | null
  direction?: string | null
  date: string
  amount: number
  currency?: string | null
  fxBase?: string | null
  fxRate?: number | null
  fxDate?: string | null
  fxSource?: string | null
  serviceFrom?: string | null
  serviceUntil?: string | null
}

export function canonicalPaymentType(type: string): string {
  const key = String(type ?? '').trim()
  return key === 'topup' ? 'provider_balance_topup' : key
}

export function isExpensePayment(type: string): boolean {
  return canonicalPaymentType(type) !== 'provider_balance_topup'
}

export function isExpense(row: Pick<FinanceOperation, 'type' | 'direction'>): boolean {
  return 'direction' in row ? row.direction === 'debit' : isExpensePayment(row.type)
}

/** Only timestamps move with the viewer's time zone. The stored quote day stays unchanged. */
export function financeDay(zone: string) {
  const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
  return (input: string) => {
    if (input.length === 10) return input
    const date = new Date(input)
    return Number.isFinite(date.getTime()) ? fmt.format(date) : null
  }
}

/** У платежа приоритет над его отражением в журнале. Связь с VPS может быть только у движения. */
export function financeOperations<P extends FinanceOperation, L extends FinanceOperation>(
  payments: readonly P[], ledger: readonly L[], today: Date, start?: Date, end = today,
) {
  const rows: { row: P | L; date: Date }[] = []
  const byId = new Map<string, { row: P; date: Date }>()
  const days = new Map<string, Date | null>()
  function posted(input: string) {
    let date = days.get(input)
    if (date === undefined) {
      date = calendarDate(input)
      if (date && date > today) date = null
      days.set(input, date)
    }
    return date
  }
  // IDs are unique within each journal. A posted payment outside the period still owns its mirror.
  for (const row of payments) {
    const date = posted(row.date)
    if (!date) continue
    const payment = { row, date }
    byId.set(row.id, payment)
    if ((!start || date >= start) && date <= end) rows.push(payment)
  }
  for (const row of ledger) {
    const date = posted(row.date)
    if (!date) continue
    const payment = byId.get(row.id)
    if (!payment || payment.row.spaceId !== row.spaceId ||
      (payment.row.providerAccountId || '') !== (row.providerAccountId || '') || isExpense(payment.row) !== isExpense(row)) {
      if ((!start || date >= start) && date <= end) rows.push({ row, date })
      continue
    }
    if (!payment.row.vpsId && row.vpsId) payment.row = { ...payment.row, vpsId: row.vpsId }
    if (!payment.row.serviceFrom && !payment.row.serviceUntil && row.serviceFrom && row.serviceUntil) {
      payment.row = { ...payment.row, serviceFrom: row.serviceFrom, serviceUntil: row.serviceUntil }
    }
  }
  return rows
}

export function transactionAmounts<A extends PaidUntilAccount, P extends Provider & { id: string }>(
  snapshot: {
    settings: { baseCurrency?: string | null }[]
    providerAccounts: A[]
    providers: P[]
  } | undefined,
  rates: RatesData | null,
  mode: FxMode = 'current',
  onMissingRate?: () => void,
) {
  const providerById = new Map(snapshot?.providers.map(p => [p.id, p]))
  const accounts = new Map(snapshot?.providerAccounts.map(a => [a.id, a]))
  const base = toIsoCurrency(snapshot?.settings[0]?.baseCurrency || 'RUB')
  function transactionCurrency(row: FinanceOperation) {
    if (row.currency?.trim()) return toIsoCurrency(row.currency)
    if (mode === 'historical') return row.fxSource === 'identity' && row.fxBase ? toIsoCurrency(row.fxBase) : 'XXX'
    const account = accounts.get(row.providerAccountId ?? '')
    return account ? toIsoCurrency(effectiveAccountBalanceCurrency(account, providerById.get(account.providerId ?? ''), base)) : base
  }
  function transactionRate(row: FinanceOperation): number | null {
    if (mode === 'historical') {
      const rate = row.fxRate
      if (row.fxBase === base && rate != null && Number.isFinite(rate) && rate > 0) return rate
      // Текущая валюта счёта не подтверждает валюту старого платежа.
      return row.currency?.trim() && toIsoCurrency(row.currency) === base ? 1 : null
    }
    const from = transactionCurrency(row)
    if (from === base) return 1
    const account = accounts.get(row.providerAccountId ?? '')
    const provider = account && providerById.get(account.providerId ?? '')
    const result = convertWithProviderRate(1, from, provider, snapshot?.settings ?? null, rates)
    if (result.source !== 'no-rates') return result.value
    if (row.amount !== 0) onMissingRate?.()
    return null
  }
  function transactionValue(row: FinanceOperation) {
    return row.amount === 0 ? 0 : row.amount * (transactionRate(row) ?? NaN)
  }
  return { accounts, providerById, base, mode, transactionCurrency, transactionRate, transactionValue }
}
