import { transactionAmounts } from '@/lib/chart-analytics'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { PlusIcon } from 'lucide-react'
import { toast } from 'sonner'

import { inventoryQueryOptions, ratesQueryOptions } from '@/queries/snapshot'
import { savePlan, useJournal } from '@/queries/finance-journal'
import { useSpaceId } from '@/lib/space'
import { api, ApiError } from '@/lib/api-client'
import { Button } from '@cfdm/ui/components/button'
import { JournalTable } from '@/components/domain/journal-table'
import { journalContext, ledgerSearch } from '@/lib/finance-journal'
import { BalanceReconciliation } from '@/components/domain/balance-reconciliation'
import { balanceReconciliation } from '@/lib/balance-reconciliation'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { CrudListPage } from '@/components/crud-list-page'
import { SectionHeading } from '@/components/section-heading'
import { journalDate } from '@/components/domain/finance-journal'
import { TableSkeleton } from '@/components/skeletons'
import { RowActions } from '@/components/row-actions'
import { BalanceEntrySheet, balanceEntryFormDefaults } from '@/components/domain/balance-entry-sheet'
import type { BalanceLedgerFormValues } from '@/lib/schemas'
import type { BalanceLedgerRow } from '@/types/entities'
import { formatCurrency } from '@/lib/format'

export const Route = createFileRoute('/_auth/balance')({
  validateSearch: search => ledgerSearch.parse(search),
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(inventoryQueryOptions()),
  component: BalancePage,
})

function BalancePage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const { spaceId } = useSpaceId()
  const { data: snapshot, isLoading, isError, error, refetch } = useQuery(inventoryQueryOptions(spaceId))
  const journal = useJournal<BalanceLedgerRow>('balance-ledger', search, !search.view)
  const planned = !search.view && search.status === 'planned'
  const settings = snapshot?.settings?.[0]
  const { data: ratesData = null } = useQuery(ratesQueryOptions(settings?.ratesUrl))
  const money = useMemo(
    () => transactionAmounts(snapshot, ratesData),
    [snapshot, ratesData],
  )
  const [open, setOpen] = useState(false)
  const [editId, setEditId] = useState<string>()
  const [formDefaults, setFormDefaults] = useState<BalanceLedgerFormValues>(balanceEntryFormDefaults())

  const addMut = useMutation({
    mutationFn: async (r: BalanceLedgerFormValues) => {
      if (planned) return savePlan('ledger', r, editId)
      return editId ? api.update<BalanceLedgerRow>('balanceLedger', editId, r)
        : api.create('balanceLedger', r as unknown as BalanceLedgerRow)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success(planned ? 'План сохранён' : 'Запись сохранена', { position: 'bottom-right' })
      setOpen(false)
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })
  const delMut = useMutation({
    mutationFn: (id: string) => api.remove<BalanceLedgerRow>('balanceLedger', id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Запись удалена', { position: 'bottom-right' })
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })

  const openCreate = () => {
    setEditId(undefined)
    const { providerAccountId, currency } = journalContext(snapshot, search.view ? {} : search)
    setFormDefaults({
      ...balanceEntryFormDefaults(providerAccountId), currency,
      direction: search.view ? 'credit' : search.kind ?? 'credit',
    })
    setOpen(true)
  }

  const openEdit = (row: BalanceLedgerRow) => {
    setEditId(row.id)
    setFormDefaults({
      date: row.date.slice(0, 10), amount: row.amount, currency: money.transactionCurrency(row),
      providerAccountId: row.providerAccountId, direction: row.direction, note: row.note ?? '',
      serviceFrom: row.serviceFrom, serviceUntil: row.serviceUntil,
    })
    setOpen(true)
  }

  const reconciliation = search.view === 'reconcile'
  const accounts = useMemo(() => snapshot ? balanceReconciliation(snapshot) : [], [snapshot])
  const mismatches = accounts.filter(a => a.status === 'mismatch').length

  return (
    <CrudListPage
      title="Баланс и списания"
      description="Журнал движений по аккаунтам"
      heading={
        <SectionHeading kind="balance" title="Баланс и списания" meta={snapshot && !isError && (
          <>
            <span>Аккаунты <b>{accounts.length}</b></span>
            <span data-health={mismatches ? 'warning' : undefined}>Расхождения <b>{mismatches}</b></span>
          </>
        )} tools={<CountedLineTabs listClassName="list-status-tabs"
          value={reconciliation ? 'reconcile' : 'journal'}
          tabs={[{ id: 'journal', label: 'Движения' }, { id: 'reconcile', label: 'Сверка' }]}
          onValueChange={view => void navigate({ search: { ...search, view: view === 'reconcile' ? 'reconcile' : undefined } })}
        />} />
      }
      actions={
        (reconciliation || search.status !== 'cancelled') && <Button size="sm" onClick={openCreate}>
          <PlusIcon data-icon="inline-start" />
          {planned ? 'Запланировать' : 'Добавить'}<span className="max-[380px]:sr-only"> запись</span>
        </Button>
      }
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      skeleton={<TableSkeleton />}
      sheet={
        snapshot ? (
          <BalanceEntrySheet
            planned={planned}
            editing={!!editId}
            open={open}
            onOpenChange={setOpen}
            defaultValues={formDefaults}
            providerAccounts={snapshot.providerAccounts}
            providers={snapshot.providers}
            onSubmit={(values) => addMut.mutate(values)}
            submitting={addMut.isPending}
          />
        ) : null
      }
    >
      {data => reconciliation ? (
        <BalanceReconciliation snapshot={data} rates={ratesData}
          onOpenLedger={account => void navigate({ search: { account } })} />
      ) : (
        <JournalTable key={spaceId} ledger journal={journal} editPlan={openEdit} snapshot={data} rates={ratesData} money={money}
          filters={search} onFilters={next => void navigate({ search: ledgerSearch.parse(next), replace: true, resetScroll: false })}
          actions={(row, extra) => (
            <RowActions
              extra={extra}
              onEdit={() => openEdit(row)}
              onDelete={() => delMut.mutate(row.id)}
              deleteTitle="Удалить запись?"
              deleteDescription={`${row.direction === 'credit' ? 'Приход' : 'Списание'} · ${formatCurrency(row.amount, money.transactionCurrency(row))} · ${journalDate(row.date)}`}
            />
          )}
        />
      )}
    </CrudListPage>
  )
}
