import { applyVpsFilters, type VpsFiltersState } from '@/components/vps-filters'
import { convertVpsMonthlyBurnToBase } from '@/lib/format'
import { NO_PROJECT_KEY, projectLookup, sumVpsResources } from '@/lib/project-analytics'
import type { DataSnapshot, RatesData, Vps } from '@/types/entities'

export type GroupBy = 'project' | 'providerId'
export type ResourceRow = Vps & { monthly: number; hoster: string; projectColor?: string | null }
export type Allocation = ReturnType<typeof allocateResources>

function totals(rows: ResourceRow[]) {
  return {
    ...sumVpsResources(rows),
    count: rows.length,
    monthly: rows.reduce((sum, row) => sum + row.monthly, 0),
  }
}

export function allocateResources(data: DataSnapshot, rates: RatesData | null, filters: VpsFiltersState, by: GroupBy) {
  const providers = new Map(data.providers.map(p => [p.id, p]))
  const projectFor = projectLookup(data.serverProjects ?? [])
  const active = data.vps.filter(v => v.status === 'active').map(v => ({
    ...v, project: projectFor(v)?.name ?? v.project?.trim() ?? '',
  }))
  const rows = applyVpsFilters(active, { ...filters, search: filters.search.trim() }).map(v => {
    const provider = providers.get(v.providerId)
    return {
      ...v, hoster: provider?.name ?? 'Без хостера', projectColor: projectFor(v)?.color,
      monthly: convertVpsMonthlyBurnToBase(v, provider, data.settings, rates),
    }
  })
  const buckets = new Map<string, ResourceRow[]>()
  for (const row of rows) {
    const key = by === 'project' ? row.project || NO_PROJECT_KEY : row.providerId
    const bucket = buckets.get(key)
    if (bucket) bucket.push(row)
    else buckets.set(key, [row])
  }
  const groups = Array.from(buckets, ([key, members]) => {
    const first = members[0]
    return {
      key, name: by === 'project' ? first.project || 'Без проекта' : first.hoster,
      color: by === 'project'
        ? first.projectColor || 'var(--muted-foreground)'
        : 'var(--chart-' + (Math.max(0, data.providers.findIndex(p => p.id === key)) % 4 + 1) + ')',
      ...totals(members),
    }
  })
  return { active, rows, groups, total: totals(rows) }
}
