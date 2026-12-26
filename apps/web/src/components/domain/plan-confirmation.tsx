import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Input } from '@cfdm/ui/components/input'
import { FormField } from '@/components/form-field'
import { FormSheet } from '@/components/form-sheet'
import { fetchApi } from '@/lib/api-client'
import { localDateKey } from '@/lib/format'
import type { Entry } from '@/lib/finance-journal'
import type { JournalRow } from '@/queries/finance-journal'

export function usePlanAction(action: 'cancel' | 'confirm', onSuccess?: () => void) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ id, body }: { id: string, body?: object }) => fetchApi(
      '/api/financial-plans/' + encodeURIComponent(id) + '/' + action, { method: 'POST', body: JSON.stringify(body) },
    ),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success(action === 'cancel' ? 'План отменён' : 'Операция проведена')
      onSuccess?.()
    },
    onError: (error) => toast.error(error.message),
  })
}

export function PlanConfirmation({ row, onClose }: { row: JournalRow<Entry>, onClose: () => void }) {
  const match = !!row.planId
  const [date, setDate] = useState(match ? row.date.slice(0, 10) : localDateKey())
  const [amount, setAmount] = useState(String(row.amount))
  const [postedId, setPostedId] = useState('')
  const confirm = usePlanAction('confirm', onClose)
  return (
    <FormSheet open onOpenChange={open => { if (!open) onClose() }}
      title={match ? 'Сопоставить с записью хостера' : 'Провести операцию'}
      description={match ? 'Ручная запись будет заменена совпадающей операцией из журнала.'
        : 'Если операция уже есть в журнале, укажите её ID, чтобы не создавать вторую запись.'}
      submitLabel={match ? 'Сопоставить' : 'Провести'} submitting={confirm.isPending}
      submitDisabled={match && !postedId.trim()}
      onSubmit={() => confirm.mutate({ id: row.planId || row.id, body: { date, amount: Number(amount), postedId: postedId.trim() || undefined } })}>
      <FormField label="Фактическая дата" htmlFor="posted-date">
        <Input type="date" id="posted-date" value={date} required readOnly={match}
          max={localDateKey()} onChange={event => setDate(event.target.value)} />
      </FormField>
      <FormField label={'Фактическая сумма, ' + row.currency} htmlFor="posted-amount">
        <Input type="number" step="any" min="0.000001" id="posted-amount" value={amount} required readOnly={match}
          onChange={event => setAmount(event.target.value)} />
      </FormField>
      <FormField label={'ID операции в журнале' + (match ? '' : ' (необязательно)')} htmlFor="posted-id"
        error={confirm.error?.message}>
        <Input id="posted-id" value={postedId} required={match} onChange={event => setPostedId(event.target.value)} />
      </FormField>
    </FormSheet>
  )
}
