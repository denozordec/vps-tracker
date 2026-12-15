import { useEffect } from 'react'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from 'sonner'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { RefreshCwIcon } from 'lucide-react'

import { SettingRow } from '@/components/setting-row'
import { SettingsSave } from '@/components/reui-kit/settings-shell'
import { LoadingButton } from '@/components/loading-button'
import { FieldGroup } from '@cfdm/ui/components/field'
import { Input } from '@cfdm/ui/components/input'
import { Button } from '@cfdm/ui/components/button'
import { Switch } from '@cfdm/ui/components/switch'
import { api, ApiError } from '@/lib/api-client'
import { snapshotQueryOptions } from '@/queries/snapshot'
import type { Settings } from '@/types/entities'

const formSchema = z.object({
  cfdmApiUrl: z.string().optional().default(''),
  integrationToken: z.string().optional().default(''),
  integrationEnabled: z.boolean().default(false),
})

type FormValues = z.infer<typeof formSchema>

function generateToken(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

interface CfdmIntegrationFormProps {
  settings?: Settings
  /** URL CFDM из App Switcher (portal) — только подсказка для заполнения поля */
  fallbackCfdmUrl?: string
  onSave: (values: {
    cfdmApiUrl?: string
    integrationToken?: string
    integrationEnabled: boolean
  }) => void
  isSaving?: boolean
}

/** CFDM integration form — Frame/SettingRow. Preview https://reui.io/preview/base/settings-2 · https://reui.io/preview/base/settings-16 */
export function CfdmIntegrationForm({
  settings,
  fallbackCfdmUrl,
  onSave,
  isSaving,
}: CfdmIntegrationFormProps) {
  const queryClient = useQueryClient()
  const savedUrl = settings?.cfdmApiUrl?.trim() ?? ''
  const switcherUrl = fallbackCfdmUrl?.trim() || ''

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    values: {
      cfdmApiUrl: savedUrl,
      integrationToken: '',
      integrationEnabled: Boolean(settings?.integrationEnabled),
    },
  })

  // Если URL ещё не сохранён в settings — подставить prod URL из App Switcher и включить «Сохранить».
  useEffect(() => {
    if (savedUrl || !switcherUrl) return
    if (form.getValues('cfdmApiUrl')?.trim()) return
    form.setValue('cfdmApiUrl', switcherUrl, { shouldDirty: true, shouldTouch: true })
  }, [savedUrl, switcherUrl, form])

  const syncMut = useMutation({
    mutationFn: () => api.syncCfdm(),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: snapshotQueryOptions().queryKey })
      toast.success(
        result.count != null
          ? `Синхронизация завершена: ${result.count} bindings`
          : 'Синхронизация завершена',
      )
    },
    onError: (e: unknown) => {
      toast.error(e instanceof ApiError ? e.message : 'Не удалось синхронизировать с CFDM')
    },
  })

  function handleSubmit(values: FormValues) {
    const token = values.integrationToken?.trim()
    const url = values.cfdmApiUrl?.trim() ?? ''
    onSave({
      integrationEnabled: values.integrationEnabled,
      // Всегда пишем явное значение — иначе URL не попадает в БД.
      cfdmApiUrl: url,
      ...(token ? { integrationToken: token } : {}),
    })
  }

  const hasSavedToken = Boolean(settings?.integrationTokenSet)
  const hasSavedUrl = Boolean(savedUrl)
  const canSync = hasSavedToken && hasSavedUrl

  return (
    <form
      id="settings-form"
      className="flex flex-col gap-0"
      onSubmit={(e) => void form.handleSubmit(handleSubmit)(e)}
    >
      <SettingsSave dirty={form.formState.isDirty} loading={Boolean(isSaving)} />
      <FieldGroup className="gap-0">
        <SettingRow
          title="Автоматическая синхронизация"
          description="Принимать изменения из CFDM и обновлять домены каждые 15 минут"
        >
          <Controller
            control={form.control}
            name="integrationEnabled"
            render={({ field }) => (
              <Switch
                checked={Boolean(field.value)}
                onCheckedChange={field.onChange}
                aria-label="Автоматическая синхронизация"
              />
            )}
          />
        </SettingRow>
        <SettingRow
          title="Адрес API"
          description={
            hasSavedUrl
              ? undefined
              : switcherUrl
                ? 'Адрес из меню приложений. Сохраните его для подключения.'
                : 'Укажите адрес API CFDM и сохраните его'
          }
          labelFor="cfdm-api-url"
        >
          <Input
            id="cfdm-api-url"
            className="w-full"
            placeholder="https://cfdm.example.org"
            {...form.register('cfdmApiUrl')}
          />
        </SettingRow>
        <SettingRow
          title="Токен интеграции"
          description={
            hasSavedToken
              ? 'Токен уже сохранён'
              : 'Токен не задан'
          }
          labelFor="integration-token"
          stacked
        >
          <div className="flex w-full flex-wrap gap-2">
            <Input
              id="integration-token"
              type="password"
              autoComplete="new-password"
              className="min-w-0 flex-[1_1_12rem]"
              placeholder={
                hasSavedToken
                  ? 'Новый токен для замены'
                  : 'Сгенерируйте или вставьте токен'
              }
              {...form.register('integrationToken')}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              onClick={() => {
                const token = generateToken()
                form.setValue('integrationToken', token, { shouldDirty: true })
                void navigator.clipboard.writeText(token)
                toast.success('Токен сгенерирован и скопирован')
              }}
            >
              Сгенерировать
            </Button>
          </div>
        </SettingRow>
        <SettingRow
          title="Ручное обновление"
          description={
            settings?.integrationLastSyncAt
              ? `Последний запуск · ${new Date(settings.integrationLastSyncAt).toLocaleString('ru-RU')}`
              : 'Обновлений ещё не было'
          }
          last
        >
          <LoadingButton
            type="button"
            variant="outline"
            size="sm"
            loading={syncMut.isPending}
            disabled={syncMut.isPending || !canSync}
            title={
              canSync
                ? `Синхронизировать с ${savedUrl}`
                : !hasSavedUrl
                  ? 'Сначала сохраните URL API CFDM'
                  : 'Сначала сохраните токен интеграции'
            }
            onClick={() => {
              if (!hasSavedUrl) {
                toast.error('Сначала сохраните адрес API CFDM')
                return
              }
              if (!hasSavedToken) {
                toast.error('Сначала сохраните токен интеграции')
                return
              }
              syncMut.mutate()
            }}
          >
            <RefreshCwIcon data-icon="inline-start" aria-hidden="true" />
            Синхронизировать
          </LoadingButton>
        </SettingRow>
      </FieldGroup>
    </form>
  )
}

/** @deprecated Use CfdmIntegrationForm */
export const CfdmIntegrationCard = CfdmIntegrationForm
