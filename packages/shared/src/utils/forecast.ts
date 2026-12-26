import type { FinancialPlan } from '../contracts/financial-plan.js'
import { convertVpsMonthlyBurnToBase, hasTariffRate, type RatesData } from './billing.js'
import { coverageLabels, vpsCoverage } from './coverage.js'
import type { EstimatedBalance } from './estimated-balance.js'
import { calendarDate, localDateKey } from './paid-until.js'
import { baseValue, calendarCost, calendarMonth, shiftDay, sumKnown, type PlanningSnapshot } from './planning.js'

export const forecastHorizons = [7, 30, 90, 365] as const

/** Дата продления входит в расчёт. В коротком месяце используем последний день, сохраняя исходный якорь. */
function renewalCount(date: Date, start: Date, end: Date) {
  const anchor = date < start ? start : date
  let count = 0
  for (let next = anchor; next < end;) {
    count++
    const month = anchor.getMonth() + count
    const last = new Date(anchor.getFullYear(), month + 1, 0).getDate()
    next = new Date(anchor.getFullYear(), month, Math.min(last, anchor.getDate()))
  }
  return count
}

export function expenseForecast(
  data: PlanningSnapshot, rates: RatesData | null, estimates: ReadonlyMap<string, EstimatedBalance>,
  plans: FinancialPlan[], today: Date, horizon: typeof forecastHorizons[number], selectedMonth: Date,
) {
  const start = shiftDay(today, 0)
  const end = shiftDay(start, horizon)
  const month = calendarMonth(selectedMonth)
  const providers = new Map(data.providers.map(p => [p.id, p]))
  const coverage = vpsCoverage(data, rates, true)
  const issues = new Map<string, string[]>()
  for (const reason of Object.keys(coverageLabels) as (keyof typeof coverageLabels)[]) {
    for (const id of coverage.missing[reason]) issues.set(id, [...issues.get(id) ?? [], coverageLabels[reason]])
  }
  const rows = data.vps.filter(vps => vps.status === 'active').map(vps => {
    const provider = providers.get(vps.providerId)
    const currency = vps.currency?.trim() || provider?.baseCurrency
    const value = (amount: number | null) => baseValue(amount, currency, provider, data, rates)
    const daily = vps.tariffType === 'daily'
    const date = calendarDate(vps.paidUntil)
    const cost = value(calendarCost(vps, start, end))
    const comparable = convertVpsMonthlyBurnToBase(vps, provider, data.settings, rates)
    const due = daily || cost === 0 ? cost : date && cost != null ? value(Number(vps.monthlyRate) * renewalCount(date, start, end)) : null
    return {
      id: vps.id, accountId: vps.providerAccountId, providerId: vps.providerId, cost, due,
      month: value(calendarCost(vps, month.start, month.end)),
      comparable: currency && Number.isFinite(comparable) && hasTariffRate(vps) ? comparable : null,
      balance: estimates.get(vps.providerAccountId),
      reasons: issues.get(vps.id) ?? [], topUp: null as number | null, balanceReason: '',
    }
  })
  const groups = new Map<string, typeof rows>()
  for (const row of rows) {
    const group = groups.get(row.accountId) ?? []
    group.push(row)
    groups.set(row.accountId, group)
  }

  for (const [id, group] of groups) {
    const estimate = estimates.get(id)
    const provider = providers.get(group[0].providerId)
    const available = baseValue(estimate?.amount ?? null, estimate?.currency, provider, data, rates)
    const due = sumKnown(group.map(row => row.due), 'raw')
    // Распределяем дефицит до фильтрации, точность сохраняем до итогового округления.
    const gap = available == null || due == null ? null : Math.max(0, due - available)
    for (const row of group) {
      if (row.due === 0) row.topUp = 0
      else if (due && gap != null && row.due != null) row.topUp = gap * row.due / due
      else row.balanceReason = due == null ? 'Неполные данные аккаунта' : estimate?.reason || 'Нет остатка или курса'
    }
  }

  const until = localDateKey(end)
  const planned = plans.filter(plan => plan.status === 'planned' && plan.date < until)
  return { start, end, month, rows, planned, coverage }
}
