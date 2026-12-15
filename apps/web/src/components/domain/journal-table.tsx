import { useMemo, useState, type ReactNode } from 'react'
import { DownloadIcon } from 'lucide-react'
import { Button } from '@cfdm/ui/components/button'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { DataHint } from '@/components/data-hint'
import { InlineStats } from '@/components/inline-stats'
import { ListFiltersBar, type FilterChip } from '@/components/list-filters-bar'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import type { transactionAmounts } from '@/lib/chart-analytics'
import { downloadFinanceCsv } from '@/lib/finance-csv'
import { journalExport, journalSelection, type Entry, type JournalFilters } from '@/lib/finance-journal'
import { formatCurrency, localDateKey } from '@/lib/format'
import type { DataSnapshot, RatesData } from '@/types/entities'
import { journalColumns, journalDate } from './finance-journal'
import { JournalDimensions, JournalPeriod, journalMenus, journalRanges } from './journal-filters'
import { TransactionSheet } from './transaction-sheet'
import '@/styles/journal-table.css'

const paymentTypes = [
  { id: 'direct', label: 'Оплата VPS', color: 'var(--chart-1)' },
  { id: 'topup', label: 'Пополнения', color: 'var(--chart-2)' },
  { id: 'charges', label: 'Списания', color: 'var(--chart-3)' },
] as const
const ledgerTypes = [
  { id: 'credit', label: 'Приходы', color: 'var(--chart-2)' },
  { id: 'debit', label: 'Списания', color: 'var(--chart-3)' },
] as const

type Part = (typeof paymentTypes | typeof ledgerTypes)[number]

function JournalMix({ parts, counts, sums, base, missing }: {
  parts: Part[]
  base: string
} & Pick<ReturnType<typeof journalSelection>, 'counts' | 'sums' | 'missing'>) {
  const [active, setActive] = useState<string>()
  const gross = parts.reduce((sum, { id }) => sum + sums[id], 0)
  const hint = ({ id, label }: Part) => {
    const share = gross > 0 ? (sums[id] / gross).toLocaleString('ru', { style: 'percent', maximumFractionDigits: 1 }) : ''
    return [label, 'Операций ' + counts[id], missing ? 'Нет курса' : formatCurrency(sums[id], base),
      !missing && share && share + ' оборота'].filter(Boolean).join(' · ')
  }
  const highlight = (id: string) => ({
    'data-muted': !!active && active !== id,
    onMouseEnter: () => setActive(id),
    onMouseLeave: () => setActive(undefined),
  })
  return (
    <div className="journal-mix">
      <div className="journal-legend">
        {parts.map(part => (
          <DataHint key={part.id} tip={hint(part)}>
            <span {...highlight(part.id)} tabIndex={0} onFocus={() => setActive(part.id)} onBlur={() => setActive(undefined)}>
              <i style={{ backgroundColor: part.color }} />{part.label} <b>{formatCurrency(sums[part.id], base)}</b>
            </span>
          </DataHint>
        ))}
      </div>
      {!missing && gross > 0 && <div className="journal-shares" aria-hidden>
        {parts.map(part => sums[part.id] > 0 && (
          <DataHint key={part.id} tip={hint(part)}>
            <span {...highlight(part.id)} style={{ color: part.color, flex: sums[part.id] }} />
          </DataHint>
        ))}
      </div>}
    </div>
  )
}

export function JournalTable<T extends Entry>({ entries, snapshot, money, rates, ledger, filters, onFilters, actions }: {
  entries: T[]
  snapshot: DataSnapshot
  money: ReturnType<typeof transactionAmounts>
  rates: RatesData | null
  ledger?: boolean
  filters: JournalFilters
  onFilters: (next: JournalFilters) => void
  actions: (row: T) => ReactNode
}) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<T | null>(null)
  const { rows, counts, sums, total, originals, missing } = useMemo(
    () => journalSelection(entries, snapshot, money, filters, query),
    [entries, snapshot, money, filters, query],
  )
  const currencies = useMemo(() => [...new Set(entries.map(money.transactionCurrency))].sort(), [entries, money])
  const ipById = useMemo(() => new Map(snapshot.vps.map(v => [v.id, v.ip || v.dns || ''])), [snapshot.vps])
  const columns = journalColumns<T>(money, actions, ipById, setSelected)
  const menus = journalMenus(snapshot, currencies, filters, !!ledger)
  const base = (snapshot.settings[0]?.baseCurrency || 'RUB').toUpperCase()
  const types = ledger ? ledgerTypes : paymentTypes.filter(t => t.id !== 'charges' || filters.kind === 'charges'
    || entries.some(row => 'type' in row && (row.type === 'daily_debit' || row.type === 'monthly_debit')))
  const parts = types.filter(t => !filters.kind || filters.kind === t.id)
  const chips: FilterChip[] = []
  const { from, to } = filters
  if (!journalRanges().some(r => r.from === from && r.to === to)) {
    const label = from && to ? (from === to ? journalDate(from) : [from, to].map(day => day.split('-').reverse().join('.')).join(' – '))
      : from ? 'с ' + journalDate(from) : 'по ' + journalDate(to!)
    chips.push({ id: 'range', label,
      onRemove: () => onFilters({ ...filters, from: undefined, to: undefined }) })
  }
  const reset = () => { setQuery(''); onFilters({}) }
  const active = !!(chips.length || menus.some(m => filters[m.field]))
  const exportRows = () => downloadFinanceCsv(
    (ledger ? 'balance-' : 'payments-') + localDateKey() + '.csv', journalExport(rows, snapshot, money),
  )
  const summary = (
      <div className="journal-summary">
        <div className="journal-sum" aria-live="polite">
          <span>{ledger ? 'Сальдо движений' : 'Сумма платежей'}</span>
          <strong>{rows.length ? formatCurrency(total, base) : '—'}</strong>
        </div>
        {rows.length > 0 && parts.length > 1 &&
          <JournalMix parts={parts} counts={counts} sums={sums} base={base} missing={missing} />}
        <div className="journal-tools">
          <JournalPeriod from={from} to={to} onChange={range => onFilters({ ...filters, ...range })} />
          <Button size="sm" type="button" variant="outline" onClick={exportRows} disabled={!rows.length}
            aria-label="Выгрузить выборку в CSV" title="Выгрузить все найденные операции">
            <DownloadIcon data-icon="inline-start" />CSV
          </Button>
        </div>
        {!!missing && <span role="status" className="basis-full">Итог недоступен. Операций без курса в {base} — {missing}</span>}
      </div>
  )
  const toolbar = (
      <ListFiltersBar
        tabs={<CountedLineTabs className="table-status" listClassName="list-status-tabs"
          value={filters.kind || 'all'} onValueChange={key => onFilters({ ...filters, kind: types.find(t => t.id === key)?.id })}
          tabs={[{ id: 'all', label: 'Все', count: counts.all }, ...types.map(t => ({ ...t, count: counts[t.id] }))]} />}
        search={{ value: query, onChange: setQuery, placeholder: ledger ? 'Аккаунт, ID, заметка…' : 'VPS, аккаунт, ID, заметка…' }}
        controls={<JournalDimensions filters={filters} menus={menus} change={onFilters} />}
        chips={chips} showReset={active} onReset={reset} shown={rows.length} total={entries.length}
      />
  )
  return (
    <div className="journal-workspace flex min-w-0 flex-col gap-3">
      {summary}
      <ResourcePage className="finance-journal" toolbarExtra={toolbar}
        columns={columnDefFromDataGrid(columns)} data={rows} getRowId={row => row.id}
        initialSorting={[{ id: 'date', desc: true }]} virtualization={rows.length > 200} height={560}
        emptyTitle="Операций не найдено" emptyDescription="Измените период или условия поиска"
        footerContent={originals.size > 1 || !originals.has(base) ? (
          <InlineStats className="justify-end px-4 py-2 text-right" items={[...originals].map(([cur, value]) => ({
            label: (ledger ? 'Сальдо ' : 'Итого ') + cur, value: formatCurrency(value, cur),
          }))} />
        ) : undefined}
      />
      <TransactionSheet row={selected} snapshot={snapshot} rates={rates} onClose={() => setSelected(null)} />
    </div>
  )
}
