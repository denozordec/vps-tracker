import { FormSheetRhf } from '@/components/form-sheet-rhf'
import { FormField } from '@/components/form-field'
import { Input } from '@cfdm/ui/components/input'
import { Textarea } from '@cfdm/ui/components/textarea'
import { SelectField } from '@/components/select-field'
import type { ZodType } from 'zod'
import { paymentSchema, type PaymentFormValues } from '@/lib/schemas'
import type { PaymentType, Provider, ProviderAccount, Vps } from '@/types/entities'
import { localDateKey, paymentTypeLabel } from '@/lib/format'
import { accountSelectLabel, providerByIdMap } from '@/lib/billmanager'

const EMPTY: PaymentFormValues = {
  type: 'provider_balance_topup',
  date: '',
  amount: 0,
  currency: 'RUB',
  providerAccountId: '',
  vpsId: '',
  note: '',
}

interface PaymentEditSheetProps {
  planned?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultValues: PaymentFormValues
  providerAccounts: ProviderAccount[]
  providers: Provider[]
  vpsRows: Vps[]
  onSubmit: (values: PaymentFormValues) => void
  submitting?: boolean
}

export function paymentFormDefaults(
  edit?: Partial<PaymentFormValues> | null,
  fallbackAccountId = '',
): PaymentFormValues {
  if (!edit) {
    return { ...EMPTY, date: localDateKey(), providerAccountId: fallbackAccountId }
  }
  return { ...EMPTY, ...edit, vpsId: edit.vpsId ?? '' }
}

export function PaymentEditSheet({
  planned,
  open,
  onOpenChange,
  defaultValues,
  providerAccounts,
  providers,
  vpsRows,
  onSubmit,
  submitting,
}: PaymentEditSheetProps) {
  const providerById = providerByIdMap(providers)

  return (
    <FormSheetRhf
      open={open}
      onOpenChange={onOpenChange}
      title={planned ? 'План платежа' : defaultValues.id ? 'Редактировать платёж' : 'Новый платёж'}
      submitLabel={planned ? 'Сохранить план' : defaultValues.id ? 'Сохранить изменения' : 'Добавить платёж'}
      description={planned ? 'До проведения план не влияет на фактические расходы и остаток.' : undefined}
      schema={paymentSchema as unknown as ZodType<PaymentFormValues>}
      defaultValues={defaultValues}
      onSubmit={onSubmit}
      submitting={submitting}
    >
      {(form) => {
        const { register, formState: { errors }, watch, setValue } = form
        const accountId = watch('providerAccountId')
        const vpsOptions = vpsRows
          .filter((v) => !accountId || v.providerAccountId === accountId)
          .map((v) => ({
            value: v.id,
            label: [v.ip, v.dns, v.project].filter(Boolean).join(' · ') || v.id,
          }))

        return (
          <div className="@container flex min-w-0 shrink-0 flex-col gap-4">
            <div className="grid grid-cols-1 gap-3 @md:grid-cols-[minmax(0,1fr)_11rem]">
              <FormField label="Тип платежа" htmlFor="pay-type" error={errors.type?.message}>
                <SelectField
                  triggerId="pay-type"
                  value={watch('type')}
                  onValueChange={(v) => setValue('type', (v ?? 'provider_balance_topup') as PaymentType, { shouldValidate: true })}
                  options={[
                    { value: 'provider_balance_topup', label: paymentTypeLabel('provider_balance_topup') },
                    { value: 'direct_vps_payment', label: paymentTypeLabel('direct_vps_payment') },
                    { value: 'daily_debit', label: paymentTypeLabel('daily_debit') },
                    { value: 'monthly_debit', label: paymentTypeLabel('monthly_debit') },
                  ]}
                />
              </FormField>
              <FormField label="Дата" htmlFor="pay-date" error={errors.date?.message}>
                <Input id="pay-date" type="date" lang="ru" className="tabular-nums" {...register('date')} />
              </FormField>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_6.5rem] gap-3">
              <FormField label="Сумма" htmlFor="pay-amount" error={errors.amount?.message}>
                <Input id="pay-amount" type="number" step="0.01" inputMode="decimal" className="tabular-nums" {...register('amount')} />
              </FormField>
              <FormField label="Валюта" htmlFor="pay-cur" error={errors.currency?.type === 'too_small' ? 'Укажите валюту' : errors.currency?.message}>
                <Input id="pay-cur" className="font-mono" autoCapitalize="characters" spellCheck={false} {...register('currency')} />
              </FormField>
            </div>
            <FormField label="Аккаунт хостера" htmlFor="pay-acc" error={errors.providerAccountId?.message}>
              <SelectField
                triggerId="pay-acc"
                placeholder="Выберите аккаунт"
                value={accountId}
                onValueChange={(v) => {
                  setValue('providerAccountId', v ?? '', { shouldValidate: true })
                  setValue('vpsId', '')
                }}
                options={providerAccounts.map((a) => ({
                  value: a.id,
                  label: accountSelectLabel(a, providerById),
                }))}
              />
            </FormField>
            <FormField label="VPS (необязательно)" htmlFor="pay-vps" error={errors.vpsId?.message}>
              <SelectField
                triggerId="pay-vps"
                placeholder="Без привязки к VPS"
                value={watch('vpsId') || ''}
                onValueChange={(v) => setValue('vpsId', v ?? '')}
                options={[{ value: '', label: 'Без привязки к VPS' }, ...vpsOptions]}
              />
            </FormField>
            {(watch('type') !== 'provider_balance_topup' || watch('serviceFrom') || watch('serviceUntil')) && (
              <div className="grid gap-3 @md:grid-cols-2">
                <FormField label="Услуга с" htmlFor="pay-from" error={errors.serviceFrom?.message}>
                  <Input id="pay-from" type="date" {...register('serviceFrom')} />
                </FormField>
                <FormField label="По дату включительно" htmlFor="pay-until" error={errors.serviceUntil?.message}>
                  <Input id="pay-until" type="date" {...register('serviceUntil')} />
                </FormField>
              </div>
            )}
            <div className="border-t pt-4">
              <FormField label="Заметка" htmlFor="pay-note" error={errors.note?.message}>
                <Textarea id="pay-note" placeholder="Необязательно" {...register('note')} />
              </FormField>
            </div>
          </div>
        )
      }}
    </FormSheetRhf>
  )
}
