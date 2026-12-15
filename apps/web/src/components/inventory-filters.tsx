import { FilterIcon } from 'lucide-react'
import { Button } from '@cfdm/ui/components/button'
import { Filters, type Filter } from '@/components/reui/filters'
import { RU_FILTER_I18N } from '@/lib/filter-i18n'
import { DataHint } from './data-hint'

export function FilterButton(props: React.ComponentProps<typeof Button>) {
  return (
    <DataHint tip="Фильтры">
      <span className="inline-flex">
        <Button type="button" variant="ghost" size="icon" aria-label="Фильтры" {...props}><FilterIcon /></Button>
      </span>
    </DataHint>
  )
}

export interface InventoryField {
  key: string
  label: string
  options: { value: string; label: string }[]
}

export function InventoryFilters({ fields, values, onChange }: {
  fields: readonly InventoryField[]
  values: Record<string, string | undefined>
  onChange: (key: string, value: string | undefined) => void
}) {
  const available = fields.filter(f => f.options.length || values[f.key])
  if (!available.length) return null
  const filters: Filter<string>[] = available.flatMap(({ key }) => {
    const value = values[key]
    return value ? [{ id: key, field: key, operator: 'is', values: [value] }] : []
  })
  return (
    <Filters<string> className="contents" filters={filters} i18n={RU_FILTER_I18N} size="sm" allowMultiple={false}
      fields={available.map(field => ({
        ...field, type: 'select', searchable: true, operators: [{ value: 'is', label: 'равно' }],
      }))}
      onChange={next => {
        for (const { key } of available) {
          const value = next.find(f => f.field === key)?.values[0]
          if (value !== (values[key] || undefined)) {
            onChange(key, value)
            return
          }
        }
      }}
      trigger={<FilterButton />}
    />
  )
}
