import { useState, type ReactNode } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  ChevronDownIcon,
  ExternalLinkIcon,
  GlobeIcon,
  LayoutGridIcon,
} from 'lucide-react'
import { toast } from 'sonner'

import { snapshotQueryOptions } from '@/queries/snapshot'
import { api, ApiError } from '@/lib/api-client'
import { authPortalUrl, isAuthEnabled } from '@/lib/auth'
import { QueryState } from '@/components/query-state'
import { CfdmIntegrationForm } from '@/components/integrations/cfdm-integration-card'
import { useAppSwitcherConfig } from '@/hooks/use-app-switcher'
import { useSettingsSnapshot } from '@/components/settings/use-settings-section'
import type { Settings } from '@/types/entities'
import { Badge } from '@/components/reui/badge'
import { Frame, FramePanel } from '@/components/reui/frame'
import { Button } from '@cfdm/ui/components/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@cfdm/ui/components/collapsible'
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from '@cfdm/ui/components/item'
import { Skeleton } from '@cfdm/ui/components/skeleton'
import { cn } from '@cfdm/ui/lib/utils'

export const Route = createFileRoute('/_auth/settings/integrations')({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(snapshotQueryOptions()),
  component: SettingsIntegrationsPage,
})

type IntegrationStatus = 'connected' | 'available' | 'warning' | 'disabled'

const STATUS_META: Record<
  IntegrationStatus,
  { label: string; variant: 'success-light' | 'secondary' | 'warning-light' }
> = {
  connected: { label: 'Подключено', variant: 'success-light' },
  available: { label: 'Доступно', variant: 'secondary' },
  disabled: { label: 'Выключено', variant: 'secondary' },
  warning: { label: 'Требует настройки', variant: 'warning-light' },
}

/** Integration row — preview https://reui.io/preview/base/settings-16 */
function IntegrationRow({
  id,
  name,
  description,
  logo,
  status,
  open,
  onOpenChange,
  children,
}: {
  id: string
  name: string
  description: string
  logo: ReactNode
  status: IntegrationStatus
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  const meta = STATUS_META[status]

  return (
    <Frame spacing="sm" className="settings-section">
      <FramePanel className="p-0!">
        <Collapsible open={open} onOpenChange={onOpenChange}>
          <Item className="flex-nowrap items-center gap-3 border-0 px-4 py-3">
            <ItemMedia variant="icon" className="text-muted-foreground">{logo}</ItemMedia>

            <ItemContent className="min-w-0 gap-1">
              <ItemTitle className="flex! w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="wrap-anywhere">{name}</span>
                <Badge variant={meta.variant}>{meta.label}</Badge>
              </ItemTitle>
              <ItemDescription className="line-clamp-none text-xs wrap-anywhere">{description}</ItemDescription>
            </ItemContent>

            <ItemActions className="ml-auto shrink-0 justify-end gap-2">
              <CollapsibleTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`${open ? 'Свернуть' : 'Развернуть'} ${name}`}
                    aria-controls={`${id}-panel`}
                    aria-expanded={open}
                  />
                }
              >
                <ChevronDownIcon
                  aria-hidden="true"
                  className={cn('transition-transform', open && 'rotate-180')}
                />
              </CollapsibleTrigger>
            </ItemActions>
          </Item>

          <CollapsibleContent keepMounted id={`${id}-panel`}>
            <div className="border-t">{children}</div>
          </CollapsibleContent>
        </Collapsible>
      </FramePanel>
    </Frame>
  )
}

function SettingsIntegrationsPage() {
  const queryClient = useQueryClient()
  const [openAppSwitcher, setOpenAppSwitcher] = useState(true)
  const [openCfdm, setOpenCfdm] = useState(true)
  const { data: snapshot, current, isLoading, isError, error, refetch } =
    useSettingsSnapshot()
  const { config: appSwitcher } = useAppSwitcherConfig()
  const portalAppsUrl = `${authPortalUrl().replace(/\/$/, '')}/admin/apps`

  const saveMut = useMutation({
    mutationFn: (patch: Partial<Settings>) =>
      api.update<Settings>('settings', current?.id ?? 'settings-main', patch),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: snapshotQueryOptions().queryKey })
      toast.success('Настройки интеграции сохранены')
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Не удалось сохранить'),
  })

  const appSwitcherStatus: IntegrationStatus =
    appSwitcher.apps.length > 0 ? 'connected' : 'available'

  const cfdmStatus: IntegrationStatus = current?.integrationEnabled
    ? current.integrationTokenSet && current.cfdmApiUrl?.trim() ? 'connected' : 'warning'
    : current?.cfdmApiUrl || current?.integrationTokenSet ? 'disabled' : 'available'

  return (
    <QueryState
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      skeleton={
        <div className="flex flex-col gap-4">
          <Skeleton className="h-40 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      }
    >
      {() => (
        <div className="settings-columns settings-general">
          <IntegrationRow
            id="cfdm"
            name="CF Domain Manager"
            description="Связь доменов и сервисов с серверами"
            logo={<GlobeIcon aria-hidden />}
            status={cfdmStatus}
            open={openCfdm}
            onOpenChange={setOpenCfdm}
          >
            <CfdmIntegrationForm
              settings={current}
              fallbackCfdmUrl={appSwitcher.apps.find((a) => a.id === 'cfdm')?.url}
              isSaving={saveMut.isPending}
              onSave={(values) => saveMut.mutate(values)}
            />
          </IntegrationRow>

          <IntegrationRow
            id="app-switcher"
            name="App Switcher"
            description={`Меню «${appSwitcher.menuLabel}» · приложений ${appSwitcher.apps.length}`}
            logo={<LayoutGridIcon aria-hidden />}
            status={appSwitcherStatus}
            open={openAppSwitcher}
            onOpenChange={setOpenAppSwitcher}
          >
            <div className="flex flex-col gap-3 p-4">
              <p className="text-muted-foreground text-[13px] leading-5">
                Список приложений и ссылки в боковом меню задаются на портале авторизации.
              </p>
              {isAuthEnabled() ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  render={<a href={portalAppsUrl} />}
                >
                  Открыть на портале
                  <ExternalLinkIcon data-icon="inline-end" aria-hidden />
                </Button>
              ) : (
                <p className="text-muted-foreground text-xs">
                  Для правки ссылок включите Auth Portal.
                </p>
              )}
            </div>
          </IntegrationRow>
        </div>
      )}
    </QueryState>
  )
}
