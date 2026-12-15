import { RU_FILTER_I18N } from '@/lib/filter-i18n'
import { useMemo, useState } from 'react'
import { SaveIcon, Trash2Icon } from 'lucide-react'
import { FilterButton } from './inventory-filters'

import { Button } from '@cfdm/ui/components/button'
import { Checkbox } from '@cfdm/ui/components/checkbox'
import { Label } from '@cfdm/ui/components/label'
import { Separator } from '@cfdm/ui/components/separator'
import { InventoryView } from '@/components/reui-kit/inventory'

import { CountedLineTabs } from '@/components/counted-line-tabs'
import { ListFiltersBar } from '@/components/list-filters-bar'
import { ConfirmDialog } from '@/components/confirm-dialog'
import type { DataGridColumnVisibilityOption } from '@/lib/data-grid-column-visibility'
import type { ColumnVisibilityState } from '@tanstack/react-table'

import {
  DateSelector,
  type DateSelectorFilterType,
  type DateSelectorValue,
} from '@/components/reui/date-selector'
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
  type VpsFiltersState,
  buildDefaultVpsFilters,
  hasActiveVpsFilters,
  stateToActiveFilters,
  loadFilterPresets,
  saveFilterPresets,
  type VpsFilterPreset,
} from '@/components/vps-filters'
import { RU_DATE_SELECTOR_I18N } from '@/lib/date-selector-i18n'
import { vpsStatusLabel, tariffTypeLabel, environmentLabel, localDateKey } from '@/lib/format'
import { CountryFlag } from '@/components/country-flag'
import type { Provider, ProviderAccount, Vps } from '@/types/entities'

interface VpsFiltersToolbarProps {
  expiryTabs?: React.ReactNode
  expiryDates?: { label: string; value: string }[]
  filters: VpsFiltersState
  onChange: (next: VpsFiltersState) => void
  providers: Provider[]
  providerAccounts: ProviderAccount[]
  vps: Vps[]
  statusCandidates: Vps[]
  countryOptions: { value: string; label: string; code?: string }[]
  cityOptions: { value: string; label: string }[]
  projectNameOptions: string[]
  shownCount: number
  totalCount: number
  columnVisibilityOptions?: DataGridColumnVisibilityOption[]
  columnVisibility?: ColumnVisibilityState
  onColumnVisibilityChange?: (columnId: string, visible: boolean) => void
}

function toDateSelectorValue(values: string[], operator: string): DateSelectorValue {
  return {
    period: 'day',
    operator: (operator as DateSelectorFilterType) || 'before',
    startDate: values[0] ? new Date(values[0] + 'T00:00:00') : undefined,
    endDate: values[1] ? new Date(values[1] + 'T00:00:00') : undefined,
  }
}

function fromDateSelectorValue(value: DateSelectorValue): string[] {
  const out: string[] = []
  if (value.startDate) out.push(localDateKey(value.startDate))
  if (value.endDate) out.push(localDateKey(value.endDate))
  return out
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

/** Конвертация VpsFiltersState → Filter[] для ReUI Filters. */
function stateToFilters(state: VpsFiltersState): (Filter<string> | Filter<number>)[] {
  const out: (Filter<string> | Filter<number>)[] = []
  if (state.providerId.length) out.push(createFilter<string>('providerId', 'is_any_of', state.providerId))
  if (state.providerAccountId.length) out.push(createFilter<string>('providerAccountId', 'is_any_of', state.providerAccountId))
  if (state.country.length) out.push(createFilter<string>('country', 'is_any_of', state.country))
  if (state.city.length) out.push(createFilter<string>('city', 'is_any_of', state.city))
  if (state.datacenter) out.push(createFilter<string>('datacenter', 'contains', [state.datacenter]))
  if (state.status.length) out.push(createFilter<string>('status', 'is_any_of', state.status))
  if (state.environment.length) out.push(createFilter<string>('environment', 'is_any_of', state.environment))
  if (state.tariffType.length) out.push(createFilter<string>('tariffType', 'is_any_of', state.tariffType))
  if (state.monitoring.length) out.push(createFilter<string>('monitoring', 'is_any_of', state.monitoring))
  if (state.backup.length) out.push(createFilter<string>('backup', 'is_any_of', state.backup))
  if (state.project.length) out.push(createFilter<string>('project', 'is_any_of', state.project))
  if (state.minVcpu != null) out.push(createFilter<number>('minVcpu', 'is', [state.minVcpu]))
  if (state.minRamGb != null) out.push(createFilter<number>('minRamGb', 'is', [state.minRamGb]))
  if (state.minDiskGb != null) out.push(createFilter<number>('minDiskGb', 'is', [state.minDiskGb]))
  if (state.paidUntilStart) {
    const values =
      state.paidUntilEnd && state.paidUntilOperator === 'between'
        ? [state.paidUntilStart, state.paidUntilEnd]
        : [state.paidUntilStart]
    out.push(createFilter<string>('paidUntil', state.paidUntilOperator ?? 'before', values))
  }
  return out
}

/** Конвертация Filter[] → VpsFiltersState (merge с default). */
function filtersToState(filters: Filter[], base: VpsFiltersState): VpsFiltersState {
  const next = buildDefaultVpsFilters()
  next.search = base.search
  next.groupByProject = base.groupByProject
  next.tableCompact = base.tableCompact
  for (const f of filters) {
    switch (f.field) {
      case 'providerId': next.providerId = f.values as string[]; break
      case 'providerAccountId': next.providerAccountId = f.values as string[]; break
      case 'country': next.country = f.values as string[]; break
      case 'city': next.city = f.values as string[]; break
      case 'datacenter': next.datacenter = (f.values[0] as string) ?? ''; break
      case 'status': next.status = f.values as string[]; break
      case 'environment': next.environment = f.values as string[]; break
      case 'tariffType': next.tariffType = f.values as string[]; break
      case 'monitoring': next.monitoring = f.values as string[]; break
      case 'backup': next.backup = f.values as string[]; break
      case 'project': next.project = f.values as string[]; break
      case 'minVcpu': next.minVcpu = (f.values[0] as number) ?? null; break
      case 'minRamGb': next.minRamGb = (f.values[0] as number) ?? null; break
      case 'minDiskGb': next.minDiskGb = (f.values[0] as number) ?? null; break
      case 'paidUntil': {
        next.paidUntilOperator = (f.operator as typeof next.paidUntilOperator) ?? 'before'
        next.paidUntilStart = (f.values[0] as string) ?? null
        next.paidUntilEnd = (f.values[1] as string) ?? null
        break
      }
    }
  }
  return next
}

export function VpsFiltersToolbar({
  expiryTabs,
  expiryDates,
  filters,
  onChange,
  providers,
  providerAccounts,
  vps,
  statusCandidates,
  countryOptions,
  cityOptions,
  projectNameOptions,
  shownCount,
  totalCount,
  columnVisibilityOptions,
  columnVisibility,
  onColumnVisibilityChange,
}: VpsFiltersToolbarProps) {
  const [presets, setPresets] = useState<VpsFilterPreset[]>(() => loadFilterPresets())

  // ReUI keeps the open editor and its focus by filter ID, including empty drafts.
  const [draft, setDraft] = useState<{ state: VpsFiltersState; items: Filter[] }>()
  const reuiFilters = useMemo(() => draft?.state === filters ? draft.items :
    stateToFilters(filters).filter(f => f.field !== 'status' || filters.status.length > 1), [filters, draft])

  const fields = useMemo<(FilterFieldConfig<string> | FilterFieldConfig<number>)[]>(() => {
    const count = (pred: (v: Vps) => boolean) => vps.filter(pred).length

    const providerOpts: FilterOption<string>[] = providers.map((p) => ({
      value: p.id,
      label: p.name,
      metadata: { count: count((v) => v.providerId === p.id) },
    }))

    const accountOpts: FilterOption<string>[] = providerAccounts.map((a) => ({
      value: a.id,
      label: a.name,
      metadata: { count: count((v) => v.providerAccountId === a.id) },
    }))

    const countryOpts: FilterOption<string>[] = countryOptions.map((c) => ({
      value: c.value,
      label: c.label,
      icon: c.code ? <CountryFlag code={c.code} /> : <CountryFlag country={c.value} />,
      metadata: { count: count((v) => (v.country ?? '').trim() === c.value) },
    }))

    const cityOpts: FilterOption<string>[] = cityOptions.map((c) => ({
      value: c.value,
      label: c.label,
      metadata: { count: count((v) => (v.city ?? '').trim() === c.value) },
    }))

    const projectOpts: FilterOption<string>[] = [
      { value: '__none__', label: 'Без проекта', metadata: { count: count((v) => !(v.project ?? '').trim()) } },
      ...projectNameOptions.map((p) => ({
        value: p,
        label: p,
        metadata: { count: count((v) => (v.project ?? '').trim() === p) },
      })),
    ]

    const statusOpts: FilterOption<string>[] = [
      { value: 'active', label: vpsStatusLabel('active') },
      { value: 'paused', label: vpsStatusLabel('paused') },
      { value: 'archived', label: vpsStatusLabel('archived') },
    ]

    const envOpts: FilterOption<string>[] = [
      { value: 'prod', label: environmentLabel('prod') },
      { value: 'dev', label: environmentLabel('dev') },
      { value: 'staging', label: environmentLabel('staging') },
    ]

    const tariffOpts: FilterOption<string>[] = [
      { value: 'monthly', label: tariffTypeLabel('monthly') },
      { value: 'daily', label: tariffTypeLabel('daily') },
    ]

    const onOffOpts: FilterOption<string>[] = [
      { value: 'on', label: 'Включено' },
      { value: 'off', label: 'Выключено' },
    ]

    return [
      { key: 'providerId', label: 'Хостер', type: 'multiselect' as const, options: providerOpts, searchable: true, defaultOperator: 'is_any_of' },
      { key: 'providerAccountId', label: 'Аккаунт', type: 'multiselect' as const, options: accountOpts, searchable: true, defaultOperator: 'is_any_of' },
      { key: 'country', label: 'Страна', type: 'multiselect' as const, options: countryOpts, searchable: true, defaultOperator: 'is_any_of' },
      { key: 'city', label: 'Город', type: 'multiselect' as const, options: cityOpts, searchable: true, defaultOperator: 'is_any_of' },
      { key: 'datacenter', label: 'Дата-центр', type: 'text' as const, placeholder: 'Напр. Frankfurt', defaultOperator: 'contains' },
      { key: 'status', label: 'Статус', type: 'multiselect' as const, options: statusOpts, defaultOperator: 'is_any_of' },
      { key: 'environment', label: 'Окружение', type: 'multiselect' as const, options: envOpts, defaultOperator: 'is_any_of' },
      { key: 'tariffType', label: 'Тариф', type: 'multiselect' as const, options: tariffOpts, defaultOperator: 'is_any_of' },
      { key: 'monitoring', label: 'Мониторинг', type: 'multiselect' as const, options: onOffOpts, defaultOperator: 'is_any_of' },
      { key: 'backup', label: 'Бэкап', type: 'multiselect' as const, options: onOffOpts, defaultOperator: 'is_any_of' },
      { key: 'project', label: 'Проект', type: 'multiselect' as const, options: projectOpts, searchable: true, defaultOperator: 'is_any_of' },
      {
        key: 'paidUntil',
        label: 'Оплачено до',
        type: 'custom' as const,
        defaultOperator: 'before',
        operators: [
          { value: 'before', label: 'до' },
          { value: 'after', label: 'после' },
          { value: 'between', label: 'между' },
          { value: 'is', label: '=' },
        ],
        customRenderer: ({ values, onChange: onCh, operator }: CustomRendererProps<string>) => (
          <div className="p-2">
            <DateSelector
              value={toDateSelectorValue(values, operator)}
              onChange={v => {
                // DateSelector передаёт и исходную дату при синхронизации с фильтром.
                const next = fromDateSelectorValue(v)
                if (values.length !== next.length || next.some((day, i) => day !== values[i])) onCh(next)
              }}
              allowRange={operator === 'between'}
              presetMode={operator as DateSelectorFilterType}
              i18n={RU_DATE_SELECTOR_I18N}
              showTwoMonths={operator === 'between'}
              dayDateFormat="dd.MM.yyyy"
            />
          </div>
        ),
      },
      {
        key: 'minVcpu',
        label: 'vCPU ≥',
        type: 'custom' as const,
        defaultOperator: 'is',
        operators: [{ value: 'is', label: '≥' }],
        customRenderer: ({ values, onChange: onCh }: CustomRendererProps<number>) =>
          renderMinNumberField(0, 32, values, onCh),
      },
      {
        key: 'minRamGb',
        label: 'RAM ≥',
        type: 'custom' as const,
        defaultOperator: 'is',
        operators: [{ value: 'is', label: '≥' }],
        customRenderer: ({ values, onChange: onCh }: CustomRendererProps<number>) =>
          renderMinNumberField(0, 256, values, onCh),
      },
      {
        key: 'minDiskGb',
        label: 'Disk ≥',
        type: 'custom' as const,
        defaultOperator: 'is',
        operators: [{ value: 'is', label: '≥' }],
        customRenderer: ({ values, onChange: onCh }: CustomRendererProps<number>) =>
          renderMinNumberField(0, 2000, values, onCh),
      },
    ]
  }, [providers, providerAccounts, vps, countryOptions, cityOptions, projectNameOptions])

  const handleFiltersChange = (next: Filter[]) => {
    const state = filtersToState(next, filters)
    if (!reuiFilters.some(f => f.field === 'status') && !next.some(f => f.field === 'status')) state.status = filters.status
    setDraft({ state, items: next })
    onChange(state)
  }

  const advanced = fields.filter(field => !expiryTabs || field.key !== 'status').map(field => {
    if (field.key === 'paidUntil' && expiryDates && (!filters.paidUntilStart || filters.paidUntilOperator === 'is')) {
      return { key: 'paidUntil', label: 'Срок', type: 'select' as const, defaultOperator: 'is',
        operators: [{ value: 'is', label: '=' }], options: expiryDates }
    }
    if (field.type === 'multiselect') return { ...field, operators: [{ value: 'is_any_of', label: 'любое из' }] }
    if (field.key === 'datacenter') return { ...field, operators: [{ value: 'contains', label: 'содержит' }] }
    return field
  })
  const hasActive = hasActiveVpsFilters({ ...filters, search: '', tableCompact: false, groupByProject: false,
    status: filters.status.length === 1 ? [] : filters.status })

  const savePreset = () => {
    const name = window.prompt('Имя пресета фильтров', `Пресет ${presets.length + 1}`)
    if (!name) return
    const next = [...presets.filter((p) => p.name !== name), { name, filters }]
    setPresets(next)
    saveFilterPresets(next)
  }

  const applyPreset = (preset: VpsFilterPreset) => {
    onChange({ ...buildDefaultVpsFilters(), ...preset.filters, ...(expiryTabs ? { status: [] } : {}) })
  }

  const deletePreset = (name: string) => {
    const next = presets.filter((p) => p.name !== name)
    setPresets(next)
    saveFilterPresets(next)
  }

  const reset = () => onChange({ ...buildDefaultVpsFilters(), groupByProject: filters.groupByProject, tableCompact: filters.tableCompact })

  return (
    <ListFiltersBar
      tabs={expiryTabs ??
        <CountedLineTabs
          listClassName="list-status-tabs"
          className="table-status"
          tabs={[
            { id: 'all', label: 'Все', count: statusCandidates.length },
            { id: 'active', label: 'Активные', count: statusCandidates.filter((v) => v.status === 'active').length },
            { id: 'paused', label: 'На паузе', count: statusCandidates.filter((v) => v.status === 'paused').length },
            { id: 'archived', label: 'Архив', count: statusCandidates.filter((v) => v.status === 'archived').length },
          ]}
          value={filters.status.join(',') || 'all'}
          onValueChange={(id) => onChange({ ...filters, status: id === 'all' ? [] : [id] })}
        />
      }
      search={{
        name: 'vps-inventory-search',
        placeholder: 'Имя, IP, проект…',
        value: filters.search,
        onChange: search => onChange({ ...filters, search }),
      }}
      controls={
        <>
          <Filters
            className="contents"
            filters={reuiFilters as unknown as Filter[]}
            fields={advanced as unknown as FilterFieldConfig[]}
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
            extra={<label className="flex items-center gap-2">
              <Checkbox checked={filters.groupByProject}
                onCheckedChange={v => onChange({ ...filters, groupByProject: !!v })} />
              <span className="text-sm">Группировать по проекту</span>
            </label>}
          >
            <Separator />

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <Label className="text-xs text-muted-foreground">Пресеты</Label>
                <Button variant="ghost" size="sm" onClick={savePreset} className="h-7 px-2">
                  <SaveIcon className="size-3.5" />
                  Сохранить
                </Button>
              </div>
              {presets.length === 0 ? (
                <p className="text-xs text-muted-foreground">Нет сохранённых пресетов</p>
              ) : (
                <div className="flex flex-col gap-1">
                  {presets.map((p) => (
                    <div
                      key={p.name}
                      className="flex items-center justify-between gap-2 rounded-md px-2 py-1 hover:bg-accent"
                    >
                      <button
                        type="button"
                        onClick={() => applyPreset(p)}
                        className="flex-1 truncate text-start text-sm"
                      >
                        {p.name}
                      </button>
                      <ConfirmDialog
                        title="Удалить пресет?"
                        description={`Пресет «${p.name}» будет удалён без возможности восстановления.`}
                        confirmLabel="Удалить"
                        destructive
                        onConfirm={() => deletePreset(p.name)}
                        trigger={
                          <button
                            type="button"
                            aria-label={`Удалить пресет ${p.name}`}
                            className="text-muted-foreground hover:text-foreground"
                          >
                            <Trash2Icon className="size-3.5" />
                          </button>
                        }
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          </InventoryView>
        </>
      }
      shown={shownCount}
      total={totalCount}
      showReset={hasActive}
      onReset={reset}
    />
  )
}

export { stateToActiveFilters }
