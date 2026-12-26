import { roundMoney } from '@cfdm/shared/utils/billing'
import { MoneySum } from '@cfdm/shared/utils/money'
import type { financeReport } from './finance-reports'
import { vpsByIdMap } from './project-analytics'
import type { Vps } from '@/types/entities'

export type ExpenseReport = ReturnType<typeof financeReport>
export type CostGroup = 'provider' | 'project' | 'vps'
type Expense = ExpenseReport['current']['expenses'][number]
type Bucket = { key: string; name: string; ip?: string; current: Expense[]; previous: Expense[] }

function sum(entries: Expense[]) {
  const total = new MoneySum()
  for (const { row, rate } of entries) total.add(row.amount, rate)
  return total.rounded()
}

export function costChanges({ current, previous, trend }: ExpenseReport, by: CostGroup, vps: Vps[]) {
  if (!previous) return null
  const missing = [...new Set([...previous.missing, ...current.missing])]
  const incomplete = previous.months.size !== trend.length || current.months.size !== trend.length
  const delta = incomplete || missing.length ? null : roundMoney(current.total - previous.total)
  const servers = vpsByIdMap(vps)
  const groups = new Map<string, Bucket>()
  for (const period of ['previous', 'current'] as const) {
    for (const entry of (period === 'previous' ? previous : current).expenses) {
      const id = 'vpsId' in entry.row ? entry.row.vpsId || '' : ''
      const item = by === 'vps' ? {
        key: id, name: servers.get(id)?.dns || entry.ip || id || 'Без привязки к VPS', ip: entry.ip,
      } : entry[by]
      const group: Bucket = groups.get(item.key) ?? { ...item, current: [], previous: [] }
      group[period].push(entry)
      groups.set(item.key, group)
    }
  }
  let increase = 0
  let decrease = 0
  const rows = [...groups.values()].map(group => {
    const before = sum(group.previous)
    const after = sum(group.current)
    const difference = delta === null ? null : roundMoney(after - before)
    if (difference !== null) {
      increase += Math.max(0, difference)
      decrease += Math.min(0, difference)
    }
    const presence = !group.previous.length ? 'Только сейчас' : !group.current.length ? 'Только ранее' : 'В обоих периодах'
    return { ...group, before, after, difference, presence }
  }).sort((a, b) => Math.abs(b.difference ?? 0) - Math.abs(a.difference ?? 0) || a.name.localeCompare(b.name, 'ru'))
  // При пересчёте валют итог по всем операциям и сумма округлённых групп могут расходиться.
  const rounding = delta === null ? 0 : roundMoney(delta - increase - decrease)
  return { rows, missing, incomplete, delta, increase: roundMoney(increase), decrease: roundMoney(decrease), rounding }
}

export type CostChange = NonNullable<ReturnType<typeof costChanges>>['rows'][number]
