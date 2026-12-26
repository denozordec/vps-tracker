import { isFreeTariff, roundMoney, type RatesData } from './billing.js'
import { financeOperations, isExpense, transactionAmounts, type FinanceOperation, type FxMode } from './finance.js'
import { calendarDate, calendarDaysBetween } from './paid-until.js'
import { baseValue, calendarCost, groupTariffs, shiftDay, sumKnown, tariffIntervals, unknownBilling, type PlanningSnapshot, type TariffChange } from './planning.js'

export function costVariance(expected: number | null, actual: number | null) {
  const difference = actual != null && expected != null ? roundMoney(actual - expected) : null
  return { difference, percent: expected && difference != null ? roundMoney(100 * difference / expected) : null }
}

type Charge = { row: FinanceOperation; amount: number | null; limitation?: string }

/** Обе даты выбора включены. Предоплату распределяем по дням услуги, даже если платёж был до начала отчёта. */
export function reconcileCosts(
  data: PlanningSnapshot, rates: RatesData | null, history: TariffChange[],
  from: Date, until: Date, today: Date, mode: FxMode = 'current',
) {
  const start = shiftDay(from, 0)
  const end = shiftDay(until, 1)
  const tariffs = groupTariffs(history)
  const money = transactionAmounts(data, rates, mode)
  const servers = new Map(data.vps.map(v => [v.id, v]))
  const charges = new Map<string, Charge[]>()
  const unassigned: Charge[] = []
  for (const { row, date } of financeOperations(data.payments, data.balanceLedger, today)) {
    if (!isExpense(row)) continue
    const serviceFrom = calendarDate(row.serviceFrom)
    const serviceUntil = calendarDate(row.serviceUntil)
    const value = money.transactionValue(row)
    const charge: Charge = { row, amount: null }
    if (serviceFrom && serviceUntil && serviceFrom <= serviceUntil) {
      const after = shiftDay(serviceUntil, 1)
      if (after <= start || serviceFrom >= end) continue
      const days = calendarDaysBetween(after < end ? after : end, serviceFrom > start ? serviceFrom : start)
      charge.amount = value * days / calendarDaysBetween(after, serviceFrom)
    } else {
      if (date < start || date >= end) continue
      charge.amount = value
      if (row.serviceFrom || row.serviceUntil || row.type === 'monthly_debit' || row.type === 'direct_vps_payment') {
        charge.limitation = 'Неизвестен период услуги'
      }
    }
    if (!Number.isFinite(value)) {
      charge.amount = null
      charge.limitation = 'Нет курса списания'
    }
    if (!row.vpsId || !servers.has(row.vpsId)) {
      unassigned.push(charge)
      continue
    }
    const items = charges.get(row.vpsId) ?? []
    items.push(charge)
    charges.set(row.vpsId, items)
  }

  const rows = data.vps.map(vps => {
    const provider = money.providerById.get(vps.providerId)
    const operations = charges.get(vps.id) ?? []
    const limitations = new Set<string>()
    const created = calendarDate(vps.createdAt)
    const since = created && created > start ? created : start
    const intervals = tariffIntervals(tariffs.get(vps.id) ?? [], since, end).map(interval => {
      const { change, start, end } = interval
      if (change.billingState === 'free' || isFreeTariff(change)) return { ...interval, amount: 0 }
      if (change.billingState !== 'paid') {
        limitations.add(unknownBilling)
        return { ...interval, amount: null }
      }
      const cost = calendarCost(change, start, end)
      const amount = baseValue(cost, change.currency, provider, data, rates)
      if (amount == null) limitations.add(cost == null ? 'Нет ставки' : !change.currency ? 'Нет валюты' : 'Нет курса тарифа')
      return { ...interval, amount }
    })
    const incomplete = since < end && (!intervals.length || intervals[0].start > since)
    if (incomplete) limitations.add('Неполная история тарифов')
    for (const charge of operations) if (charge.limitation) limitations.add(charge.limitation)
    const expected = incomplete ? null : sumKnown(intervals.map(i => i.amount), 'raw')
    const actual = sumKnown(operations.map(charge => charge.amount), 'raw')
    return {
      id: vps.id, expected, actual, limitations: [...limitations], operations, intervals,
      ...costVariance(expected, limitations.size ? null : actual),
    }
  })
  return { rows, unassigned }
}
