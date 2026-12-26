import { useMutation } from '@tanstack/react-query'
import { PlugIcon, RefreshCwIcon } from 'lucide-react'
import { toast } from 'sonner'
import { buildApiCredentials } from '@cfdm/shared/utils/api-credentials'

import { FormSheetRhf } from '@/components/form-sheet-rhf'
import { FormField } from '@/components/form-field'
import { Input } from '@cfdm/ui/components/input'
import { Textarea } from '@cfdm/ui/components/textarea'
import { SelectField } from '@/components/select-field'
import { LoadingButton } from '@/components/loading-button'
import type { ZodType } from 'zod'
import { providerAccountSchema, type ProviderAccountFormValues } from '@/lib/schemas'
import type { BillingMode, Provider, ProviderAccount } from '@/types/entities'
import { billingModeLabel, formatCurrency } from '@/lib/format'
import { accountBalanceApi } from '@/lib/account'
import type { EstimatedBalance } from '@cfdm/shared/utils/estimated-balance'
import { calendarDate } from '@cfdm/shared/utils/paid-until'
import { api, ApiError } from '@/lib/api-client'
import { accountCredentialLabels, isTokenApiType } from '@/lib/provider-sync'

const EMPTY: ProviderAccountFormValues = {
  providerId: '',
  name: '',
  apiLogin: '',
  apiPassword: '',
  billingMode: 'monthly',
  currency: '',
  balanceAlertBelow: '',
  notes: '',
}

interface ProviderAccountEditSheetProps {
  account?: ProviderAccount
  estimate?: EstimatedBalance
  calculatedAt: Date
  open: boolean
  onOpenChange: (open: boolean) => void
  defaultValues: ProviderAccountFormValues
  providers: Provider[]
  onSubmit: (values: ProviderAccountFormValues) => void
  submitting?: boolean
  onBalanceRefreshed?: () => void
}

export function providerAccountFormDefaults(
  edit?: Partial<ProviderAccountFormValues> | null,
  fallbackProviderId = '',
): ProviderAccountFormValues {
  if (!edit) {
    return { ...EMPTY, providerId: fallbackProviderId }
  }
  return {
    ...EMPTY,
    ...edit,
    balanceAlertBelow: edit.balanceAlertBelow ?? '',
  }
}

export function ProviderAccountEditSheet({
  account,
  estimate,
  calculatedAt,
  open,
  onOpenChange,
  defaultValues,
  providers,
  onSubmit,
  submitting,
  onBalanceRefreshed,
}: ProviderAccountEditSheetProps) {
  const isEdit = Boolean(defaultValues.id)
  const measured = account && accountBalanceApi(account)
  const timestamp = account?.balanceUpdatedAt
  const measuredAt = timestamp && calendarDate(timestamp)
    ? timestamp.length === 10 ? timestamp : new Date(timestamp).toLocaleString('ru-RU')
    : 'нет даты'
  const initialProvider = providers.find((p) => p.id === defaultValues.providerId)

  const testMut = useMutation({
    mutationFn: async (values: { apiBaseUrl: string; apiCredentials: string; apiType: string }) =>
      api.testConnection(values.apiBaseUrl, values.apiCredentials, values.apiType),
    onSuccess: () => toast.success('Подключение успешно'),
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка подключения'),
  })

  const balanceMut = useMutation({
    mutationFn: (accountId: string) => api.fetchAccountBalance(accountId),
    onSuccess: (data) => {
      toast.success(`Баланс: ${data.balance} ${data.currency}`)
      onBalanceRefreshed?.()
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка обновления баланса'),
  })

  return (
    <FormSheetRhf
      open={open}
      onOpenChange={onOpenChange}
      title={isEdit ? 'Редактировать аккаунт' : 'Новый аккаунт'}
      description={
        isTokenApiType(initialProvider?.apiType)
          ? initialProvider?.apiType === 'ruvds'
            ? 'API-токен RuVDS хранится на сервере (создаётся в настройках ЛК RuVDS)'
            : 'API Token хранится на сервере и используется для синхронизации с UserAPI'
          : initialProvider?.apiType === '4vps'
            ? 'Panel ID и API Key хранятся на сервере и используются для синхронизации с 4VPS'
            : initialProvider?.apiType === 'veesp'
              ? 'Email и пароль client area Veesp хранятся на сервере и используются для синхронизации'
            : 'Данные доступа к API хранятся на сервере и используются для синхронизации с BILLmanager'
      }
      schema={providerAccountSchema as unknown as ZodType<ProviderAccountFormValues>}
      defaultValues={defaultValues}
      onSubmit={onSubmit}
      submitting={submitting}
    >
      {(form) => {
        const { register, formState: { errors }, watch, setValue } = form
        const providerId = watch('providerId')
        const provider = providers.find((p) => p.id === providerId)
        const apiBaseUrl = (provider?.apiBaseUrl ?? '').trim()
        const apiLogin = watch('apiLogin')?.trim() ?? ''
        const apiPassword = watch('apiPassword')?.trim() ?? ''
        const credLabels = accountCredentialLabels(provider?.apiType)
        const tokenOnly = isTokenApiType(provider?.apiType)
        const apiCredentials = tokenOnly
          ? apiPassword
          : buildApiCredentials(apiLogin, apiPassword)
        const canTest = Boolean(apiBaseUrl && (tokenOnly ? apiPassword : apiCredentials))

        return (
          <>
            {account && (
              <div className="grid gap-1 text-sm tabular-nums">
                <p>Баланс API · {measuredAt} · <b>{
                  measured == null ? 'нет данных' : estimate?.currency ? formatCurrency(measured, estimate.currency) : measured
                }</b></p>
                <p>Расчёт на {calculatedAt.toLocaleString('ru-RU')} · <b>{
                  estimate?.amount != null && estimate.currency ? formatCurrency(estimate.amount, estimate.currency)
                    : estimate?.reason || 'нет данных'
                }</b></p>
                <p className="text-xs text-muted-foreground">
                  {estimate?.source === 'ledger'
                    ? 'Остаток по журналу. Последнее движение · ' + (calendarDate(estimate.asOf)?.toLocaleDateString('ru-RU') ?? 'нет даты')
                    : 'Учтены движения после снимка и полные расчётные дни VPS аккаунта.'}
                </p>
              </div>
            )}
            <FormField label="Хостер" htmlFor="acc-provider" error={errors.providerId?.message}>
              <SelectField
                triggerId="acc-provider"
                placeholder="Выберите хостера"
                value={providerId}
                onValueChange={(v) => setValue('providerId', v ?? '', { shouldValidate: true })}
                options={providers.map((p) => ({ value: p.id, label: p.name }))}
              />
            </FormField>
            <FormField label="Название" htmlFor="acc-name" error={errors.name?.message} invalid={!!errors.name}>
              <Input id="acc-name" aria-invalid={!!errors.name} {...register('name')} />
            </FormField>
            {!tokenOnly ? (
              <FormField label={credLabels.loginLabel} htmlFor="acc-login">
                <Input
                  id="acc-login"
                  autoComplete="off"
                  placeholder={credLabels.loginPlaceholder || undefined}
                  {...register('apiLogin')}
                />
              </FormField>
            ) : null}
            <FormField
              label={isEdit ? `${credLabels.passwordLabel} (необязательно)` : credLabels.passwordLabel}
              htmlFor="acc-password"
              description={isEdit ? 'Оставьте пустым, чтобы сохранить существующий ключ' : undefined}
            >
              <Input id="acc-password" type="password" autoComplete="new-password" {...register('apiPassword')} />
            </FormField>
            <div className="flex flex-wrap gap-2">
              <LoadingButton
                type="button"
                variant="outline"
                size="sm"
                disabled={!canTest}
                loading={testMut.isPending}
                onClick={() =>
                  testMut.mutate({
                    apiBaseUrl,
                    apiCredentials,
                    apiType: provider?.apiType ?? 'billmanager',
                  })
                }
              >
                <PlugIcon data-icon="inline-start" />
                Проверить подключение
              </LoadingButton>
              {isEdit && defaultValues.id ? (
                <LoadingButton
                  type="button"
                  variant="outline"
                  size="sm"
                  loading={balanceMut.isPending}
                  onClick={() => balanceMut.mutate(defaultValues.id!)}
                >
                  <RefreshCwIcon data-icon="inline-start" />
                  Обновить баланс
                </LoadingButton>
              ) : null}
            </div>
            <FormField label="Режим биллинга" htmlFor="acc-mode">
              <SelectField
                triggerId="acc-mode"
                value={watch('billingMode')}
                onValueChange={(v) => setValue('billingMode', (v ?? 'monthly') as BillingMode)}
                options={[
                  { value: 'monthly', label: billingModeLabel('monthly') },
                  { value: 'daily', label: billingModeLabel('daily') },
                ]}
              />
            </FormField>
            {provider?.apiType === 'veesp' ? (
              <FormField
                label="Валюта аккаунта"
                htmlFor="acc-cur"
                error={errors.currency?.message}
                description="USD, EUR и т.д. — у каждого аккаунта Veesp может быть своя валюта. Если пусто — берётся валюта хостера."
              >
                <Input
                  id="acc-cur"
                  placeholder="EUR"
                  aria-invalid={!!errors.currency}
                  {...register('currency')}
                />
              </FormField>
            ) : null}
            <FormField label="Порог низкого баланса" htmlFor="acc-alert" description="Уведомление на дашборде, если баланс API ниже">
              <Input
                id="acc-alert"
                type="number"
                min={0}
                placeholder="Не задан"
                {...register('balanceAlertBelow')}
              />
            </FormField>
            <FormField label="Заметки" htmlFor="acc-notes">
              <Textarea id="acc-notes" {...register('notes')} />
            </FormField>
          </>
        )
      }}
    </FormSheetRhf>
  )
}
