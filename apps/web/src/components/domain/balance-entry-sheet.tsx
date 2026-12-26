import { FormSheetRhf } from '@/components/form-sheet-rhf'
import { FormField } from '@/components/form-field'
import { Input } from '@cfdm/ui/components/input'
import { Textarea } from '@cfdm/ui/components/textarea'
import { SelectField } from '@/components/select-field'
import type { ZodType } from 'zod'
import { balanceLedgerSchema, type BalanceLedgerFormValues } from '@/lib/schemas'
import type { LedgerDirection, Provider, ProviderAccount } from '@/types/entities'
import { accountSelectLabel, providerByIdMap } from '@/lib/billmanager'
import { localDateKey } from '@/lib/format'

const EMPTY: BalanceLedgerFormValues = {
  providerAccountId: '',
  direction: 'credit',
  amount: 0,
  currency: 'RUB',
  date: '',
  note: '',
}

interface BalanceEntrySheetProps {
  planned?: boolean
  editing?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultValues: BalanceLedgerFormValues
  providerAccounts: ProviderAccount[]
  providers: Provider[]
  onSubmit: (values: BalanceLedgerFormValues) => void
  submitting?: boolean
}

export function balanceEntryFormDefaults(fallbackAccountId = ''): BalanceLedgerFormValues {
  return { ...EMPTY, date: localDateKey(), providerAccountId: fallbackAccountId }
}

export function BalanceEntrySheet({
  planned,
  editing,
  open,
  onOpenChange,
  defaultValues,
  providerAccounts,
  providers,
  onSubmit,
  submitting,
}: BalanceEntrySheetProps) {
  const providerById = providerByIdMap(providers)

  return (
    <FormSheetRhf
      open={open}
      onOpenChange={onOpenChange}
      title={planned ? 'План движения по балансу' : editing ? 'Редактировать запись' : 'Новая запись по балансу'}
      submitLabel={planned ? 'Сохранить план' : editing ? 'Сохранить изменения' : 'Добавить запись'}
      description={planned ? 'До проведения план не влияет на фактические расходы и остаток.' : undefined}
      schema={balanceLedgerSchema as unknown as ZodType<BalanceLedgerFormValues>}
      defaultValues={defaultValues}
      onSubmit={onSubmit}
      submitting={submitting}
    >
      {(form) => {
        const { register, formState: { errors }, watch, setValue } = form
        return (
          <div className="@container flex min-w-0 shrink-0 flex-col gap-4">
            <div className="grid grid-cols-1 gap-3 @md:grid-cols-[minmax(0,1fr)_11rem]">
              <FormField label="Тип операции" htmlFor="bl-dir" error={errors.direction?.message}>
                <SelectField
                  triggerId="bl-dir"
                  value={watch('direction')}
                  onValueChange={(v) => setValue('direction', (v ?? 'credit') as LedgerDirection)}
                  options={[
                    { value: 'credit', label: 'Приход' },
                    { value: 'debit', label: 'Списание' },
                  ]}
                />
              </FormField>
              <FormField label="Дата" htmlFor="bl-date" error={errors.date?.message}>
                <Input id="bl-date" type="date" lang="ru" className="tabular-nums" {...register('date')} />
              </FormField>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-3">
              <FormField label="Сумма" htmlFor="bl-amount" error={errors.amount?.message}>
                <Input id="bl-amount" type="number" step="0.01" inputMode="decimal" className="tabular-nums" {...register('amount')} />
              </FormField>
              <FormField label="Валюта" htmlFor="bl-cur" error={errors.currency?.type === 'too_small' ? 'Укажите валюту' : errors.currency?.message}>
                <Input id="bl-cur" className="font-mono" autoCapitalize="characters" spellCheck={false} {...register('currency')} />
              </FormField>
            </div>
            <FormField label="Аккаунт хостера" htmlFor="bl-acc" error={errors.providerAccountId?.message}>
              <SelectField
                triggerId="bl-acc"
                placeholder="Выберите аккаунт"
                value={watch('providerAccountId')}
                onValueChange={(v) => setValue('providerAccountId', v ?? '', { shouldValidate: true })}
                options={providerAccounts.map((a) => ({
                  value: a.id,
                  label: accountSelectLabel(a, providerById),
                }))}
              />
            </FormField>
            {(watch('direction') === 'debit' || watch('serviceFrom') || watch('serviceUntil')) && (
              <div className="grid gap-3 @md:grid-cols-2">
                <FormField label="Услуга с" htmlFor="bl-from" error={errors.serviceFrom?.message}>
                  <Input id="bl-from" type="date" {...register('serviceFrom')} />
                </FormField>
                <FormField label="По дату включительно" htmlFor="bl-until" error={errors.serviceUntil?.message}>
                  <Input id="bl-until" type="date" {...register('serviceUntil')} />
                </FormField>
              </div>
            )}
            <div className="border-t pt-4">
              <FormField label="Заметка" htmlFor="bl-note" error={errors.note?.message}>
                <Textarea id="bl-note" placeholder="Необязательно" {...register('note')} />
              </FormField>
            </div>
          </div>
        )
      }}
    </FormSheetRhf>
  )
}
