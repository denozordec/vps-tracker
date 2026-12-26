import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { CalendarDaysIcon, ListIcon, PencilIcon } from 'lucide-react'
import { Button } from '@cfdm/ui/components/button'
import { Skeleton } from '@cfdm/ui/components/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@cfdm/ui/components/tabs'
import { useEstimates } from '@/queries/planning'
import { inventoryQueryOptions, ratesQueryOptions, vpsHistoryQueryOptions } from '@/queries/snapshot'
import { PageShell } from '@/components/page-shell'
import { PageHeader } from '@/components/page-header'
import { QueryState } from '@/components/query-state'
import { StatusBadge } from '@/components/status-badge'
import { SectionMark } from '@/components/section-mark'
import { Overview, Finance, Notes, Synchronization } from '@/components/domain/vps-details'
import { usePageCrumb } from '@/lib/page-crumb'
import { vpsDetails } from '@/lib/vps-details'
import { canEditVps } from '@/lib/vps-inventory'
import { effectiveVpsTariffCurrency, formatInProviderCurrency, vpsStatusLabel, vpsTariffRateAmount } from '@/lib/format'
import '@/styles/vps-details.css'

export const Route = createFileRoute('/_auth/vps_/$vpsId')({
  component: VpsDetailPage,
})

const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })

function VpsDetailPage() {
  const { vpsId } = Route.useParams()
  const { data: inventory, isLoading, isError, error, refetch } = useQuery(inventoryQueryOptions())
  const { data: rates = null } = useQuery(ratesQueryOptions(inventory?.settings[0]?.ratesUrl))
  const vps = inventory?.vps.find(v => v.id === vpsId)
  const owned = !!vps && vps.access !== 'shared'
  const history = useQuery({ ...vpsHistoryQueryOptions(vpsId), enabled: owned })
  const snapshot = useMemo(() => inventory && owned && history.data
    ? { ...inventory, ...history.data } : inventory, [inventory, owned, history.data])
  const pendingHistory = owned && !history.data
  const { today, estimates } = useEstimates()
  const detail = useMemo(() => vps && snapshot && vpsDetails(vps, snapshot, rates, estimates, today),
    [vps, snapshot, rates, estimates, today])
  const name = vps?.dns || vps?.ip || 'VPS'
  usePageCrumb(vps ? vps.ip || name : null)

  return (
    <PageShell className="vps-record">
      <PageHeader title={name} actions={
        <>
          <Button size="sm" variant="outline" nativeButton={false} render={<Link to="/vps" />}>
            <ListIcon data-icon="inline-start" /><span className="action-label">К списку VPS</span>
          </Button>
          {vps && canEditVps(vps) && <Button size="sm" nativeButton={false} render={<Link to="/vps" search={{ edit: vpsId }} />}>
            <PencilIcon data-icon="inline-start" /><span className="action-label">Редактировать</span>
          </Button>}
        </>
      } />
      <QueryState
        data={detail} isLoading={isLoading} isError={isError} error={error} onRetry={() => refetch()}
        skeleton={<><Skeleton className="h-16 w-2/3" /><Skeleton className="h-72 w-full" /></>}
        emptyTitle="VPS не найден" emptyDescription="Запись могла быть удалена"
      >
        {view => {
          const { vps: row, provider, paidUntil, days } = view
          const daily = row.tariffType === 'daily'
          const rate = formatInProviderCurrency(vpsTariffRateAmount(row), effectiveVpsTariffCurrency(row, provider),
            provider, snapshot?.settings ?? null, rates)
          const deadline = daily ? 'Прогноз до' : days != null && days < 0 ? 'Срок истёк' : 'Оплачено до'
          return (
            <>
              <header className="vps-identity">
                <SectionMark kind="vps" />
                <div className="flex min-w-0 flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h2 className="text-2xl font-semibold tracking-tight">{name}</h2>
                    <StatusBadge status={row.status} label={vpsStatusLabel(row.status)} size="default" />
                  </div>
                  <div className="vps-identity-meta flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground">
                    {row.ip && row.dns && <span className="font-mono text-[13px]">{row.ip}</span>}
                    {row.purpose && <span>{row.purpose}</span>}
                  </div>
                </div>
                <div className="vps-price">
                  <div className="tabular-nums">
                    <strong className="text-lg font-semibold">{rate}</strong>
                    <span className="text-[13px] text-muted-foreground">{daily ? ' / сутки' : ' / месяц'}</span>
                  </div>
                  {paidUntil && days != null && (
                    <div className="vps-date" data-urgency={days < 0 ? 'overdue' : days <= 7 ? 'soon' : undefined}>
                      <CalendarDaysIcon aria-hidden className="size-3.5" />{deadline} {date.format(paidUntil)}
                    </div>
                  )}
                </div>
              </header>
              <Tabs key={row.id} defaultValue="overview" className="flex flex-col gap-4">
                <TabsList variant="line" aria-label="Данные VPS">
                  <TabsTrigger value="overview">Обзор</TabsTrigger>
                  <TabsTrigger value="finance">Финансы
                    {view.payments.length > 0 && <span className="font-mono">{view.payments.length}</span>}
                  </TabsTrigger>
                  <TabsTrigger value="notes">Заметки</TabsTrigger>
                  <TabsTrigger value="sync">Синхронизация
                    {view.sync[0]?.status === 'error' && <span className="size-1.5 rounded-full bg-destructive" aria-label="Ошибка аккаунта" />}
                  </TabsTrigger>
                </TabsList>
                {pendingHistory && (
                  <QueryState
                    data={history.data} isLoading={history.isPending} isError={history.isError}
                    error={history.error} onRetry={() => history.refetch()} skeleton={<Skeleton className="h-6 w-full" />}
                  >{() => null}</QueryState>
                )}
                <TabsContent value="overview"><Overview detail={view} pendingHistory={pendingHistory} /></TabsContent>
                <TabsContent value="finance">
                  {!pendingHistory && snapshot && <Finance detail={view} snapshot={snapshot} rates={rates} />}
                </TabsContent>
                <TabsContent value="notes"><Notes detail={view} /></TabsContent>
                <TabsContent value="sync">{!pendingHistory && <Synchronization detail={view} />}</TabsContent>
              </Tabs>
            </>
          )
        }}
      </QueryState>
    </PageShell>
  )
}
