import { useState } from 'react'
import { CalendarDaysIcon, CheckIcon } from 'lucide-react'
import { endOfMonth, startOfMonth, subDays, subMonths } from 'date-fns'
import { Button } from '@cfdm/ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '@cfdm/ui/components/popover'
import { Input } from '@cfdm/ui/components/input'
import { InventoryFilters } from '@/components/inventory-filters'
import { localDateKey } from '@/lib/format'
import type { JournalFilters } from '@/lib/finance-journal'
import type { DataSnapshot } from '@/types/entities'

type Range = Pick<JournalFilters, 'from' | 'to'>
export function recentRange(now = new Date()) {
  return { from: localDateKey(subDays(now, 29)), to: localDateKey(now) }
}

export function journalRanges(now = new Date()) {
  const prior = subMonths(now, 1)
  const to = localDateKey(now)
  return [
    { label: 'Всё время', from: undefined, to: undefined },
    { label: 'Этот месяц', from: localDateKey(startOfMonth(now)), to },
    { label: 'Прошлый месяц', from: localDateKey(startOfMonth(prior)), to: localDateKey(endOfMonth(prior)) },
    { label: '30 дней', ...recentRange(now) },
    { label: '90 дней', from: localDateKey(subDays(now, 89)), to },
  ]
}

export function JournalPeriod({ from, to, onChange }: Range & { onChange: (range: Range) => void }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState({ from: '', to: '' })
  const presets = journalRanges()
  const current = presets.find(r => r.from === from && r.to === to)
  const invalid = !!draft.from && !!draft.to && draft.from > draft.to
  function select(range: Range) {
    onChange({ from: range.from || undefined, to: range.to || undefined })
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={next => {
      if (next) setDraft({ from: from || '', to: to || '' })
      setOpen(next)
    }}>
      <PopoverTrigger render={<Button type="button" size="sm" variant="outline">
        <CalendarDaysIcon data-icon="inline-start" />{current?.label || 'Период'}
      </Button>} />
      <PopoverContent align="end" className="w-80 max-w-[calc(100vw-24px)] gap-2 p-3">
        <h3 className="px-2 text-sm font-medium">Период операций</h3>
        <div className="grid gap-0.5">
          {presets.map(preset => <Button key={preset.label} size="sm" variant="ghost"
            className="justify-between" aria-pressed={preset === current}
            onClick={() => select(preset)}>{preset.label}{preset === current && <CheckIcon />}</Button>)}
        </div>
        <form className="grid gap-2 border-t pt-3" onSubmit={event => {
          event.preventDefault()
          if (!invalid) select(draft)
        }}>
          {(['from', 'to'] as const).map(field => (
            <label key={field} className="grid grid-cols-[52px_1fr] items-center gap-2 text-xs text-muted-foreground">
              {field === 'from' ? 'С даты' : 'По дату'}
              <Input type="date" min="1000-01-01" max="9999-12-31" className="text-foreground"
                value={draft[field]} onChange={event => setDraft({ ...draft, [field]: event.target.value })} />
            </label>
          ))}
          {invalid && <p role="alert" className="text-xs text-destructive">Начало периода позже окончания</p>}
          <Button size="sm" type="submit" disabled={invalid}>Применить период</Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

export function journalMenus(data: DataSnapshot, currencies: string[], filters: JournalFilters, ledger: boolean) {
  const byName = (items: { id: string; name: string }[]) => items.map(v => ({ value: v.id, label: v.name }))
  const values = (items: string[]) => items.map(value => ({ value, label: value }))
  const accounts = data.providerAccounts.filter(a => !filters.provider || a.providerId === filters.provider)
  const projects = [...new Set(data.vps.map(v => v.project || '').filter(Boolean))].sort()
  return [
    { field: 'provider', title: 'Хостер', options: byName(data.providers) },
    { field: 'account', title: 'Аккаунт', options: byName(accounts) },
    ...(ledger ? [] : [
      { field: 'project', title: 'Проект', options: values(projects) },
      { field: 'vps', title: 'Сервер', options: data.vps
        .filter(v => (!filters.project || v.project === filters.project) && (!filters.provider || v.providerId === filters.provider)
          && (!filters.account || v.providerAccountId === filters.account))
        .map(v => ({ value: v.id, label: v.dns || v.ip || v.id })) },
    ] as const),
    { field: 'currency', title: 'Валюта', options: values(currencies) },
  ] as const
}

export function JournalDimensions({ filters, menus, change }: {
  filters: JournalFilters
  menus: ReturnType<typeof journalMenus>
  change: (filter: JournalFilters) => void
}) {
  return (
    <InventoryFilters fields={menus.map(({ field, title, options }) => ({ key: field, label: title, options }))}
      values={filters} onChange={(field, value) => change({
        ...filters, [field]: value,
        ...(value && field === 'provider' && { account: undefined }),
        ...(value && ['provider', 'account', 'project'].includes(field) && { vps: undefined }),
      })} />
  )
}
