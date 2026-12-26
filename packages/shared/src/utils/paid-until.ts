import { accountBalanceApi, accountBalanceCurrency } from './account-balance.js'
import { convertWithProviderRate, vpsTariffComparableDailyRate, type Provider, type RatesData } from './billing.js'
import { toIsoCurrency } from './currency.js'

export interface PaidUntilVps {
  id: string
  status?: string | null
  providerAccountId?: string | null
  tariffType?: string | null
  dailyRate?: number | string | null
  monthlyRate?: number | string | null
  paidUntil?: string | null
  currency?: string | null
}

export interface PaidUntilAccount {
  id: string
  providerId?: string | null
  billingMode?: string | null
  currency?: string | null
  balanceCurrency?: string | null
  balance_currency?: string | null
  balanceUpdatedAt?: string | null
  balance_api?: number | null
  balanceApi?: number | null
}

export interface PaidUntilPayment {
  vpsId?: string | null
  type?: string | null
  amount?: number | string | null
}

export interface PaidUntilLedgerRow {
  /** У агрегатов SQL дата уже учтена. */
  date?: string | null
  providerAccountId?: string | null
  direction?: string | null
  currency?: string | null
  amount?: number | string | null
}

export interface PaidUntilContext {
  vps: PaidUntilVps[]
  providerAccounts: PaidUntilAccount[]
  providers?: (Provider & { id: string })[]
  settings?: { baseCurrency?: string | null }[]
  rates?: RatesData | null
  payments?: PaidUntilPayment[]
  balanceLedger: PaidUntilLedgerRow[]
  estimates?: ReadonlyMap<string, { amount: number | null; currency: string | null }>
  now?: Date
}

export function localDateKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** Срок оплаты без времени — календарная дата, её нельзя сдвигать на часовой пояс UTC. */
export function calendarDate(value?: string | null): Date | null {
  if (!value) return null
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(value)
  if (!match) return null
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  if (d.getDate() !== Number(match[3]) || d.getMonth() !== Number(match[2]) - 1) return null
  if (value.length === 10) return d
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return null
  date.setHours(0, 0, 0, 0)
  return date
}

export function calendarDaysBetween(date: Date, now: Date): number {
  const day = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())
  return (day(date) - day(now)) / 86_400_000
}

function accountCurrency(a: PaidUntilAccount): string | undefined {
  const cur = a.currency?.trim() || a.balance_currency?.trim() || a.balanceCurrency?.trim()
  return cur ? toIsoCurrency(cur) : undefined
}

export function ledgerBalances(accounts: PaidUntilAccount[], rows: PaidUntilLedgerRow[], now = new Date()) {
  const currencies = new Map(accounts.map((a) => [a.id, accountCurrency(a)]))
  const inferred = new Map<string, string>()
  const balances = new Map<string, number>()
  for (const row of rows) {
    const id = row.providerAccountId
    if (!id || !currencies.has(id) || (row.direction !== 'credit' && row.direction !== 'debit')) continue
    if (row.date != null) {
      const date = calendarDate(row.date)
      if (!date || date > now) continue
    }
    const cur = row.currency?.trim() ? toIsoCurrency(row.currency) : undefined
    if (cur && currencies.get(id) && currencies.get(id) !== cur) continue
    if (cur && !currencies.get(id)) {
      if (inferred.has(id) && inferred.get(id) !== cur) {
        currencies.delete(id)
        balances.delete(id)
        continue
      }
      inferred.set(id, cur)
    }
    const amount = Number(row.amount)
    if (!Number.isFinite(amount)) continue
    balances.set(id, (balances.get(id) ?? 0) + (row.direction === 'credit' ? amount : -amount))
  }
  return balances
}

export function coveredDays(balance: number, dailyRate: number): number {
  const days = Math.max(0, balance) / dailyRate
  // 0.3 / 0.1 даёт 2.9999999999999996.
  return Math.floor(days + 1e-9)
}

export function paidUntilForecast(ctx: PaidUntilContext) {
  const { vps, providerAccounts, now = new Date() } = ctx
  const accounts = new Map(providerAccounts.map((a) => [a.id, a]))
  const providers = new Map(ctx.providers?.map((p) => [p.id, p]))
  const settings = ctx.settings?.[0] ?? null
  const dates = new Map<string, Date>()
  let needsRates = false
  const groups = new Map<string, { ids: string[]; rate: number; currency?: string }>()
  for (const item of vps) {
    if (item.status !== 'active') continue
    const date = calendarDate(item.paidUntil)
    if (date) dates.set(item.id, date)
    const account = accounts.get(item.providerAccountId ?? '')
    if (!account) continue
    const daily = item.tariffType === 'daily' ||
      (!item.tariffType && (account.billingMode === 'daily' || Number(item.dailyRate) > 0))
    if (!daily) continue
    const provider = providers.get(account.providerId ?? '')
    const api = accountBalanceApi(account)
    const group = groups.get(account.id) ?? {
      ids: [], rate: 0,
      currency: api == null ? accountCurrency(account)
        : toIsoCurrency(accountBalanceCurrency(account, provider, settings?.baseCurrency || 'RUB')),
    }
    const tariff = item.currency?.trim() || account.currency?.trim()
    const currency = tariff ? toIsoCurrency(tariff) : group.currency
    group.currency ??= currency
    let rate = vpsTariffComparableDailyRate(item)
    // Нулевой остаток не покрывает ни дня при любой положительной ставке.
    const zero = api === 0 && !ctx.estimates?.get(account.id)?.amount
    if (!zero && currency && group.currency && currency !== group.currency) {
      // Приводим ставку к валюте остатка через общую базу. Журнал ведётся в валюте счёта.
      const dailyBase = convertWithProviderRate(rate, currency, provider, settings, ctx.rates ?? null)
      const unitBase = convertWithProviderRate(1, group.currency, provider, settings, ctx.rates ?? null)
      const missing = dailyBase.source === 'no-rates' || unitBase.source === 'no-rates'
      if (api != null && missing) needsRates = true
      rate = api == null || missing ? NaN : dailyBase.value / unitBase.value
    }
    group.rate += rate > 0 && Number.isFinite(rate) && currency !== 'XXX' ? rate : NaN
    group.ids.push(item.id)
    groups.set(account.id, group)
  }

  let ledger: Map<string, number> | undefined
  for (const [id, group] of groups) {
    if (!(group.rate > 0)) continue
    const account = accounts.get(id)!
    const api = accountBalanceApi(account)
    if (api == null) {
      ledger ??= ledgerBalances(providerAccounts.map((a) => ({
        ...a, currency: groups.get(a.id)?.currency ?? a.currency,
      })), ctx.balanceLedger, now)
    }
    const estimate = api != null ? ctx.estimates?.get(id) : undefined
    const estimated = estimate?.currency === group.currency ? estimate?.amount : null
    const balance = estimated ?? api ?? ledger?.get(id)
    if (balance == null) continue
    const asOf = estimated == null && api != null ? calendarDate(account.balanceUpdatedAt) ?? now : now
    const date = new Date(asOf.getFullYear(), asOf.getMonth(), asOf.getDate() + coveredDays(balance, group.rate))
    if (Number.isFinite(date.getTime())) {
      for (const vpsId of group.ids) dates.set(vpsId, date)
    }
  }
  return { dates, needsRates }
}

export function paidUntilDates(ctx: PaidUntilContext): Map<string, Date> {
  return paidUntilForecast(ctx).dates
}

export function getPaidUntilDate(item: PaidUntilVps, ctx: PaidUntilContext): Date | null {
  return paidUntilDates(ctx).get(item.id) ?? null
}
