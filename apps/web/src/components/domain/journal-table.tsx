import { useMemo, useState, type ReactNode } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { RowActions, type RowActionExtra } from '@/components/row-actions'
import { PlanConfirmation, usePlanAction } from './plan-confirmation'
import type { JournalRow, useJournal } from '@/queries/finance-journal'
import type { JournalPage } from '@cfdm/shared/contracts/finance-journal'
import { DownloadIcon } from 'lucide-react'
import { Button } from '@cfdm/ui/components/button'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { DataHint } from '@/components/data-hint'
import { InlineStats } from '@/components/inline-stats'
import { ListFiltersBar, type FilterChip } from '@/components/list-filters-bar'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import type { transactionAmounts } from '@/lib/chart-analytics'
import { downloadFinanceCsv } from '@/lib/finance-csv'
import { journalExport, type Entry, type JournalFilters } from '@/lib/finance-journal'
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
} & Pick<JournalPage<Entry>, 'counts' | 'sums' | 'missing'>) {
  const [active, setActive] = useState<string>()
  const gross = parts.reduce((sum, { id }) => sum + (sums[id] ?? NaN), 0)
  const hint = ({ id, label }: Part) => {
    const share = gross > 0 ? ((sums[id] ?? 0) / gross).toLocaleString('ru', { style: 'percent', maximumFractionDigits: 1 }) : ''
    return [label, 'Операций ' + counts[id], formatCurrency(sums[id] ?? NaN, base),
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
              <i style={{ backgroundColor: part.color }} />{part.label} <b>{formatCurrency(sums[part.id] ?? NaN, base)}</b>
            </span>
          </DataHint>
        ))}
      </div>
      {!missing && gross > 0 && <div className="journal-shares" aria-hidden>
        {parts.map(part => (sums[part.id] ?? 0) > 0 && (
          <DataHint key={part.id} tip={hint(part)}>
            <span {...highlight(part.id)} style={{ color: part.color, flex: sums[part.id] ?? 0 }} />
          </DataHint>
        ))}
      </div>}
    </div>
  )
}

export function JournalTable<T extends Entry>({ journal, snapshot, money, rates, ledger, filters, onFilters, actions, editPlan }: {
  journal: ReturnType<typeof useJournal<T>>
  snapshot: DataSnapshot
  money: ReturnType<typeof transactionAmounts>
  rates: RatesData | null
  ledger?: boolean
  filters: JournalFilters
  onFilters: (next: JournalFilters) => void
  actions: (row: T, extra: RowActionExtra[]) => ReactNode
  editPlan: (row: T) => void
}) {
  const { query, setQuery, data: page } = journal
  const [selected, setSelected] = useState<T | null>(null)
  const [confirm, setConfirm] = useState<JournalRow<T> | null>(null)
  const cancel = usePlanAction('cancel')
  const rows = page?.rows ?? []
  const originals = new Map(page?.originals)
  const ipById = useMemo(() => new Map(snapshot.vps.map(v => [v.id, v.ip || v.dns || ''])), [snapshot.vps])
  const columns = journalColumns<JournalRow<T>>(money, row => {
    if (filters.status === 'cancelled') return null
    if (filters.status === 'planned') return <RowActions onEdit={() => editPlan(row)}
      extra={[{ label: 'Провести', onSelect: () => setConfirm(row) }]}
      onDelete={() => cancel.mutate({ id: row.id })} deleteTitle="Отменить план?" deleteLabel="Отменить план"
      deleteDescription={journalDate(row.date) + ' · ' + formatCurrency(row.amount, money.transactionCurrency(row))} />
    return actions(row, row.planId && row.id === 'posted-' + row.planId
      ? [{ label: 'Сопоставить с записью хостера', onSelect: () => setConfirm(row) }] : [])
  }, ipById, setSelected)
  const menus = journalMenus(snapshot, page?.currencies ?? [], filters)
  const base = (snapshot.settings[0]?.baseCurrency || 'RUB').toUpperCase()
  const types = ledger ? ledgerTypes : paymentTypes
  const parts = types.filter(t => !filters.kind || filters.kind === t.id)
  const chips: FilterChip[] = []
  const { from, to } = filters
  if (!journalRanges().some(r => r.from === from && r.to === to)) {
    const label = from && to ? (from === to ? journalDate(from) : [from, to].map(day => day.split('-').reverse().join('.')).join(' – '))
      : from ? 'с ' + journalDate(from) : 'по ' + journalDate(to!)
    chips.push({ id: 'range', label,
      onRemove: () => onFilters({ ...filters, from: undefined, to: undefined }) })
  }
  const reset = () => { setQuery(''); onFilters({ status: filters.status }) }
  const active = !!(chips.length || menus.some(m => filters[m.field]))
  const csv = useMutation({
    mutationFn: journal.exportRows,
    onSuccess: result => downloadFinanceCsv((ledger ? 'balance-' : 'payments-') + localDateKey() + '.csv',
      journalExport(result.rows, snapshot, money, filters.status)),
    onError: error => toast.error(error.message),
  })
  const summary = (
      <div className="journal-summary">
        <div className="journal-sum" aria-live="polite">
          <span>{ledger ? 'Сальдо движений' : 'Сумма платежей'}</span>
          <strong>{page?.matched ? formatCurrency(page.total ?? NaN, base) : '—'}</strong>
        </div>
        {page && rows.length > 0 && parts.length > 1 &&
          <JournalMix parts={parts} counts={page.counts} sums={page.sums} base={base} missing={page.missing} />}
        <div className="journal-tools">
          <JournalPeriod from={from} to={to} onChange={range => onFilters({ ...filters, ...range })} />
          <Button size="sm" type="button" variant="outline" onClick={() => csv.mutate()} disabled={!rows.length || csv.isPending}
            aria-label="Выгрузить выборку в CSV" title="Выгрузить все найденные операции">
            <DownloadIcon data-icon="inline-start" />CSV
          </Button>
        </div>
        {!!page?.missing && <span role="status" className="basis-full">Итог недоступен. Операций без курса в {base} — {page.missing}</span>}
      </div>
  )
  const toolbar = (
      <ListFiltersBar
        tabs={<CountedLineTabs className="table-status" listClassName="list-status-tabs"
          value={filters.kind || 'all'} onValueChange={key => onFilters({ ...filters, kind: types.find(t => t.id === key)?.id })}
          tabs={[{ id: 'all', label: 'Все', count: page?.counts.all }, ...types.map(t => ({ ...t, count: page?.counts[t.id] }))]} />}
        search={{ value: query, onChange: setQuery, placeholder: ledger ? 'Аккаунт, ID, заметка…' : 'VPS, аккаунт, ID, заметка…' }}
        controls={<JournalDimensions filters={filters} menus={menus} change={onFilters} />}
        chips={chips} showReset={active} onReset={reset} shown={page?.matched ?? 0} total={page?.size ?? 0}
      />
  )
  return (
    <div className="journal-workspace flex min-w-0 flex-col gap-3">
      <CountedLineTabs listClassName="list-status-tabs" value={filters.status ?? 'posted'}
        tabs={[{ id: 'posted', label: 'Проведено' }, { id: 'planned', label: 'Планы' }, { id: 'cancelled', label: 'Отменено' }]}
        onValueChange={status => onFilters({ ...filters, status: status === 'planned' || status === 'cancelled' ? status : undefined })} />
      {summary}
      <ResourcePage className="finance-journal" toolbarExtra={toolbar}
        columns={columnDefFromDataGrid(columns)} data={rows} getRowId={row => row.id}
        server={journal.server} isError={journal.isError} error={journal.error} onRetry={() => void journal.refetch()}
        emptyTitle={journal.isLoading ? 'Загрузка операций…' : 'Операций не найдено'}
        emptyDescription={journal.isLoading ? undefined : 'Измените период или условия поиска'}
        footerContent={originals.size > 1 || !originals.has(base) ? (
          <InlineStats className="justify-end px-4 py-2 text-right" items={[...originals].map(([cur, value]) => ({
            label: (ledger ? 'Сальдо ' : 'Итого ') + cur, value: formatCurrency(value, cur),
          }))} />
        ) : undefined}
      />
      <TransactionSheet row={selected} snapshot={snapshot} rates={rates} onClose={() => setSelected(null)} />
      {confirm && <PlanConfirmation row={confirm} onClose={() => setConfirm(null)} />}
    </div>
  )
}
