import { RU_FILTER_I18N } from '@/lib/filter-i18n'
import { useMemo, useState } from 'react'
import { FilterButton } from './inventory-filters'

import { CountedLineTabs } from '@/components/counted-line-tabs'
import { InventoryView } from '@/components/reui-kit/inventory'

import { ListFiltersBar } from '@/components/list-filters-bar'
import type { DataGridColumnVisibilityOption } from '@/lib/data-grid-column-visibility'
import type { ColumnVisibilityState } from '@tanstack/react-table'

import {
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
} from '@/components/reui/number-field'
import {
  Filters,
  createFilter,
  type Filter,
  type FilterFieldConfig,
  type FilterOption,
  type CustomRendererProps,
} from '@/components/reui/filters'
import {
  type TariffFiltersState,
  buildDefaultTariffFilters,
  hasActiveTariffFilters,
} from '@/components/tariff-filters'
import { CountryFlag } from '@/components/country-flag'
import type { ActiveTariff, Provider, ProviderAccount } from '@/types/entities'

interface TariffsFiltersToolbarProps {
  filters: TariffFiltersState
  onChange: (next: TariffFiltersState) => void
  providers: Provider[]
  providerAccounts: ProviderAccount[]
  tariffs: ActiveTariff[]
  countryOptions: { value: string; label: string; code?: string }[]
  locationOptions: { value: string; label: string }[]
  diskTypeOptions: string[]
  currencyOptions: string[]
  candidates: ActiveTariff[]
  shownCount: number
  totalCount: number
  columnVisibilityOptions?: DataGridColumnVisibilityOption[]
  columnVisibility?: ColumnVisibilityState
  onColumnVisibilityChange?: (columnId: string, visible: boolean) => void
}

function renderMinNumberField(
  min: number,
  max: number,
  values: number[],
  onChange: (v: number[]) => void,
) {
  return (
    <div className="px-2 py-1">
      <NumberField
        value={values[0] ?? null}
        onValueChange={(v) => onChange([v ?? 0])}
        min={min}
        max={max}
        size="sm"
      >
        <NumberFieldGroup>
          <NumberFieldDecrement />
          <NumberFieldInput />
          <NumberFieldIncrement />
        </NumberFieldGroup>
      </NumberField>
    </div>
  )
}

function getTariffProviderId(
  tariff: ActiveTariff,
  providerAccounts: ProviderAccount[],
): string | undefined {
  if (tariff.providerId) return tariff.providerId
  return providerAccounts.find((a) => a.id === tariff.providerAccountId)?.providerId
}

function stateToFilters(state: TariffFiltersState): (Filter<string> | Filter<number>)[] {
  const out: (Filter<string> | Filter<number>)[] = []
  if (state.providerId.length) out.push(createFilter<string>('providerId', 'is_any_of', state.providerId))
  if (state.providerAccountId.length) out.push(createFilter<string>('providerAccountId', 'is_any_of', state.providerAccountId))
  if (state.country.length) out.push(createFilter<string>('country', 'is_any_of', state.country))
  if (state.location.length) out.push(createFilter<string>('location', 'is_any_of', state.location))
  if (state.datacenter) out.push(createFilter<string>('datacenter', 'contains', [state.datacenter]))
  if (state.diskType.length) out.push(createFilter<string>('diskType', 'is_any_of', state.diskType))
  if (state.currency.length) out.push(createFilter<string>('currency', 'is_any_of', state.currency))
  if (state.minVcpu != null) out.push(createFilter<number>('minVcpu', 'is', [state.minVcpu]))
  if (state.minRamGb != null) out.push(createFilter<number>('minRamGb', 'is', [state.minRamGb]))
  if (state.minDiskGb != null) out.push(createFilter<number>('minDiskGb', 'is', [state.minDiskGb]))
  if (state.minPrice != null) out.push(createFilter<number>('minPrice', 'is', [state.minPrice]))
  if (state.maxPrice != null) out.push(createFilter<number>('maxPrice', 'is', [state.maxPrice]))
  return out
}

function filtersToState(filters: Filter[], base: TariffFiltersState): TariffFiltersState {
  const next = buildDefaultTariffFilters()
  next.search = base.search
  next.hideZeroPrice = base.hideZeroPrice
  next.tableCompact = base.tableCompact
  for (const f of filters) {
    switch (f.field) {
      case 'providerId': next.providerId = f.values as string[]; break
      case 'providerAccountId': next.providerAccountId = f.values as string[]; break
      case 'country': next.country = f.values as string[]; break
      case 'location': next.location = f.values as string[]; break
      case 'datacenter': next.datacenter = (f.values[0] as string) ?? ''; break
      case 'diskType': next.diskType = f.values as string[]; break
      case 'currency': next.currency = f.values as string[]; break
      case 'minVcpu': next.minVcpu = (f.values[0] as number) ?? null; break
      case 'minRamGb': next.minRamGb = (f.values[0] as number) ?? null; break
      case 'minDiskGb': next.minDiskGb = (f.values[0] as number) ?? null; break
      case 'minPrice': next.minPrice = (f.values[0] as number) ?? null; break
      case 'maxPrice': next.maxPrice = (f.values[0] as number) ?? null; break
    }
  }
  return next
}

export function TariffsFiltersToolbar({
  filters,
  onChange,
  providers,
  providerAccounts,
  tariffs,
  countryOptions,
  locationOptions,
  diskTypeOptions,
  currencyOptions,
  candidates,
  shownCount,
  totalCount,
  columnVisibilityOptions,
  columnVisibility,
  onColumnVisibilityChange,
}: TariffsFiltersToolbarProps) {
  // Редактор ReUI привязывает фокус к ID даже у ещё не заполненного фильтра.
  const [draft, setDraft] = useState<{ state: TariffFiltersState; items: Filter[] }>()
  const reuiFilters = useMemo(() => draft?.state === filters ? draft.items : stateToFilters(filters), [filters, draft])

  const fields = useMemo<(FilterFieldConfig<string> | FilterFieldConfig<number>)[]>(() => {
    const count = (pred: (t: ActiveTariff) => boolean) => tariffs.filter(pred).length

    const providerOpts: FilterOption<string>[] = providers.map((p) => ({
      value: p.id,
      label: p.name,
      metadata: { count: count((t) => getTariffProviderId(t, providerAccounts) === p.id) },
    }))

    const accountOpts: FilterOption<string>[] = providerAccounts.map((a) => ({
      value: a.id,
      label: a.name,
      metadata: { count: count((t) => t.providerAccountId === a.id) },
    }))

    const countryOpts: FilterOption<string>[] = countryOptions.map((c) => ({
      value: c.value,
      label: c.label,
      icon: c.code ? <CountryFlag code={c.code} /> : <CountryFlag country={c.value} />,
      metadata: { count: count((t) => (t.country ?? '').trim() === c.value) },
    }))

    const locationOpts: FilterOption<string>[] = locationOptions.map((l) => ({
      value: l.value,
      label: l.label,
      metadata: { count: count((t) => (t.location ?? '').trim() === l.value) },
    }))

    const diskTypeOpts: FilterOption<string>[] = diskTypeOptions.map((d) => ({
      value: d,
      label: d,
      metadata: { count: count((t) => (t.diskType ?? '').trim() === d) },
    }))

    const currencyOpts: FilterOption<string>[] = currencyOptions.map((c) => ({
      value: c,
      label: c,
      metadata: { count: count((t) => (t.currency ?? '').trim() === c) },
    }))

    return [
      { key: 'providerId', label: 'Хостер', type: 'multiselect' as const, options: providerOpts, searchable: true, defaultOperator: 'is_any_of' },
      { key: 'providerAccountId', label: 'Аккаунт', type: 'multiselect' as const, options: accountOpts, searchable: true, defaultOperator: 'is_any_of' },
      { key: 'country', label: 'Страна', type: 'multiselect' as const, options: countryOpts, searchable: true, defaultOperator: 'is_any_of' },
      { key: 'location', label: 'Локация', type: 'multiselect' as const, options: locationOpts, searchable: true, defaultOperator: 'is_any_of' },
      { key: 'datacenter', label: 'Дата-центр', type: 'text' as const, placeholder: 'Напр. Frankfurt', defaultOperator: 'contains' },
      { key: 'diskType', label: 'Тип диска', type: 'multiselect' as const, options: diskTypeOpts, searchable: true, defaultOperator: 'is_any_of' },
      { key: 'currency', label: 'Валюта', type: 'multiselect' as const, options: currencyOpts, defaultOperator: 'is_any_of' },
      {
        key: 'minVcpu',
        label: 'vCPU',
        type: 'custom' as const,
        defaultOperator: 'is',
        operators: [{ value: 'is', label: '≥' }],
        customRenderer: ({ values, onChange: onCh }: CustomRendererProps<number>) =>
          renderMinNumberField(0, 32, values, onCh),
      },
      {
        key: 'minRamGb',
        label: 'ОЗУ, ГБ',
        type: 'custom' as const,
        defaultOperator: 'is',
        operators: [{ value: 'is', label: '≥' }],
        customRenderer: ({ values, onChange: onCh }: CustomRendererProps<number>) =>
          renderMinNumberField(0, 256, values, onCh),
      },
      {
        key: 'minDiskGb',
        label: 'Диск, ГБ',
        type: 'custom' as const,
        defaultOperator: 'is',
        operators: [{ value: 'is', label: '≥' }],
        customRenderer: ({ values, onChange: onCh }: CustomRendererProps<number>) =>
          renderMinNumberField(0, 2000, values, onCh),
      },
      {
        key: 'minPrice',
        label: 'Мин. цена',
        type: 'custom' as const,
        defaultOperator: 'is',
        operators: [{ value: 'is', label: '≥' }],
        customRenderer: ({ values, onChange: onCh }: CustomRendererProps<number>) =>
          renderMinNumberField(0, 100_000, values, onCh),
      },
      {
        key: 'maxPrice',
        label: 'Макс. цена',
        type: 'custom' as const,
        defaultOperator: 'is',
        operators: [{ value: 'is', label: '≤' }],
        customRenderer: ({ values, onChange: onCh }: CustomRendererProps<number>) =>
          renderMinNumberField(0, 100_000, values, onCh),
      },
    ]
  }, [providers, providerAccounts, tariffs, countryOptions, locationOptions, diskTypeOptions, currencyOptions])

  const handleFiltersChange = (next: Filter[]) => {
    const state = filtersToState(next, filters)
    setDraft({ state, items: next })
    onChange(state)
  }

  const supportedFields = fields.map(field => {
    if (field.type === 'multiselect') return { ...field, operators: [{ value: 'is_any_of', label: 'любое из' }] }
    if (field.key === 'datacenter') return { ...field, operators: [{ value: 'contains', label: 'содержит' }] }
    return field
  })

  return (
    <ListFiltersBar
      tabs={
        <CountedLineTabs className="table-status" listClassName="list-status-tabs"
          value={filters.hideZeroPrice ? 'priced' : 'all'}
          onValueChange={key => onChange({ ...filters, hideZeroPrice: key === 'priced' })}
          tabs={[
            { id: 'all', label: 'Все', count: candidates.length },
            { id: 'priced', label: 'С ценой', count: candidates.filter(t => (t.monthlyRate ?? 0) > 0).length },
          ]}
        />
      }
      search={{
        name: 'tariffs-search',
        value: filters.search,
        onChange: search => onChange({ ...filters, search }),
        placeholder: 'Название, ID, дата-центр или локация…',
      }}
      controls={
        <>
          <Filters
            className="contents"
            filters={reuiFilters as unknown as Filter[]}
            fields={supportedFields as unknown as FilterFieldConfig[]}
            onChange={handleFiltersChange}
            i18n={RU_FILTER_I18N}
            size="sm"
            allowMultiple={false}
            trigger={<FilterButton />}
          />

          <InventoryView compact={filters.tableCompact}
            onCompact={tableCompact => onChange({ ...filters, tableCompact })}
            options={columnVisibilityOptions ?? []} visibility={columnVisibility ?? {}}
            onVisibility={(id, value) => onColumnVisibilityChange?.(id, value)}
          />
        </>
      }
      shown={shownCount}
      total={totalCount}
      showReset={hasActiveTariffFilters({ ...filters, search: '', tableCompact: false, hideZeroPrice: true })}
      onReset={() => onChange({ ...buildDefaultTariffFilters(), tableCompact: filters.tableCompact })}
    />
  )
}
