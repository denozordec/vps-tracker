import { InventoryFilters } from '@/components/inventory-filters'
import { ListFiltersBar } from '@/components/list-filters-bar'
import { ToggleGroup, ToggleGroupItem } from '@cfdm/ui/components/toggle-group'
import {
  type AccountFiltersState,
  buildDefaultAccountFilters,
} from '@/components/account-filters'
import { billingModeLabel } from '@/lib/format'
import type { Provider } from '@/types/entities'

const presets = [
  { id: 'all', label: 'Все', short: 'Все' },
  { id: 'syncableOnly', label: 'С синхронизацией', short: 'Синхр.' },
  { id: 'issuesOnly', label: 'С проблемами', short: 'Проблемы' },
  { id: 'lowBalanceOnly', label: 'Низкий баланс', short: 'Мало средств' },
] as const

interface AccountFiltersToolbarProps {
  filters: AccountFiltersState
  onChange: (next: AccountFiltersState) => void
  providers: Provider[]
  counts: Record<typeof presets[number]['id'], number>
  shownCount: number
  totalCount: number
}

export function AccountFiltersToolbar({
  filters,
  onChange,
  providers,
  counts,
  shownCount,
  totalCount,
}: AccountFiltersToolbarProps) {
  const active = presets.filter(({ id }) => id !== 'all' && filters[id]).map(({ id }) => id)

  return (
    <ListFiltersBar
      tabs={
        <ToggleGroup
          multiple
          size="sm"
          spacing={1}
          aria-label="Состояние аккаунтов"
          className="list-status-tabs account-status"
          value={active.length ? active : ['all']}
          onValueChange={(values) => {
            const next = active.length && values.includes('all') ? [] : values
            onChange({
              ...filters,
              syncableOnly: next.includes('syncableOnly'),
              issuesOnly: next.includes('issuesOnly'),
              lowBalanceOnly: next.includes('lowBalanceOnly'),
            })
          }}
        >
          {presets.map(({ id, label, short }) => (
            <ToggleGroupItem key={id} value={id} aria-label={label + ' ' + counts[id]}>
              <span className="account-label">{label}</span>
              <span className="account-short">{short}</span>
              <span className="font-mono text-xs tabular-nums text-muted-foreground">{counts[id]}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
      search={{
        name: 'accounts-search',
        value: filters.search,
        onChange: search => onChange({ ...filters, search }),
        placeholder: 'Название или логин…',
      }}
      controls={
        <InventoryFilters
          fields={[
            { key: 'provider', label: 'Хостер', options: providers.map(p => ({ value: p.id, label: p.name })) },
            { key: 'billing', label: 'Биллинг', options: ['monthly','daily'].map(value => ({ value, label: billingModeLabel(value) })) },
          ]}
          values={{ provider: filters.providerIds[0], billing: filters.billingMode }}
          onChange={(key, value) => onChange(key === 'provider'
            ? { ...filters, providerIds: value ? [value] : [] }
            : { ...filters, billingMode: value === 'daily' || value === 'monthly' ? value : '' })}
        />
      }
      shown={shownCount}
      total={totalCount}
      showReset={!!(filters.providerIds.length || filters.billingMode || active.length > 1)}
      onReset={() => onChange(buildDefaultAccountFilters())}
    />
  )
}
