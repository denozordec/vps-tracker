import type { VpsCoverage } from '@cfdm/shared/utils/coverage'
import type { expenseForecast } from '@cfdm/shared/utils/forecast'
import { shiftDay, sumKnown } from '@cfdm/shared/utils/planning'
import { localDateKey } from '@/lib/format'
import { NO_PROJECT_KEY, projectLookup } from '@/lib/project-analytics'
import type { DataSnapshot } from '@/types/entities'

type Forecast = ReturnType<typeof expenseForecast>
type Row = Forecast['rows'][number]
export type BudgetGroup = 'vps' | 'account' | 'project'

function balanceSource(row: Row) {
  return row.balance?.source === 'ledger' ? 'Журнал' : row.balance?.source === 'api' ? 'API' : ''
}

export function planningSelection(data: DataSnapshot, filters: Record<string, string | undefined>) {
  const projectFor = projectLookup(data.serverProjects ?? [])
  const accounts = new Map(data.providerAccounts.map(a => [a.id, a.name]))
  const selected = new Map<string, { vps: string; project: string; projectId: string; account: string }>()
  for (const vps of data.vps) {
    const project = projectFor(vps)
    const projectId = project?.id || vps.projectId || vps.project?.trim() || NO_PROJECT_KEY
    if (filters.accountId && vps.providerAccountId !== filters.accountId) continue
    if (filters.providerId && vps.providerId !== filters.providerId) continue
    if (filters.projectId && projectId !== filters.projectId) continue
    if (filters.vpsId && vps.id !== filters.vpsId) continue
    selected.set(vps.id, {
      vps: vps.dns || vps.ip || vps.id, project: project?.name || vps.project || 'Без проекта', projectId,
      account: accounts.get(vps.providerAccountId) || vps.providerAccountId || 'Без аккаунта',
    })
  }
  return selected
}

export type PlanningSelection = ReturnType<typeof planningSelection>

export function budgetTotals(rows: Row[]) {
  return {
    cost: sumKnown(rows.map(r => r.cost)), due: sumKnown(rows.map(r => r.due)), topUp: sumKnown(rows.map(r => r.topUp)),
    comparable: sumKnown(rows.map(r => r.comparable)), month: sumKnown(rows.map(r => r.month)),
  }
}

export function budgetGroups(rows: Row[], selected: PlanningSelection, group: BudgetGroup) {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const key = group === 'account' ? row.accountId : group === 'project' ? selected.get(row.id)!.projectId : row.id
    const list = groups.get(key) ?? []
    list.push(row)
    groups.set(key, list)
  }
  return Array.from(groups, ([id, entries]) => {
    const name = selected.get(entries[0].id)!
    const reasons = [...new Set(entries.flatMap(row => [...row.reasons, row.balanceReason]).filter(Boolean))]
    const sources = new Set(entries.filter(row => row.balance?.asOf && balanceSource(row))
      .map(row => balanceSource(row) + ' · ' + row.balance?.asOf))
    return { id, label: name[group], count: entries.length, name, reasons, sources: [...sources].join(', '), ...budgetTotals(entries) }
  })
}

export function budgetCsvRows(
  report: Forecast, rows: Row[], selected: PlanningSelection, coverage: VpsCoverage, currency: string,
) {
  const month = localDateKey(report.month.start).slice(0, 7)
  return rows.map(row => {
    const name = selected.get(row.id)!
    return {
      'ID VPS': row.id, VPS: name.vps, 'ID аккаунта': row.accountId, Аккаунт: name.account, Проект: name.project,
      С: localDateKey(report.start), По: localDateKey(shiftDay(report.end, -1)), Валюта: currency,
      'Оценка за 30 дней': row.comparable ?? '', ['Оценка за ' + month]: row.month ?? '',
      'Стоимость услуг': row.cost ?? '', 'К оплате': row.due ?? '', 'К пополнению': row.topUp ?? '',
      'Источник остатка': balanceSource(row), 'Дата остатка': row.balance?.asOf ?? '',
      'Учтено VPS': coverage.included, 'Всего VPS': coverage.total, 'Покрытие, %': coverage.percent ?? '',
      'Ограничения': [...row.reasons, row.balanceReason].filter(Boolean).join(', '),
    }
  })
}
