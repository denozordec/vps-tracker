import { addDays, isSameDay } from 'date-fns'
import { hasTariffRate, roundMoney } from '@cfdm/shared/utils/billing'
import { providerByIdMap } from '@/lib/billmanager'
import {
  convertVpsMonthlyBurnToBase, effectiveVpsTariffCurrency, localDateKey, tariffTypeLabel, vpsTariffRateAmount,
} from '@/lib/format'
import { calendarDaysBetween, paidUntilDates, type PaidUntilContext } from '@/lib/paid-until'
import { NO_PROJECT_KEY, projectLookup } from '@/lib/project-analytics'
import type { DataSnapshot, RatesData, Vps } from '@/types/entities'

export const renewalTones = { overdue: 'Просрочено', soon: 'До 7 дней', later: 'Позже' }

export interface RenewalFilters {
  providerId?: string
  accountId?: string
  projectId?: string
  tone?: string
  date?: Date
  search?: string
}

interface RenewalDay {
  date: Date
  days: number
  tone: keyof typeof renewalTones
  rows: {
    vps: Vps; provider?: string; account?: string; project?: string; currency: string; cost: number
    missing?: 'rate' | 'currency' | 'fx'
  }[]
}

export function buildRenewalSchedule(
  data: DataSnapshot, rates: RatesData | null, today: Date, horizon: number, filters: RenewalFilters = {},
  estimates?: PaidUntilContext['estimates'],
) {
  // Срок суточных VPS зависит от расхода всего аккаунта, включая другие проекты.
  const dates = paidUntilDates({ ...data, rates, now: today, estimates })
  const providers = providerByIdMap(data.providers)
  const accounts = new Map(data.providerAccounts.map(a => [a.id, a.name]))
  const projectFor = projectLookup(data.serverProjects ?? [])
  const byDate = new Map<string, RenewalDay>()
  const undated: Vps[] = []
  const terms = filters.search?.toLowerCase().trim().split(/\s+/).filter(Boolean)
  const tabCounts = { all: 0, overdue: 0, soon: 0, later: 0 }

  for (const vps of data.vps) {
    const date = dates.get(vps.id)
    if (vps.status !== 'active') continue
    if (filters.providerId && vps.providerId !== filters.providerId) continue
    if (filters.accountId && vps.providerAccountId !== filters.accountId) continue
    const project = projectFor(vps)
    if (filters.projectId && (project?.id || vps.projectId || vps.project?.trim() || NO_PROJECT_KEY) !== filters.projectId) continue
    const provider = providers.get(vps.providerId)
    const account = accounts.get(vps.providerAccountId)
    if (terms?.length) {
      const text = [vps.dns, vps.ip, vps.id, account, provider?.name, project?.name || vps.project].join(' ').toLowerCase()
      if (!terms.every(term => text.includes(term))) continue
    }
    if (!date) {
      if (!filters.tone && !filters.date) undated.push(vps)
      continue
    }
    const days = calendarDaysBetween(date, today)
    if (days > horizon) continue
    const tone = days < 0 ? 'overdue' : days <= 7 ? 'soon' : 'later'
    if (!filters.date || isSameDay(date, filters.date)) {
      tabCounts.all++
      tabCounts[tone]++
    }
    if (filters.tone && filters.tone !== tone) continue
    const key = localDateKey(date)
    let group = byDate.get(key)
    if (!group) {
      group = { date, days, tone, rows: [] }
      byDate.set(key, group)
    }
    const currency = vps.currency?.trim() || provider?.baseCurrency?.trim()
      ? effectiveVpsTariffCurrency(vps, provider) : 'XXX'
    const cost = convertVpsMonthlyBurnToBase(vps, provider, data.settings, rates)
    const missing = !hasTariffRate(vps) ? 'rate' : currency === 'XXX' ? 'currency'
      : !Number.isFinite(cost) ? 'fx' : undefined
    group.rows.push({
      vps, provider: provider?.name, account, project: project?.name || vps.project?.trim(),
      currency, missing, cost: missing ? NaN : cost,
    })
  }

  const calendar = [...byDate.values()].sort((a, b) => a.days - b.days)
  const selected = filters.date
  const groups = selected ? calendar.filter(group => isSameDay(group.date, selected)) : calendar
  const rows = groups.flatMap(({ date, days, tone, rows }) => rows.map(row => ({ ...row, date, days, tone })))
  const counts = { overdue: 0, soon: 0, later: 0 }
  const amounts = { overdue: 0, soon: 0, later: 0 }
  let total = 0
  let missingRates = 0
  for (const row of rows) {
    counts[row.tone]++
    amounts[row.tone] += row.cost
    if (!Number.isFinite(row.cost)) missingRates++
    total += row.cost
  }
  return {
    today, end: addDays(today, horizon), calendar, groups, rows, undated, tabCounts, ...counts,
    count: rows.length, total: roundMoney(total), missingRates, baseCurrency: data.settings[0]?.baseCurrency || 'RUB',
    amounts: { overdue: roundMoney(amounts.overdue), soon: roundMoney(amounts.soon), later: roundMoney(amounts.later) },
  }
}

export type RenewalSchedule = ReturnType<typeof buildRenewalSchedule>

export function renewalCsvRows(plan: RenewalSchedule, baseCurrency: string) {
  return plan.rows.map(({ date, days, tone, vps, provider, account, project, currency, cost, missing }) => ({
    'Срок': localDateKey(date), 'Дней до срока': days, 'Срочность': renewalTones[tone],
    'ID VPS': vps.id, 'Сервер': vps.dns || vps.ip || vps.id, IP: vps.ip,
    'Хостер': provider || vps.providerId, 'Аккаунт': account || vps.providerAccountId, 'ID аккаунта': vps.providerAccountId,
    'Проект': project || 'Без проекта', 'Тариф': tariffTypeLabel(vps.tariffType),
    'Ставка': missing === 'rate' ? '' : vpsTariffRateAmount(vps), 'Валюта тарифа': currency === 'XXX' ? '' : currency,
    ['Прогноз за месяц в ' + baseCurrency.toUpperCase()]: Number.isFinite(cost) ? cost : '',
  }))
}
