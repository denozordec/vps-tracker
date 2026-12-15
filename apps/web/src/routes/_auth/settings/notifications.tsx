import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { toast } from 'sonner'
import { z } from 'zod'
import { DEFAULT_TELEGRAM_API_URL } from '@cfdm/shared/contracts/settings'

import { snapshotQueryOptions } from '@/queries/snapshot'
import { api, ApiError } from '@/lib/api-client'
import { QueryState } from '@/components/query-state'
import { SettingsSave } from '@/components/reui-kit/settings-shell'
import { StatusBadge } from '@/components/status-badge'
import { LoadingButton } from '@/components/loading-button'
import { SettingRow } from '@/components/setting-row'
import { SettingsCard } from '@/components/reui-kit/settings-card'
import {
  settingsToFormValues,
  useSettingsSave,
  useSettingsSnapshot,
} from '@/components/settings/use-settings-section'
import { FieldError, FieldGroup } from '@cfdm/ui/components/field'
import { Input } from '@cfdm/ui/components/input'
import { Skeleton } from '@cfdm/ui/components/skeleton'
import { Switch } from '@cfdm/ui/components/switch'
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemTitle,
} from '@cfdm/ui/components/item'

export const Route = createFileRoute('/_auth/settings/notifications')({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(snapshotQueryOptions()),
  component: SettingsNotificationsPage,
})

const notifySchema = z.object({
  telegramChatId: z.string().optional().default(''),
  telegramBotToken: z.string().optional().default(''),
  telegramApiUrl: z.string().url('Невалидный URL').default(DEFAULT_TELEGRAM_API_URL),
  telegramMessageThreadId: z.string().optional().default(''),
  notifyPaymentExpiryEnabled: z.boolean().default(true),
  notifyNewTariffsEnabled: z.boolean().default(true),
  notifyLowBalanceEnabled: z.boolean().default(true),
  notifySyncDigestEnabled: z.boolean().default(true),
  notifyVpsDownEnabled: z.boolean().default(true),
  notifyIntervalMinutes: z.coerce.number().min(15).default(60),
  uptimeCheckIntervalMinutes: z.coerce.number().min(1).default(5),
  webhookUrl: z.string().url('Невалидный URL').or(z.literal('')).optional().default(''),
  webhookEnabled: z.boolean().default(false),
})

type NotifyFormValues = z.infer<typeof notifySchema>

const EVENTS = [
  ['notifyPaymentExpiryEnabled', 'Истечение оплаты', 'Приближается дата продления VPS'],
  ['notifyLowBalanceEnabled', 'Низкий баланс', 'Баланс аккаунта ниже заданного порога'],
  ['notifySyncDigestEnabled', 'Сводка синхронизации', 'Результаты обновления из BILLmanager'],
  ['notifyNewTariffsEnabled', 'Новые тарифы', 'Провайдер добавил тарифы в каталог'],
  ['notifyVpsDownEnabled', 'Доступность VPS', 'Сервер недоступен или снова в сети'],
] as const

const DELIVERY = {
  sent: { status: 'ok', label: 'Отправлено' },
  failed: { status: 'error', label: 'Ошибка' },
  skipped: { status: 'paused', label: 'Пропущено' },
}

function SettingsNotificationsPage() {
  const { data: snapshot, current, isLoading, isError, error, refetch } =
    useSettingsSnapshot()
  const saveMut = useSettingsSave({ successMessage: 'Настройки уведомлений сохранены' })

  const formValues = current ? settingsToFormValues(current) : undefined

  const form = useForm<NotifyFormValues>({
    resolver: zodResolver(notifySchema),
    values: formValues
      ? {
          telegramChatId: formValues.telegramChatId ?? '',
          telegramBotToken: '',
          telegramApiUrl: formValues.telegramApiUrl || DEFAULT_TELEGRAM_API_URL,
          telegramMessageThreadId: formValues.telegramMessageThreadId ?? '',
          notifyPaymentExpiryEnabled: formValues.notifyPaymentExpiryEnabled ?? true,
          notifyNewTariffsEnabled: formValues.notifyNewTariffsEnabled ?? true,
          notifyLowBalanceEnabled: formValues.notifyLowBalanceEnabled ?? true,
          notifySyncDigestEnabled: formValues.notifySyncDigestEnabled ?? true,
          notifyVpsDownEnabled: formValues.notifyVpsDownEnabled ?? true,
          notifyIntervalMinutes: formValues.notifyIntervalMinutes ?? 60,
          uptimeCheckIntervalMinutes: formValues.uptimeCheckIntervalMinutes ?? 5,
          webhookUrl: formValues.webhookUrl ?? '',
          webhookEnabled: formValues.webhookEnabled ?? false,
        }
      : undefined,
  })

  const webhookEnabled = form.watch('webhookEnabled')
  const showWebhookUrl = webhookEnabled || Boolean(form.formState.errors.webhookUrl)

  const telegramTestMut = useMutation({
    mutationFn: () => {
      const values = form.getValues()
      const token = values.telegramBotToken?.trim() ?? ''
      const payload: {
        telegramChatId?: string
        telegramMessageThreadId?: string
        telegramBotToken?: string
        telegramApiUrl?: string
      } = {
        telegramChatId: values.telegramChatId?.trim() || undefined,
        telegramMessageThreadId: values.telegramMessageThreadId ?? '',
        telegramApiUrl: values.telegramApiUrl?.trim() || DEFAULT_TELEGRAM_API_URL,
      }
      if (token) payload.telegramBotToken = token
      return api.sendTelegramTest(payload)
    },
    onSuccess: (data) => {
      if (!data.ok) {
        toast.error(data.error ?? 'Ошибка Telegram', { duration: 10_000 })
        return
      }
      toast.success('Тестовое сообщение отправлено')
    },
    onError: (e: unknown) =>
      toast.error(e instanceof ApiError ? e.message : 'Ошибка отправки', { duration: 10_000 }),
  })

  const webhookTestMut = useMutation({
    mutationFn: () => api.sendWebhookTest(),
    onSuccess: (data) => {
      if (!data.ok) {
        toast.error(data.error ?? 'Ошибка webhook')
        return
      }
      toast.success('Тестовый webhook отправлен')
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка отправки'),
  })

  const log = useQuery({
    queryKey: ['notifications', 'log'],
    queryFn: () => api.fetchNotificationLog(30),
  })

  return (
    <QueryState
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      skeleton={
        <div className="flex flex-col gap-4">
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      }
    >
      {() => (
        <form
          id="settings-form"
          className="settings-columns"
          onSubmit={(e) =>
            void form.handleSubmit((values) => {
              saveMut.mutate(values, {
                onSuccess: () =>
                  form.reset({ ...values, telegramBotToken: '' }),
              })
            })(e)
          }
        >
          <SettingsSave dirty={form.formState.isDirty} loading={saveMut.isPending} />
          <div className="flex min-w-0 flex-col gap-5">
            <SettingsCard
              title="Telegram"
              footer={
                <LoadingButton
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => telegramTestMut.mutate()}
                  loading={telegramTestMut.isPending}
                >
                  Тест Telegram
                </LoadingButton>
              }
            >
              <FieldGroup className="gap-0">
                <SettingRow title="ID чата" labelFor="set-tg-chat" compact>
                  <Input
                    id="set-tg-chat"
                    className="font-mono"
                    placeholder="-1001234567890"
                    {...form.register('telegramChatId')}
                  />
                </SettingRow>
                <SettingRow
                  title="ID темы"
                  description="Для форума в групповом чате"
                  labelFor="set-tg-thread"
                  compact
                >
                  <Input
                    id="set-tg-thread"
                    placeholder="Необязательно"
                    {...form.register('telegramMessageThreadId')}
                  />
                </SettingRow>
                <SettingRow
                  title="Токен бота"
                  labelFor="set-tg-token"
                  description={current?.telegramBotTokenSet ? 'Токен уже сохранён' : 'Токен не задан'}
                >
                  <Input
                    id="set-tg-token"
                    type="password"
                    autoComplete="new-password"
                    placeholder={current?.telegramBotTokenSet ? 'Новый токен для замены' : '123456:ABC-DEF...'}
                    {...form.register('telegramBotToken')}
                  />
                </SettingRow>
                <SettingRow title="Адрес Bot API" labelFor="set-tg-api-url" last>
                  <div className="flex w-full flex-col gap-1">
                    <Input
                      id="set-tg-api-url"
                      placeholder={DEFAULT_TELEGRAM_API_URL}
                      aria-invalid={!!form.formState.errors.telegramApiUrl}
                      {...form.register('telegramApiUrl')}
                    />
                    {form.formState.errors.telegramApiUrl && <FieldError>Укажите полный URL Bot API</FieldError>}
                  </div>
                </SettingRow>
              </FieldGroup>
            </SettingsCard>

            <SettingsCard
              title="Webhook"
              footer={webhookEnabled && (
                <LoadingButton
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => webhookTestMut.mutate()}
                  loading={webhookTestMut.isPending}
                >
                  Тест webhook
                </LoadingButton>
              )}
            >
              <FieldGroup className="gap-0">
                <SettingRow title="Доставка событий" description="Отправлять JSON методом POST" last={!showWebhookUrl}>
                  <Controller
                    control={form.control}
                    name="webhookEnabled"
                    render={({ field }) => (
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        aria-label="Webhook"
                      />
                    )}
                  />
                </SettingRow>
                {showWebhookUrl && (
                  <SettingRow title="Адрес получателя" labelFor="set-webhook-url" last>
                    <div className="flex w-full flex-col gap-1">
                      <Input
                        id="set-webhook-url"
                        placeholder="https://hooks.example.com/..."
                        aria-invalid={!!form.formState.errors.webhookUrl}
                        {...form.register('webhookUrl')}
                      />
                      {form.formState.errors.webhookUrl && <FieldError>Укажите полный URL получателя</FieldError>}
                    </div>
                  </SettingRow>
                )}
              </FieldGroup>
            </SettingsCard>
          </div>

          <div className="flex min-w-0 flex-col gap-5">
            <SettingsCard title="События">
              <FieldGroup className="gap-0">
                {EVENTS.map(([name, title, description], index) => (
                  <SettingRow key={name} title={title} description={description} last={index === EVENTS.length - 1}>
                    <Controller
                      control={form.control}
                      name={name}
                      render={({ field }) => (
                        <Switch checked={field.value} onCheckedChange={field.onChange} aria-label={title} />
                      )}
                    />
                  </SettingRow>
                ))}
              </FieldGroup>
            </SettingsCard>
            <SettingsCard title="Интервалы проверки">
              <FieldGroup className="gap-0">
                <SettingRow title="Оплата" description="Минимум 15 минут" labelFor="set-notify-int" compact>
                  <div className="settings-minutes">
                    <Input
                      id="set-notify-int"
                      type="number"
                      min={15}
                      className="w-24 tabular-nums"
                      aria-label="Интервал проверки оплаты в минутах"
                      {...form.register('notifyIntervalMinutes')}
                    />
                    мин
                  </div>
                </SettingRow>
                <SettingRow title="Доступность VPS" description="Минимум 1 минута" labelFor="set-uptime-int" compact last>
                  <div className="settings-minutes">
                    <Input
                      id="set-uptime-int"
                      type="number"
                      min={1}
                      className="w-24 tabular-nums"
                      aria-label="Интервал проверки доступности в минутах"
                      {...form.register('uptimeCheckIntervalMinutes')}
                    />
                    мин
                  </div>
                </SettingRow>
              </FieldGroup>
            </SettingsCard>
          </div>

          <SettingsCard title="Журнал уведомлений" className="col-span-full">
            <QueryState
              data={log.data}
              isLoading={log.isLoading}
              isError={log.isError}
              error={log.error}
              onRetry={() => log.refetch()}
              empty={!log.data?.length}
              emptyTitle="Записей пока нет"
              skeleton={<Skeleton className="h-40 w-full" />}
            >
              {(rows) => (
                <ItemGroup className="gap-0 divide-y">
                  {rows.map((row) => {
                    const errorText = row.status === 'failed' ? row.payload?.error : null
                    const delivery = DELIVERY[row.status]
                    return (
                      <Item key={row.id} role="listitem" className="rounded-none border-0 px-4 py-3">
                        <ItemContent className="min-w-0 gap-1">
                          <ItemTitle className="line-clamp-none w-full text-[13px] wrap-anywhere">
                            {row.message || row.event}
                          </ItemTitle>
                          <ItemDescription className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                            <time dateTime={row.createdAt} className="tabular-nums">
                              {new Date(row.createdAt).toLocaleString('ru-RU')}
                            </time>
                            <span>{row.channel === 'telegram' ? 'Telegram' : 'Webhook'}</span>
                            {row.message && <span className="font-mono">{row.event}</span>}
                          </ItemDescription>
                          {errorText != null && <span className="text-destructive text-xs wrap-anywhere">{String(errorText)}</span>}
                        </ItemContent>
                        <StatusBadge status={delivery.status} label={delivery.label} size="default" />
                      </Item>
                    )
                  })}
                </ItemGroup>
              )}
            </QueryState>
          </SettingsCard>
        </form>
      )}
    </QueryState>
  )
}
