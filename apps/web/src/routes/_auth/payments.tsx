import { transactionAmounts } from '@/lib/chart-analytics'
import { createFileRoute } from '@tanstack/react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { PlusIcon } from 'lucide-react'
import { toast } from 'sonner'

import { snapshotQueryOptions, ratesQueryOptions } from '@/queries/snapshot'
import { api, ApiError } from '@/lib/api-client'
import { Button } from '@cfdm/ui/components/button'
import { JournalTable } from '@/components/domain/journal-table'
import { journalContext, paymentSearch } from '@/lib/finance-journal'
import { recentRange } from '@/components/domain/journal-filters'
import { CrudListPage } from '@/components/crud-list-page'
import { journalDate } from '@/components/domain/finance-journal'
import { SectionHeading } from '@/components/section-heading'
import { TableSkeleton } from '@/components/skeletons'
import { RowActions } from '@/components/row-actions'
import { PaymentEditSheet, paymentFormDefaults } from '@/components/domain/payment-edit-sheet'
import type { PaymentFormValues } from '@/lib/schemas'
import type { Payment } from '@/types/entities'
import { formatCurrency, localDateKey } from '@/lib/format'
import { calendarDate } from '@/lib/paid-until'

export const Route = createFileRoute('/_auth/payments')({
  validateSearch: search => paymentSearch.parse(search),
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(snapshotQueryOptions()),
  component: PaymentsPage,
})

function PaymentsPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const { data: snapshot, isLoading, isError, error, refetch } = useQuery(snapshotQueryOptions())
  const settings = snapshot?.settings?.[0]
  const { data: ratesData = null } = useQuery(ratesQueryOptions(settings?.ratesUrl))
  const money = useMemo(
    () => transactionAmounts(snapshot, ratesData),
    [snapshot, ratesData],
  )
  const { transactionCurrency, transactionValue } = money
  const [open, setOpen] = useState(false)
  const [formDefaults, setFormDefaults] = useState<PaymentFormValues>(
    paymentFormDefaults(null),
  )

  const saveMut = useMutation({
    mutationFn: (r: PaymentFormValues) => {
      const payload = {
        ...r,
        vpsId: r.vpsId?.trim() || '',
      }
      return r.id
        ? api.update<Payment>('payments', r.id, payload as unknown as Partial<Payment>)
        : api.create('payments', payload as unknown as Payment)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Платёж сохранён', { position: 'bottom-right' })
      setOpen(false)
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })
  const delMut = useMutation({
    mutationFn: (id: string) => api.remove<Payment>('payments', id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Платёж удалён', { position: 'bottom-right' })
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })

  const openCreate = () => {
    const context = journalContext(snapshot, search)
    setFormDefaults({
      ...paymentFormDefaults(null), ...context,
      type: search.kind === 'charges' ? 'monthly_debit' : search.kind === 'direct' ||
        (context.vpsId && search.kind !== 'topup') ? 'direct_vps_payment' : 'provider_balance_topup',
    })
    setOpen(true)
  }
  const openEdit = (p: Payment) => {
    setFormDefaults(
      paymentFormDefaults({
        id: p.id,
        type: p.type === 'topup' ? 'provider_balance_topup' : p.type,
        date: p.date,
        amount: p.amount,
        currency: transactionCurrency(p),
        providerAccountId: p.providerAccountId ?? '',
        vpsId: p.vpsId ?? '',
        note: p.note ?? '',
      }),
    )
    setOpen(true)
  }

  const payments = snapshot?.payments ?? []
  const { from, to } = recentRange()
  const recent = payments.filter(p => {
    const date = calendarDate(p.date)
    const key = date && localDateKey(date)
    return key && key >= from && key <= to
  })
  const recentSum = recent.reduce((sum, p) => sum + transactionValue(p), 0)
  const base = settings?.baseCurrency || 'RUB'

  return (
    <CrudListPage
      title="Платежи"
      description="Пополнения балансов и прямые платежи за VPS"
      heading={
        <SectionHeading kind="payments" title="Платежи" meta={snapshot && !isError && (
          <>
            <span>Всего платежей <b>{payments.length}</b></span>
            <span>За 30 дней <b>{recent.length}</b> · <b>{formatCurrency(recentSum, base)}</b></span>
          </>
        )} />
      }
      actions={
        <Button size="sm" onClick={openCreate}>
          <PlusIcon data-icon="inline-start" />
          Добавить<span className="max-[380px]:sr-only"> платёж</span>
        </Button>
      }
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      skeleton={<TableSkeleton />}
      empty={snapshot?.payments.length === 0}
      emptyTitle="Платежей нет"
      emptyDescription="Добавьте первый платёж или дождитесь синхронизации"
      emptyAction={
        <Button onClick={openCreate}>
          <PlusIcon data-icon="inline-start" />
          Добавить платёж
        </Button>
      }
      sheet={
        snapshot ? (
          <PaymentEditSheet
            open={open}
            onOpenChange={setOpen}
            defaultValues={formDefaults}
            providerAccounts={snapshot.providerAccounts}
            providers={snapshot.providers}
            vpsRows={snapshot.vps}
            onSubmit={(values) => saveMut.mutate(values)}
            submitting={saveMut.isPending}
          />
        ) : null
      }
    >
      {data => (
        <JournalTable entries={data.payments} snapshot={data} rates={ratesData} money={money}
          filters={search} onFilters={next => void navigate({ search: paymentSearch.parse(next), replace: true, resetScroll: false })}
          actions={p => (
            <RowActions
              onEdit={() => openEdit(p)}
              onDelete={() => delMut.mutate(p.id)}
              deleteTitle="Удалить платёж?"
              deleteDescription={`${formatCurrency(p.amount, transactionCurrency(p))} · ${journalDate(p.date)} · ${money.accounts.get(p.providerAccountId)?.name ?? '—'}`}
            />
          )}
        />
      )}
    </CrudListPage>
  )
}
