import { convertWithProviderRate, hasTariffRate, roundMoney, type Provider, type RatesData } from './billing.js'
import { toIsoCurrency } from './currency.js'
import type { FinanceOperation } from './finance.js'
import { calendarDate, calendarDaysBetween, type PaidUntilAccount, type PaidUntilVps } from './paid-until.js'

export type Tariff = Pick<PaidUntilVps, 'tariffType' | 'currency' | 'dailyRate' | 'monthlyRate'>
export type TariffChange = Tariff & {
  vpsId: string; effectiveFrom: string; source: string; billingState?: 'paid' | 'free' | 'unknown' | null
}
export const unknownBilling = 'Неизвестны условия начисления'
export type PlanningSnapshot = {
  vps: (PaidUntilVps & { providerId: string; providerAccountId: string; createdAt?: string | null })[]
  providers: (Provider & { id: string })[]
  providerAccounts: (PaidUntilAccount & { providerId: string })[]
  settings: { baseCurrency?: string | null }[]
  payments: FinanceOperation[]
  balanceLedger: FinanceOperation[]
}

export function shiftDay(day: Date, count: number) {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + count)
}

export function calendarMonth(day: Date) {
  return {
    start: new Date(day.getFullYear(), day.getMonth(), 1),
    end: new Date(day.getFullYear(), day.getMonth() + 1, 1),
  }
}

/** Полуинтервал [start, end). Для бюджета делим месячную ставку на календарные дни соответствующего месяца. */
export function calendarCost(tariff: Tariff, start: Date, end: Date): number | null {
  const daily = tariff.tariffType === 'daily'
  const value = Number(daily ? tariff.dailyRate : tariff.monthlyRate)
  if (!hasTariffRate(tariff, true) || !(end > start)) return null
  if (daily) return value * calendarDaysBetween(end, start)
  let amount = 0
  for (let cursor = start; cursor < end;) {
    const month = calendarMonth(cursor)
    const next = month.end < end ? month.end : end
    amount += value * calendarDaysBetween(next, cursor) / calendarDaysBetween(month.end, month.start)
    cursor = next
  }
  return amount
}

export function baseValue(amount: number | null, currency: string | null | undefined, provider: Provider | undefined,
  data: PlanningSnapshot, rates: RatesData | null) {
  if (amount == null || !Number.isFinite(amount) || !currency?.trim() || toIsoCurrency(currency) === 'XXX') return null
  const result = convertWithProviderRate(amount, currency, provider, data.settings, rates)
  return result.source === 'no-rates' || !Number.isFinite(result.value) ? null : result.value
}

export function groupTariffs(changes: TariffChange[]) {
  const groups = new Map<string, TariffChange[]>()
  for (const change of changes) {
    const rows = groups.get(change.vpsId) ?? []
    rows.push(change)
    groups.set(change.vpsId, rows)
  }
  for (const rows of groups.values()) rows.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
  return groups
}

export function tariffIntervals(changes: TariffChange[], start: Date, end: Date) {
  const intervals: { change: TariffChange; start: Date; end: Date }[] = []
  if (start >= end) return intervals
  for (let i = 0; i < changes.length; i++) {
    const change = changes[i]
    const date = calendarDate(change.effectiveFrom)
    const next = calendarDate(changes[i + 1]?.effectiveFrom) ?? end
    if (!date || date >= end || next <= start) continue
    intervals.push({ change, start: date < start ? start : date, end: next > end ? end : next })
  }
  return intervals
}

export function sumKnown(values: (number | null)[], precision: 'money' | 'raw' = 'money') {
  let total = 0
  for (const value of values) {
    if (value == null || !Number.isFinite(value)) return null
    total += value
  }
  return precision === 'raw' ? total : roundMoney(total)
}
