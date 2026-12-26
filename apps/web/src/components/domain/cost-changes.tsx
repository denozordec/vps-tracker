import { useMemo, useState } from 'react'
import type { FxMode } from '@cfdm/shared/utils/finance'
import { ArrowRightIcon, Building2Icon, ChevronRightIcon, CoinsIcon, FolderIcon, PercentIcon, ServerIcon } from 'lucide-react'

import { Button } from '@cfdm/ui/components/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@cfdm/ui/components/sheet'
import { ToggleGroup, ToggleGroupItem } from '@cfdm/ui/components/toggle-group'
import { DataHint } from '@/components/data-hint'
import { EmptyState } from '@/components/empty-state'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { TruncatedText } from '@/components/truncated-text'
import { costChanges, type CostChange, type CostGroup, type ExpenseReport } from '@/lib/cost-changes'
import { formatCurrency } from '@/lib/format'
import type { DataSnapshot, RatesData } from '@/types/entities'
import { journalDate, journalOperation } from './finance-journal'
import { TransactionSheet } from './transaction-sheet'

const groups = {
  provider: { label: 'Хостеры', title: 'Хостер', icon: Building2Icon },
  project: { label: 'Проекты', title: 'Проект', icon: FolderIcon },
  vps: { label: 'VPS', title: 'VPS', icon: ServerIcon },
}
const dates = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 })
const range = (period: ExpenseReport['current']) => dates.formatRange(period.start, period.end)

type Props = {
  report: ExpenseReport
  snapshot: DataSnapshot
  rates: RatesData | null
  mode?: FxMode
  currency: string
}

function ChangeDetails({ group, report, snapshot, rates, mode, currency, close }: Props & {
  group: CostChange
  close: () => void
}) {
  const [selected, setSelected] = useState<CostChange['current'][number]['row'] | null>(null)
  return (
    <Sheet defaultOpen onOpenChangeComplete={open => { if (!open) close() }}>
      <SheetContent className="data-[side=right]:w-full data-[side=right]:sm:max-w-lg">
        <SheetHeader className="border-b pr-12">
          <SheetTitle className="wrap-anywhere">{group.name}</SheetTitle>
          <SheetDescription>Операции за оба периода · {currency}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-col gap-6 overflow-y-auto px-4 pb-5">
          {(['current', 'previous'] as const).map(key => {
            const period = report[key]!
            const entries = group[key]
            const total = key === 'current' ? group.after : group.before
            return (
              <section key={key} className="flex flex-col gap-2">
                <h3 className="flex flex-wrap items-baseline justify-between gap-1 text-sm font-semibold">
                  {key === 'current' ? 'Выбранный период' : 'Предыдущий период'}
                  {entries.length > 0 && <span className="tabular-nums">{formatCurrency(total, currency)}</span>}
                </h3>
                <p className="text-xs text-muted-foreground">{range(period)} · Операций {entries.length}</p>
                {!entries.length ? <span className="text-sm text-muted-foreground">Нет записей о расходах</span> : (
                  <ol className="divide-y rounded-lg border">
                    {[...entries].sort((a, b) => b.date.getTime() - a.date.getTime()).map(entry => (
                      <li key={['type' in entry.row ? 'p' : 'b', entry.row.providerAccountId, entry.row.id].join(':')}>
                        <button type="button" className="cost-operation" aria-haspopup="dialog" onClick={() => setSelected(entry.row)}>
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span className="font-medium">{journalOperation(entry.row).label} · {journalDate(entry.row.date)}</span>
                            <span className="text-xs text-muted-foreground">{[entry.account, entry.ip].filter(Boolean).join(' · ')}</span>
                          </span>
                          <span className="flex min-w-0 flex-col text-right font-medium tabular-nums">
                            {formatCurrency(entry.value, currency)}
                            {entry.currency !== currency && <span className="text-xs text-muted-foreground">{formatCurrency(entry.row.amount, entry.currency)}</span>}
                          </span>
                          <ChevronRightIcon className="size-4 text-muted-foreground" aria-hidden />
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            )
          })}
        </div>
      </SheetContent>
      <TransactionSheet row={selected} snapshot={snapshot} rates={rates} mode={mode} onClose={() => setSelected(null)} />
    </Sheet>
  )
}

export function CostChanges({ projectOnly, onCompare, ...props }: Props & {
  projectOnly: boolean
  onCompare: () => void
}) {
  const { report, snapshot, currency } = props
  const { current, previous, trend } = report
  const [by, setBy] = useState<CostGroup>('provider')
  const [selected, setSelected] = useState<string>()
  const summary = useMemo(() => costChanges(report, by, snapshot.vps), [report, by, snapshot.vps])
  if (!summary || !previous) return (
    <EmptyState title="Для сравнения нужны два периода"
      description="Выберите 3, 6 или 12 месяцев. Для всей истории нет предыдущего периода."
      action={<Button variant="outline" onClick={onCompare}>Сравнить за 3 месяца</Button>} />
  )
  const { rows, increase, decrease, delta, rounding, incomplete, missing } = summary
  const group = rows.find(row => row.key === selected)
  const money = (n: number) => formatCurrency(n, currency)
  const signed = (n: number) => (n > 0 ? '+' : '') + money(n)
  const share = (row: CostChange) => row.difference ? row.difference / (row.difference > 0 ? increase : decrease) : 0
  const numeric = { headerClassName: 'text-right [&>div]:justify-end', className: 'text-right tabular-nums', sortingFn: 'basic' as const }
  const columns = columnDefFromDataGrid<CostChange>([
    {
      key: 'name', header: groups[by].title, icon: groups[by].icon, size: 188, enableHiding: false,
      cell: row => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <TruncatedText className="font-medium">{row.name}</TruncatedText>
          <span className="text-xs text-muted-foreground">
            {row.current.length && row.previous.length
              ? `Операций ${row.previous.length} → ${row.current.length}` : row.presence}
          </span>
        </div>
      ),
    },
    {
      key: 'before', header: 'Ранее', icon: CoinsIcon, size: 118, ...numeric,
      cell: row => row.previous.length ? money(row.before) : '—',
    },
    {
      key: 'after', header: 'Сейчас', icon: CoinsIcon, size: 118, ...numeric,
      cell: row => row.current.length ? money(row.after) : '—',
    },
    {
      key: 'difference', header: 'Разница', icon: CoinsIcon, size: 125, ...numeric,
      cell: row => row.difference === null ? '—' : <strong className="font-semibold">{signed(row.difference)}</strong>,
    },
    {
      key: 'share', header: 'Вклад', icon: PercentIcon, size: 145, ...numeric, sortValue: share,
      cell: row => {
        if (!row.difference) return '—'
        const growth = row.difference > 0
        const fraction = share(row)
        const tip = `${row.name} · ${signed(row.difference)} · ${percent.format(fraction)} ${growth ? 'роста' : 'снижения'} на ${money(growth ? increase : -decrease)}`
        return (
          <DataHint tip={tip}>
            <span className="cost-share" tabIndex={0} data-growth={growth} aria-label={tip}>
              <span aria-hidden><i style={{ width: fraction * 100 + '%' }} /></span>
              {percent.format(fraction)}
            </span>
          </DataHint>
        )
      },
    },
    {
      key: 'actions', header: '', size: 48, enableHiding: false, className: 'text-right',
      cell: row => (
        <DataHint tip="Операции за оба периода">
          <Button type="button" size="icon" variant="ghost" aria-haspopup="dialog"
            aria-label={'Операции за оба периода · ' + row.name} onClick={() => setSelected(row.key)}>
            <ChevronRightIcon />
          </Button>
        </DataHint>
      ),
    },
  ])
  return (
    <>
      <ResourcePage
        key={by + (delta === null ? '-records' : '')}
        data={rows}
        columns={columns}
        getRowId={row => by + ':' + row.key}
        onRowClick={row => setSelected(row.key)}
        emptyTitle="В обоих периодах нет расходов"
        emptyDescription="Измените период или фильтр проектов"
        toolbarExtra={
          <div className="cost-overview">
            <div className="cost-total">
              <span>Изменение расходов</span>
              <strong>{delta === null ? 'Недостаточно данных' : signed(delta)}</strong>
            </div>
            {delta !== null && <div className="cost-directions">
              <span data-growth="true">Рост <b>{signed(increase)}</b></span>
              <span data-growth="false">Снижение <b>{signed(decrease)}</b></span>
              {rounding !== 0 && <span>Округление <b>{signed(rounding)}</b></span>}
            </div>}
            <ToggleGroup aria-label="Группировка расходов" className="list-status-tabs" spacing={1} size="sm"
              value={[by]} onValueChange={([next]) => { if (next) setBy(next as CostGroup) }}>
              {Object.entries(groups).map(([id, item]) => <ToggleGroupItem key={id} value={id}>{item.label}</ToggleGroupItem>)}
            </ToggleGroup>
            <div className="cost-dates">
              <span>Ранее · {range(previous)} · <b>{previous.expenses.length ? money(previous.total) : 'Нет записей'}</b></span>
              <ArrowRightIcon className="size-3.5" aria-hidden />
              <span>Сейчас · {range(current)} · <b>{current.expenses.length ? money(current.total) : 'Нет записей'}</b></span>
            </div>
            {delta === null && <div role="status" className="w-full text-foreground">
              {incomplete && `Месяцев с расходами ранее ${previous.months.size} из ${trend.length}, сейчас ${current.months.size} из ${trend.length}. `}
              {missing.length > 0 && `Нет курса для ${missing.join(', ')}. `}
              Разница и вклад не рассчитаны.
            </div>}
          </div>
        }
        inventory={{
          placeholder: 'Название, IP или аккаунт',
          search: row => [row.name, row.ip, ...[...row.current, ...row.previous].flatMap(entry => [entry.ip, entry.account])],
          facets: [{ label: 'Периоды с расходами', value: row => row.presence }],
          segments: delta === null ? undefined : [
            { label: 'Рост', test: row => (row.difference ?? 0) > 0 },
            { label: 'Снижение', test: row => (row.difference ?? 0) < 0 },
            { label: 'Без изменений', test: row => row.difference === 0 },
          ],
        }}
      />
      <p className="text-xs text-muted-foreground">
        {delta !== null && 'Вклад рассчитан отдельно для роста и снижения. '}
        {projectOnly ? 'Только операции по VPS выбранных проектов.' : 'Списания без привязки к VPS не распределяются между серверами.'}
      </p>
      {group && <ChangeDetails {...props} group={group} close={() => setSelected(undefined)} />}
    </>
  )
}
