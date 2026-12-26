import type { ReactNode } from 'react'
import {
  ArrowDownLeftIcon, ArrowUpRightIcon, CalendarIcon, CoinsIcon,
  ServerIcon, StickyNoteIcon, TagIcon, UserRoundIcon, WalletIcon,
} from 'lucide-react'

import { IconTile } from '@/components/reui/icon-tile'
import { DataHint } from '@/components/data-hint'
import type { DataGridColumn } from '@/components/data-grid-types'
import { accountSelectLabel } from '@/lib/billmanager'
import type { transactionAmounts } from '@/lib/chart-analytics'
import { canonicalPaymentType, formatCurrency, localDateKey, paymentTypeLabel } from '@/lib/format'
import { calendarDate } from '@/lib/paid-until'
import type { BalanceLedgerRow, Payment } from '@/types/entities'
import '@/styles/finance-journal.css'

type Entry = Payment | BalanceLedgerRow
const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })

export function journalDate(iso: string) {
  const date = calendarDate(iso)
  return date ? dateFormat.format(date).replace(/ г\.$/, '') : iso
}

export function journalOperation(row: Entry) {
  const ledger = 'direction' in row
  const type = ledger ? row.direction : canonicalPaymentType(row.type)
  const incoming = type === 'credit' || type === 'provider_balance_topup'
  const Icon = ledger ? (incoming ? ArrowDownLeftIcon : ArrowUpRightIcon) : (incoming ? WalletIcon : ServerIcon)
  const label = ledger
    ? (incoming ? 'Приход' : 'Списание')
    : type === 'direct_vps_payment' ? 'Оплата VPS' : incoming ? 'Пополнение баланса' : paymentTypeLabel(type)
  return { Icon, label }
}

export function journalAmount(row: Entry, currency: string, amount = row.amount) {
  const sign = 'direction' in row ? (row.direction === 'credit' ? '+' : '−') : ''
  return Number.isFinite(amount) ? sign + formatCurrency(amount, currency) : 'Нет курса'
}

function Operation({ row, ip, onClick }: { row: Entry; ip?: string; onClick: () => void }) {
  const { Icon, label } = journalOperation(row)
  return (
    <button type="button" aria-haspopup="dialog" onClick={onClick}
      className="journal-operation flex min-w-0 items-center gap-2 text-left">
      <IconTile size="xs" variant="outline" className="text-muted-foreground" aria-hidden="true">
        <Icon />
      </IconTile>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="font-medium">{label}</span>
        {ip && <span className="font-mono text-xs text-muted-foreground">{ip}</span>}
        <span className="sr-only">от {journalDate(row.date)}, ID {row.id}</span>
      </span>
    </button>
  )
}

// ReUI PRO Billing Transactions · https://reui.io/preview/base/data-grid-filtering-1?ref=mcp
export function journalColumns<T extends Entry>(
  { accounts, providerById, transactionCurrency, transactionValue }: ReturnType<typeof transactionAmounts>,
  actions: (row: T) => ReactNode,
  ipById: Map<string, string> | undefined,
  onInspect: (row: T) => void,
): DataGridColumn<T>[] {
  return [
    {
      key: 'date', header: 'Дата', icon: CalendarIcon, size: 94,
      cell: row => <>
        <time className="tabular-nums" dateTime={row.date}>{journalDate(row.date)}</time>
        {'status' in row && row.status === 'planned' && row.date < localDateKey() &&
          <span className="block text-xs text-destructive">Просрочено</span>}
      </>,
    },
    {
      key: 'type', header: 'Операция', icon: TagIcon, size: 146, enableHiding: false,
      sortValue: row => 'direction' in row ? row.direction : canonicalPaymentType(row.type),
      cell: row => <Operation row={row} onClick={() => onInspect(row)}
        ip={'vpsId' in row && row.vpsId ? ipById?.get(row.vpsId) : undefined} />,
    },
    {
      key: 'account', header: 'Аккаунт', icon: UserRoundIcon, size: 124,
      sortValue: row => {
        const account = accounts.get(row.providerAccountId)
        return account ? accountSelectLabel(account, providerById) : ''
      },
      cell: row => {
        const account = accounts.get(row.providerAccountId)
        if (!account) return '—'
        return (
          <div className="journal-account">
            <span className="font-medium">{account.name}</span>
            <span className="text-xs text-muted-foreground">{providerById.get(account.providerId)?.name}</span>
          </div>
        )
      },
    },
    {
      key: 'note', header: 'Заметка', icon: StickyNoteIcon, size: 160, className: 'journal-note',
      cell: row => row.note ? (
        <DataHint tip={row.note}><span className="line-clamp-2" tabIndex={0}>{row.note}</span></DataHint>
      ) : <span className="journal-empty text-muted-foreground">—</span>,
    },
    {
      key: 'amount', header: 'Сумма', icon: CoinsIcon, size: 102,
      headerClassName: 'text-right', className: 'text-right', sortValue: transactionValue,
      cell: row => <span className="font-semibold tabular-nums">{journalAmount(row, transactionCurrency(row))}</span>,
    },
    { key: 'actions', header: '', size: 48, sortable: false, className: 'text-right', cell: actions },
  ]
}
