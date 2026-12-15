import { createFileRoute } from '@tanstack/react-router'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'

import { snapshotQueryOptions } from '@/queries/snapshot'
import { QueryState } from '@/components/query-state'
import { SettingsSave } from '@/components/reui-kit/settings-shell'
import { StatusBadge } from '@/components/status-badge'
import { SettingRow } from '@/components/setting-row'
import { SettingsCard } from '@/components/reui-kit/settings-card'
import {
  settingsToFormValues,
  useSettingsSave,
  useSettingsSnapshot,
} from '@/components/settings/use-settings-section'
import { FieldGroup } from '@cfdm/ui/components/field'
import { Input } from '@cfdm/ui/components/input'
import { Skeleton } from '@cfdm/ui/components/skeleton'
import { Switch } from '@cfdm/ui/components/switch'

export const Route = createFileRoute('/_auth/settings/sync')({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(snapshotQueryOptions()),
  component: SettingsSyncPage,
})

const syncSchema = z.object({
  syncEnabled: z.boolean().default(true),
  syncIntervalMinutes: z.coerce.number().min(15).default(60),
  syncTariffsIntervalMinutes: z.coerce.number().min(60).default(1440),
})

type SyncFormValues = z.infer<typeof syncSchema>

function SettingsSyncPage() {
  const { data: snapshot, current, isLoading, isError, error, refetch } =
    useSettingsSnapshot()
  const saveMut = useSettingsSave({ successMessage: 'Настройки синхронизации сохранены' })

  const formValues = current ? settingsToFormValues(current) : undefined

  const form = useForm<SyncFormValues>({
    resolver: zodResolver(syncSchema),
    values: formValues
      ? {
          syncEnabled: formValues.syncEnabled ?? true,
          syncIntervalMinutes: formValues.syncIntervalMinutes ?? 60,
          syncTariffsIntervalMinutes: formValues.syncTariffsIntervalMinutes ?? 1440,
        }
      : undefined,
  })

  const enabled = form.watch('syncEnabled')

  return (
    <QueryState
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      skeleton={<Skeleton className="h-56 w-full rounded-xl" />}
    >
      {() => (
        <form
          id="settings-form"
          onSubmit={(e) =>
            void form.handleSubmit((values) => {
              saveMut.mutate(values, { onSuccess: () => form.reset(values) })
            })(e)
          }
        >
          <SettingsSave dirty={form.formState.isDirty} loading={saveMut.isPending} />
          <SettingsCard title="BILLmanager">
            <FieldGroup className="gap-0">
              <SettingRow
                title="Автоматическое обновление"
                titleAddon={<StatusBadge status={enabled ? 'active' : 'paused'} label={enabled ? 'Включено' : 'Выключено'} size="default" />}
                description="Загружать данные VPS, платежи и тарифы по расписанию"
              >
                <Controller
                  control={form.control}
                  name="syncEnabled"
                  render={({ field }) => (
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                      aria-label="Автоматическое обновление"
                    />
                  )}
                />
              </SettingRow>
              <SettingRow
                title="VPS и платежи"
                description="Не чаще одного раза в 15 минут"
                labelFor="set-sync-int"
                compact
              >
                <div className="settings-minutes">
                  <Input
                    id="set-sync-int"
                    type="number"
                    min={15}
                    className="w-24 tabular-nums"
                    aria-label="Интервал для VPS и платежей в минутах"
                    {...form.register('syncIntervalMinutes')}
                  />
                  мин
                </div>
              </SettingRow>
              <SettingRow
                title="Тарифы"
                description="Не чаще одного раза в час"
                labelFor="set-tariff-int"
                compact
                last
              >
                <div className="settings-minutes">
                  <Input
                    id="set-tariff-int"
                    type="number"
                    min={60}
                    className="w-24 tabular-nums"
                    aria-label="Интервал для тарифов в минутах"
                    {...form.register('syncTariffsIntervalMinutes')}
                  />
                  мин
                </div>
              </SettingRow>
            </FieldGroup>
          </SettingsCard>
        </form>
      )}
    </QueryState>
  )
}
