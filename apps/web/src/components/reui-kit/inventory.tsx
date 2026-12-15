import { useMemo, useState, type ReactNode } from 'react'
import { Columns3Icon } from 'lucide-react'
import { Button } from '@cfdm/ui/components/button'
import { Checkbox } from '@cfdm/ui/components/checkbox'
import { Label } from '@cfdm/ui/components/label'
import { Popover, PopoverContent, PopoverTrigger } from '@cfdm/ui/components/popover'
import { Separator } from '@cfdm/ui/components/separator'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { DataHint } from '@/components/data-hint'
import { InventoryFilters } from '@/components/inventory-filters'
import { ListFiltersBar } from '@/components/list-filters-bar'

export interface InventoryOptions<T> {
  placeholder: string
  search: (row: T) => string | (string | number | undefined | null)[]
  facets?: { label: string; value: (row: T) => string }[]
  segments?: { label: string; test: (row: T) => boolean }[]
  tabs?: ReactNode
  controls?: ReactNode
}

type Values = Record<string, string | undefined>

export function inventoryMatches<T>(rows: T[], options: InventoryOptions<T>, query: string, values: Values) {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean)
  const active = options.facets?.filter(f => values[f.label]) ?? []
  if (!tokens.length && !active.length) return rows
  return rows.filter(row => {
    if (!active.every(f => f.value(row) === values[f.label])) return false
    if (!tokens.length) return true
    const text = options.search(row)
    const source = (Array.isArray(text) ? text.join(' ') : text).toLowerCase()
    return tokens.every(token => source.includes(token))
  })
}

export function useInventory<T>(rows: T[], options?: InventoryOptions<T>) {
  const [query, setQuery] = useState('')
  const [values, setValues] = useState<Values>({})
  const [segment, setSegment] = useState('all')
  const candidates = useMemo(() => options ? inventoryMatches(rows, options, query, values) : rows,
    [rows, options, query, values])
  const active = options?.segments?.find(item => item.label === segment)
  const data = useMemo(() => active ? candidates.filter(active.test) : candidates, [active, candidates])
  if (!options) return { data }
  const fields = options.facets?.map(({ label, value }) => ({
    key: label, label,
    options: [...new Set(rows.map(value).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'ru', { numeric: true }))
      .map(value => ({ value, label: value })),
  })) ?? []
  const reset = () => { setQuery(''); setValues({}); setSegment('all') }
  const filtered = Object.values(values).some(Boolean)
  const toolbar = (
    <ListFiltersBar
      tabs={options.tabs ?? <CountedLineTabs className="table-status" listClassName="list-status-tabs"
        value={segment} onValueChange={setSegment}
        tabs={[{ id: 'all', label: 'Все', count: candidates.length },
          ...(options.segments || []).map(s => ({ id: s.label, label: s.label, count: candidates.filter(s.test).length }))]}
      />}
      search={{ value: query, onChange: setQuery, placeholder: options.placeholder }}
      controls={<>
        {options.controls}
        <InventoryFilters fields={fields} values={values} onChange={(key, value) => setValues({ ...values, [key]: value })} />
      </>}
      shown={data.length} total={rows.length} showReset={filtered} onReset={reset}
    />
  )
  return { data, toolbar, reset: (query || active || filtered) && rows.length ? reset : undefined }
}

export function InventoryView({ compact, onCompact, options, visibility, onVisibility, extra, children }: {
  compact: boolean
  onCompact: (compact: boolean) => void
  options: { id: string; label: string }[]
  visibility: Record<string, boolean>
  onVisibility: (id: string, visible: boolean) => void
  extra?: ReactNode
  children?: ReactNode
}) {
  const visible = options.filter(col => visibility[col.id] !== false)
  return (
    <Popover>
      <DataHint tip="Вид и колонки">
        <PopoverTrigger render={<Button type="button" variant="ghost" size="icon" aria-label="Вид"><Columns3Icon /></Button>} />
      </DataHint>
      <PopoverContent align="end" className="max-h-[min(80svh,var(--available-height))] w-64 overflow-y-auto p-3">
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-2">
            <Label className="text-xs text-muted-foreground">Отображение</Label>
            {extra}
            <label className="flex items-center gap-2">
              <Checkbox checked={compact} onCheckedChange={v => onCompact(!!v)} />
              <span className="text-sm">Компактная таблица</span>
            </label>
          </div>
          {options.length > 0 && <>
            <Separator />
            <div className="flex max-h-48 flex-col gap-2 overflow-y-auto">
              <Label className="text-xs text-muted-foreground">Колонки</Label>
              {options.map(col => (
                <label key={col.id} className="flex items-center gap-2">
                  <Checkbox checked={visibility[col.id] !== false}
                    disabled={visible.length === 1 && visible[0].id === col.id}
                    onCheckedChange={v => onVisibility(col.id, !!v)} />
                  <span className="text-sm">{col.label}</span>
                </label>
              ))}
            </div>
          </>}
          {children}
        </div>
      </PopoverContent>
    </Popover>
  )
}
