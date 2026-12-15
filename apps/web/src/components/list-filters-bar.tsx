import { createContext, useContext, type ReactNode } from 'react'
import { SearchIcon, XIcon } from 'lucide-react'

import { Input } from '@cfdm/ui/components/input'
import { Button } from '@cfdm/ui/components/button'
import { Badge } from '@cfdm/ui/components/badge'
import { cn } from '@cfdm/ui/lib/utils'

export interface FilterChip {
  id: string
  label: string
  onRemove: () => void
}

export const GridTools = createContext<{ view: ReactNode; selection: ReactNode } | null>(null)

interface ListFiltersSearchProps {
  value: string
  onChange: (value: string) => void
  placeholder: string
  className?: string
  name?: string
  autoComplete?: string
  spellCheck?: boolean
}

export function ListFiltersSearch({
  value,
  onChange,
  placeholder,
  className,
  name,
  autoComplete = 'off',
  spellCheck = false,
}: ListFiltersSearchProps) {
  return (
    <div className={cn('list-search relative min-w-0 grow basis-36 sm:basis-52', className)}>
      <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn("pl-8", value && "pr-8")}
        autoComplete={autoComplete}
        name={name}
        spellCheck={spellCheck}
      />
      {value && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Очистить поиск"
          className="absolute right-0.5 top-1/2 -translate-y-1/2" onClick={() => onChange('')}>
          <XIcon />
        </Button>
      )}
    </div>
  )
}

export function FilterActiveChips({ chips }: { chips: FilterChip[] }) {
  if (chips.length === 0) return null
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {chips.map((chip) => (
        <Badge key={chip.id} variant="secondary" className="gap-1 pr-1 font-normal">
          <span className="max-w-[12rem] truncate">{chip.label}</span>
          <button
            type="button"
            onClick={chip.onRemove}
            className="rounded-sm p-0.5 hover:bg-muted"
            aria-label={`Убрать фильтр: ${chip.label}`}
          >
            <XIcon className="size-3" />
          </button>
        </Badge>
      ))}
    </div>
  )
}

export function FilterResultsCount({
  shown,
  total,
  suffix,
}: {
  shown: number
  total: number
  suffix?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span>
        Показано {shown} из {total}
      </span>
      {suffix ? <span className="text-muted-foreground/80">{suffix}</span> : null}
    </div>
  )
}

export function FilterResetButton({ onClick, visible }: { onClick: () => void; visible: boolean }) {
  if (!visible) return null
  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick}>
      <XIcon data-icon="inline-start" />
      Сбросить
    </Button>
  )
}

interface FilterToggleChipProps {
  label: string
  active: boolean
  onClick: () => void
}

export function FilterToggleChip({ label, active, onClick }: FilterToggleChipProps) {
  return (
    <Button
      type="button"
      variant={active ? 'secondary' : 'outline'}
      size="sm"
      onClick={onClick}
      className={cn(active && 'border-primary/40')}
    >
      {label}
    </Button>
  )
}

interface ListFiltersBarProps {
  tabs?: ReactNode
  search?: ListFiltersSearchProps
  controls?: ReactNode
  chips?: FilterChip[]
  shown?: number
  total?: number
  resultsSuffix?: ReactNode
  onReset?: () => void
  showReset?: boolean
  toggles?: ReactNode
}

export function ListFiltersBar({
  tabs,
  search,
  controls,
  chips,
  shown,
  total,
  resultsSuffix,
  onReset,
  showReset,
  toggles,
}: ListFiltersBarProps) {
  const filtered = showReset && shown != null && total != null && shown !== total
  const tools = useContext(GridTools)
  return (
    <div className="list-filters-bar flex w-full min-w-0 flex-wrap items-center gap-2">
      {tabs}
      {search ? <ListFiltersSearch {...search} /> : null}
      {controls}
      {tools?.view}
      {toggles}
      {chips?.length || showReset || tools?.selection ? (
        <div className="list-filter-results order-last flex min-w-0 flex-wrap items-center gap-2">
          {tools?.selection}
          {chips?.length ? <FilterActiveChips chips={chips} /> : null}
          {filtered ? <FilterResultsCount shown={shown} total={total} suffix={resultsSuffix} /> : null}
          {onReset ? <FilterResetButton onClick={onReset} visible={Boolean(showReset)} /> : null}
        </div>
      ) : null}
    </div>
  )
}
