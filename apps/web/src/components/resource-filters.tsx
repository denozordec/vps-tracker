import { FilterButton } from './inventory-filters'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { ListFiltersBar } from '@/components/list-filters-bar'
import { Filters, type Filter, type FilterFieldConfig } from '@/components/reui/filters'
import { buildDefaultVpsFilters } from '@/components/vps-filters'
import { RU_FILTER_I18N } from '@/lib/filter-i18n'
import { NO_PROJECT_KEY } from '@/lib/project-analytics'
import type { Allocation, GroupBy } from '@/lib/resource-allocation'
import type { Provider } from '@/types/entities'

const thresholds = [
  ['minVcpu', 'vcpu', 'vCPU', ''],
  ['minRamGb', 'ramGb', 'RAM', ' ГБ'],
  ['minDiskGb', 'diskGb', 'Диск', ' ГБ'],
] as const

export function resourceFilterState(search: string, filters: Filter<string>[]) {
  const state = buildDefaultVpsFilters()
  state.search = search
  for (const { field, values } of filters) {
    if (field === 'project' || field === 'providerId' || field === 'country') state[field] = values
    if (field === 'minVcpu' || field === 'minRamGb' || field === 'minDiskGb') {
      state[field] = values[0] ? Number(values[0]) : null
    }
  }
  return state
}

export function ResourceFilters({ allocation, by, onGroup, providers, search, onSearch, filters, onChange }: {
  allocation: Allocation
  by: GroupBy
  onGroup: (field: GroupBy) => void
  providers: Provider[]
  search: string
  onSearch: (search: string) => void
  filters: Filter<string>[]
  onChange: (filters: Filter<string>[]) => void
}) {
  const { active, rows } = allocation
  const names = [...new Set(active.map(v => v.project || NO_PROJECT_KEY))].sort()
  const countries = [...new Set(active.map(v => v.country?.trim() || '').filter(Boolean))].sort()
  const menus = [
    ['project', 'Проект', names.map(value => ({ value, label: value === NO_PROJECT_KEY ? 'Без проекта' : value }))],
    ['providerId', 'Хостер', providers.filter(p => active.some(v => v.providerId === p.id)).map(p => ({ value: p.id, label: p.name }))],
    ['country', 'Страна', countries.map(value => ({ value, label: value }))],
  ] as const
  const fields: FilterFieldConfig<string>[] = [
    ...menus.map(([key, label, options]) => ({
      key, label, options, type: 'multiselect' as const, searchable: true,
      defaultOperator: 'is_any_of', operators: [{ value: 'is_any_of', label: 'любое из' }],
    })),
    ...thresholds.map(([key, field, label, unit]) => ({
      key, label, type: 'select' as const,
      defaultOperator: 'gte', operators: [{ value: 'gte', label: '≥' }],
      options: [...new Set(active.map(v => v[field]))].filter(n => n > 0).sort((a,b) => a - b)
        .map(n => ({ value: String(n), label: n + unit })),
    })),
  ]
  return (
    <ListFiltersBar
      tabs={<CountedLineTabs className="table-status" listClassName="list-status-tabs"
        tabs={[
          { id: 'project', label: 'По проектам', count: new Set(rows.map(v => v.project)).size },
          { id: 'providerId', label: 'По хостерам', count: new Set(rows.map(v => v.providerId)).size },
        ]}
        value={by} onValueChange={id => { if (id === 'project' || id === 'providerId') onGroup(id) }} />}
      search={{ value: search, onChange: onSearch, placeholder: 'DNS, IP или назначение…' }}
      controls={<Filters className="contents" filters={filters} fields={fields} onChange={onChange}
        i18n={RU_FILTER_I18N} size="sm" allowMultiple={false}
        trigger={<FilterButton />} />}
      shown={rows.length}
      total={active.length}
      showReset={filters.length > 0}
      onReset={() => { onChange([]); onSearch('') }}
    />
  )
}
