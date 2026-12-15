import { useMemo, useState } from 'react'
import { ClockIcon, CoinsIcon, DownloadIcon, ListFilterIcon, ListOrderedIcon, UserRoundIcon } from 'lucide-react'

import { Button } from '@cfdm/ui/components/button'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import type { DataGridColumn } from '@/components/data-grid-types'
import { InventoryFilters } from '@/components/inventory-filters'
import { ListFiltersBar } from '@/components/list-filters-bar'
import { Badge } from '@/components/reui/badge'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { balanceReconciliation } from '@/lib/balance-reconciliation'
import { downloadFinanceCsv } from '@/lib/finance-csv'
import { convertWithProviderRate, formatCurrency, formatRelativeTime } from '@/lib/format'
import type { DataSnapshot, RatesData } from '@/types/entities'
import '@/styles/balance-reconciliation.css'

type Row = ReturnType<typeof balanceReconciliation>[number]

function exportRows(rows: Row[]) {
  downloadFinanceCsv('balance-reconciliation.csv', rows.map(row => ({
    Аккаунт: row.name, Хостер: row.provider?.name ?? '', Валюта: row.currency,
    Журнал: row.ledger ?? '', API: row.api ?? '', 'Разница (API − журнал)': row.difference ?? '',
    Статус: row.label, 'Обновление API': row.updatedAt ?? '',
  })))
}

export function BalanceReconciliation({ snapshot, rates, onOpenLedger }: {
  snapshot: DataSnapshot
  rates: RatesData | null
  onOpenLedger: (accountId: string) => void
}) {
  const [status, setStatus] = useState('all')
  const [search, setSearch] = useState('')
  const rows = useMemo(() => balanceReconciliation(snapshot), [snapshot])
  const [values, setValues] = useState<Record<string, string | undefined>>({})
  const query = search.trim().toLowerCase()
  const matches = rows.filter(row =>
    (!values.provider || values.provider === row.provider?.id)
    && (!values.currency || values.currency === row.currency)
    && [row.name, row.provider?.name, row.currency].some(value => value?.toLowerCase().includes(query)))
  const visible = status === 'all' ? matches : matches.filter(row => row.status === status)

  function amountColumn(key: 'ledger' | 'api' | 'difference', header: string): DataGridColumn<Row> {
    return {
      key, header, icon: CoinsIcon, size: 110, sortingFn: 'basic',
      headerClassName: 'reconciliation-amount', className: 'text-right tabular-nums',
      sortValue: row => {
        const value = row[key]
        if (value == null) return -Infinity
        const amount = convertWithProviderRate(value, row.currency, row.provider, snapshot.settings, rates)
        return amount.source === 'no-rates' ? -Infinity : amount.value
      },
      cell: row => {
        const value = row[key]
        const highlight = key === 'difference' && row.status === 'mismatch'
        return (
          <span className={highlight ? 'font-semibold' : undefined}>
              {key === 'difference' && value != null && value > 0 && '+'}
              {value == null ? '—' : formatCurrency(value, row.currency)}
          </span>
        )
      },
    }
  }

  const columns = columnDefFromDataGrid<Row>([
    {
      key: 'name', header: 'Аккаунт', icon: UserRoundIcon, size: 161,
      cell: row => (
        <div className="flex flex-col gap-0.5">
          <span className="font-medium">{row.name}</span>
          <span className="text-xs text-muted-foreground">{row.provider?.name}</span>
        </div>
      ),
    },
    amountColumn('ledger', 'Журнал'),
    amountColumn('api', 'API'),
    amountColumn('difference', 'Разница'),
    {
      key: 'status', header: 'Статус', icon: ListFilterIcon, size: 122,
      sortValue: row => ({ mismatch: 0, missing: 1, ok: 2 })[row.status],
      cell: row => (
        <Badge variant={row.status === 'mismatch' ? 'warning-light' : row.status === 'ok' ? 'success-light' : 'secondary'}>
          {row.label}
        </Badge>
      ),
    },
    {
      key: 'updatedAt', header: 'Обновлено', icon: ClockIcon, size: 110,
      className: 'text-muted-foreground tabular-nums',
      sortValue: row => row.updatedAt ? Date.parse(row.updatedAt) : -Infinity,
      cell: row => row.updatedAt ? (
        <time className="text-xs" dateTime={row.updatedAt} title={new Date(row.updatedAt).toLocaleString('ru-RU')}>
          {formatRelativeTime(row.updatedAt)}
        </time>
      ) : '—',
    },
    {
      key: 'actions', header: '', size: 48,
      cell: row => (
        <Button type="button" variant="ghost" size="icon-sm" title="Открыть журнал"
          aria-label={`Открыть журнал · ${row.name}`} onClick={() => onOpenLedger(row.id)}>
          <ListOrderedIcon />
        </Button>
      ),
    },
  ])

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <ResourcePage
        className="balance-reconciliation"
        data={visible}
        columns={columns}
        getRowId={row => row.id}
        initialSorting={[{ id: 'status', desc: false }]}
        toolbarExtra={
          <ListFiltersBar
            tabs={
              <CountedLineTabs
                className="table-status"
                listClassName="list-status-tabs"
                value={status}
                onValueChange={setStatus}
                tabs={[
                  { id: 'all', label: 'Все', count: matches.length },
                  { id: 'mismatch', label: 'Расхождения', count: matches.filter(row => row.status === 'mismatch').length },
                  { id: 'ok', label: 'В норме', count: matches.filter(row => row.status === 'ok').length },
                  { id: 'missing', label: 'Нет данных', count: matches.filter(row => row.status === 'missing').length },
                ]}
              />
            }
            search={{ value: search, onChange: setSearch, placeholder: 'Аккаунт, хостер, валюта…' }}
            shown={visible.length} total={rows.length} showReset={!!(values.provider || values.currency)}
            onReset={() => { setValues({}); setSearch(''); setStatus('all') }}
            controls={<>
              <Button type="button" variant="outline" size="sm" onClick={() => exportRows(visible)}
                disabled={!visible.length} aria-label="Скачать выборку в CSV">
                <DownloadIcon data-icon="inline-start" /> CSV
              </Button>
              <InventoryFilters fields={[
                { key: 'provider', label: 'Хостер', options: snapshot.providers.map(p => ({ value: p.id, label: p.name })) },
                { key: 'currency', label: 'Валюта', options: [...new Set(rows.map(r => r.currency))].map(value => ({ value, label: value })) },
              ]} values={values} onChange={(key, value) => setValues({ ...values, [key]: value })} />
            </>}
          />
        }
        emptyTitle={!rows.length ? 'Нет аккаунтов для сверки' : query ? 'Ничего не найдено'
          : status === 'mismatch' ? 'Расхождений нет' : 'Нет аккаунтов с таким статусом'}
      />
      <p className="px-1 text-xs text-muted-foreground">
        Разница = баланс API − сальдо журнала за всё время. Допуск — 5% от баланса API, минимум 10 единиц валюты аккаунта.
      </p>
    </div>
  )
}
