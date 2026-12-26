import { transactionAmounts } from '@/lib/chart-analytics'
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import {
  ServerIcon,
  AlertTriangleIcon,
  WalletIcon,
  TrendingUpIcon,
  HashIcon,
  GlobeIcon,
  CircleDotIcon,
  UserRoundIcon,
  FolderKanbanIcon,
  CoinsIcon,
  ClockIcon,
  DownloadIcon,
  CreditCardIcon,
  ChartColumnBigIcon,
  ChartBarIcon,
  PlugIcon,
  ChevronRightIcon,
  CalendarClockIcon,
} from 'lucide-react'

import { snapshotQueryOptions, ratesQueryOptions } from '@/queries/snapshot'
import { dashboardTotals } from '@cfdm/shared/utils/billing'
import { OpsDashboard, QuickActionGrid, type KpiStatCard, type QuickActionItem } from '@/components/reui-kit'
import { QueryState } from '@/components/query-state'
import { SectionHeading } from '@/components/section-heading'
import { ServiceStatus } from '@/components/domain/vps-inventory'
import { vpsHealth } from '@/lib/vps-details'
import { summarizeHealth } from '@/lib/vps-inventory'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import type { DataGridColumn } from '@/components/data-grid-types'
import { KpiStatGridSkeleton, TableSkeleton } from '@/components/skeletons'
import { Button } from '@cfdm/ui/components/button'
import { cn } from '@cfdm/ui/lib/utils'
import { TruncatedText } from '@/components/truncated-text'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { StatusBadge } from '@/components/status-badge'

import { computeInventoryHealth, expiryStats, STALE_SYNC_HOURS, type InventoryIssue } from '@/lib/inventory-health'
import { buildAtRiskAccounts, type AtRiskAccount } from '@/lib/account-health'
import { formatInProviderCurrency, convertVpsMonthlyBurnToBase, formatCurrency, vpsTariffMonthlyBurn, effectiveVpsTariffCurrency } from '@/lib/format'
import { exportActiveVpsCsv } from '@/lib/export-csv'
import {
  ChartsGrid,
  DashboardPaymentsChart,
  DashboardExpensesChart,
} from '@/components/domain/charts'

import type { Vps } from '@/types/entities'

const DASHBOARD_QUICK_ACTIONS: QuickActionItem[] = [
  {
    id: 'vps',
    title: 'VPS',
    description: 'Серверы и сроки оплаты',
    to: '/vps',
    icon: <ServerIcon aria-hidden />,
    iconClassName: 'text-primary',
  },
  {
    id: 'accounts',
    title: 'Аккаунты',
    description: 'Балансы у хостеров',
    to: '/accounts',
    icon: <WalletIcon aria-hidden />,
    iconClassName: 'text-success',
  },
  {
    id: 'payments',
    title: 'Платежи',
    description: 'Пополнения и списания',
    to: '/payments',
    icon: <CreditCardIcon aria-hidden />,
    iconClassName: 'text-info',
  },
  {
    id: 'reports',
    title: 'Отчёты',
    description: 'Расходы по месяцам',
    to: '/reports',
    icon: <ChartColumnBigIcon aria-hidden />,
    iconClassName: 'text-warning',
  },
  {
    id: 'resources',
    title: 'Ресурсы',
    description: 'vCPU, память и диски',
    to: '/resources',
    icon: <ChartBarIcon aria-hidden />,
    iconClassName: 'text-focus',
  },
  {
    id: 'integrations',
    title: 'Интеграции',
    description: 'Подключённые сервисы',
    to: '/settings/integrations',
    icon: <PlugIcon aria-hidden />,
    iconClassName: 'text-muted-foreground',
  },
]

export const Route = createFileRoute('/_auth/dashboard')({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(snapshotQueryOptions()),
  component: DashboardPage,
})

const ISSUE_HINTS: Record<string, string> = {
  'no-rate': 'Укажите тариф и валюту VPS',
  'paid-overdue': 'Проверьте дату оплаты VPS',
  'expiring-soon': 'Проверьте срок продления',
  'stale-sync': 'Проверьте журнал синхронизации',
  'low-balance': 'Баланс ниже заданного порога',
  'balance-mismatch': 'Сверьте баланс со списаниями',
}

const ISSUE_TITLES: Record<string, string> = {
  'stale-sync': `Нет успешной синхронизации более ${STALE_SYNC_HOURS} ч`,
  'balance-mismatch': 'Баланс API расходится с журналом',
}

const issueTitle = (row: InventoryIssue) => ISSUE_TITLES[row.key] ?? row.title
const issueTarget = (row: InventoryIssue) => row.to.startsWith('/vps') ? 'VPS' : 'Аккаунты'
const urgentIssue = (row: InventoryIssue) => row.key === 'paid-overdue' || row.key === 'low-balance'
const issueLevel = (row: InventoryIssue) => urgentIssue(row) ? 'Критично' : 'Предупреждение'
const riskReason = (row: AtRiskAccount) => row.severity === 'destructive' ? row.reason : 'Давно не обновлялся'
const monitoringLabels = { up: 'Доступен', down: 'Недоступен', unknown: 'Нет данных', disabled: 'Без проверки' }
const monitoringLabel = (v: Vps) => monitoringLabels[vpsHealth(v)]

const plurals = new Intl.PluralRules('ru')
function accountUnit(count: number) {
  switch (plurals.select(count)) {
    case 'one': return 'аккаунт'
    case 'few': return 'аккаунта'
    default: return 'аккаунтов'
  }
}

function DashboardPage() {
  const navigate = useNavigate()
  const [activeTab, setActiveTab] = useState('issues')
  const { data: snapshot, dataUpdatedAt, isLoading, isError, error, refetch } = useQuery(snapshotQueryOptions())
  const settings = snapshot?.settings?.[0]
  const { data: ratesData = null } = useQuery(ratesQueryOptions(settings?.ratesUrl))
  const { providerById, transactionValue } = useMemo(
    () => transactionAmounts(snapshot, ratesData),
    [snapshot, ratesData],
  )

  const health = useMemo(() => {
    if (!snapshot) return null
    const input = { ...snapshot, rates: ratesData, now: new Date(dataUpdatedAt) }
    const expiry = expiryStats(input)
    return { ...expiry, issues: computeInventoryHealth(input, expiry) }
  }, [snapshot, dataUpdatedAt, ratesData])
  const totals = useMemo(() => snapshot && dashboardTotals(snapshot, ratesData), [snapshot, ratesData])

  return (
    <QueryState
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      skeleton={
        <div className="flex flex-col gap-4">
          <TableSkeleton />
          <KpiStatGridSkeleton count={4} />
        </div>
      }
    >
      {(snap) => {
          const activeVps = snap.vps.filter((v) => v.status === 'active')
          const availability = summarizeHealth(activeVps)
          const recentVps = activeVps.slice(0, 8)
          const { issues, minRunwayDays: runwayDays, expiringWithin7Days: expiringCount } = health!
          const { monthlyBurnEstimate, totalBalanceApi, pricedVpsCount, balanceAccountCount, baseCurrency: baseCur } = totals!
          const atRisk = buildAtRiskAccounts(snap.providerAccounts, snap.providers, snap.syncLog ?? [])
          const accountHosters = new Map(snap.providerAccounts.map(a => [a.id, providerById.get(a.providerId)?.name]))

          const issueColumns: DataGridColumn<InventoryIssue>[] = [
            {
              key: 'title',
              header: 'Проблема',
              icon: AlertTriangleIcon,
              size: 336,
              sortValue: issueTitle,
              cell: (row) => (
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={cn(
                      'size-2 shrink-0 rounded-full',
                      urgentIssue(row) ? 'bg-destructive' : 'bg-warning',
                    )}
                    role="img"
                    aria-label={issueLevel(row)}
                  />
                  <div className="flex min-w-0 flex-col gap-0.5 leading-tight">
                    <TruncatedText className="font-medium">{issueTitle(row)}</TruncatedText>
                    <TruncatedText className="text-muted-foreground text-xs" tooltip={row.hint}>
                      {ISSUE_HINTS[row.key] ?? row.hint}
                    </TruncatedText>
                  </div>
                </div>
              ),
            },
            {
              key: 'count',
              header: 'Затронуто',
              icon: HashIcon,
              sortingFn: 'basic',
              size: 136,
              headerClassName: 'text-right [&>div]:justify-end',
              className: 'text-right tabular-nums',
              cell: (row) => (
                <span className="inline-flex items-baseline gap-1.5">
                  <b className="font-semibold">{row.count}</b>
                  <span className="text-xs text-muted-foreground">{row.to.startsWith('/vps') ? 'VPS' : accountUnit(row.count)}</span>
                </span>
              ),
            },
            {
              key: 'actions',
              header: <span className="sr-only">Действие</span>,
              headerTitle: 'Действие',
              sortable: false,
              enableHiding: false,
              size: 48,
              className: 'text-right text-muted-foreground',
              cell: (row) => (
                <Button
                  variant="ghost"
                  size="icon"
                  nativeButton={false}
                  render={<Link to={row.to.split('?')[0]} search={{ health: row.key }} />}
                  aria-label={`Открыть «${issueTitle(row)}»`}
                >
                  <ChevronRightIcon aria-hidden />
                </Button>
              ),
            },
          ]

          const vpsColumns: DataGridColumn<Vps>[] = [
            {
              key: 'ip',
              header: 'Сервер',
              icon: GlobeIcon,
              size: 212,
              sortValue: (v) => v.dns || v.ip || '',
              cell: v => (
                <Link
                  className="flex min-w-0 flex-col gap-0.5 hover:underline"
                  to="/vps" search={{ edit: v.id }} onClick={event => event.stopPropagation()}
                  aria-label={`Редактировать VPS ${v.dns || v.ip || v.id}`}
                >
                  <TruncatedText className="font-semibold">{v.dns || v.ip || v.id}</TruncatedText>
                  {v.dns && v.ip && <span className="font-mono text-xs text-muted-foreground">{v.ip}</span>}
                </Link>
              ),
            },
            {
              key: 'status',
              header: 'Статус',
              icon: CircleDotIcon,
              sortValue: monitoringLabel,
              cell: (v) => <ServiceStatus vps={v} showHealth />,
            },
            {
              key: 'project',
              header: 'Проект',
              icon: FolderKanbanIcon,
              cell: (v) => <span className="text-muted-foreground">{v.project || '—'}</span>,
            },
            {
              key: 'rate',
              header: 'В месяц',
              icon: CoinsIcon,
              sortingFn: 'basic',
              headerClassName: 'text-right [&>div]:justify-end',
              className: 'text-right',
              sortValue: (v) => convertVpsMonthlyBurnToBase(v, providerById.get(v.providerId), snap.settings, ratesData),
              cell: (v) => (
                <span className="tabular-nums font-medium">
                  {formatInProviderCurrency(
                    vpsTariffMonthlyBurn(v),
                    effectiveVpsTariffCurrency(v, providerById.get(v.providerId)),
                    providerById.get(v.providerId),
                    snap.settings,
                    ratesData,
                  )}
                </span>
              ),
            },
          ]

          const riskColumns: DataGridColumn<AtRiskAccount>[] = [
            {
              key: 'name',
              header: 'Аккаунт',
              icon: UserRoundIcon,
              size: 220,
              cell: (row) => (
                <div className="flex flex-col gap-0.5">
                  <TruncatedText className="font-medium">{row.name}</TruncatedText>
                  <TruncatedText className="text-xs text-muted-foreground">{accountHosters.get(row.id)}</TruncatedText>
                </div>
              ),
            },
            {
              key: 'reason',
              header: 'Причина',
              icon: AlertTriangleIcon,
              sortValue: riskReason,
              size: 240,
              cell: (row) => (
                <StatusBadge
                  status={row.severity === 'destructive' ? 'error' : 'stale'}
                  label={riskReason(row)}
                  size="default"
                />
              ),
            },
            {
              key: 'actions',
              header: <span className="sr-only">Действие</span>,
              headerTitle: 'Действие',
              className: 'text-right text-muted-foreground',
              size: 48,
              enableHiding: false,
              sortable: false,
              cell: (row) => (
                <Button
                  variant="ghost"
                  size="icon"
                  nativeButton={false}
                  render={<Link to="/accounts" />}
                  aria-label={`Открыть аккаунты для проверки «${row.name}»`}
                >
                  <ChevronRightIcon aria-hidden />
                </Button>
              ),
            },
          ]

          const activeCount = activeVps.length
          const totalCount = snap.vps.length
          const issuesCount = issues.length
          const tabs = (
            <CountedLineTabs
              className="table-status"
              listClassName="list-status-tabs"
              tabs={[
                { id: 'issues', label: 'Проблемы', count: issuesCount },
                { id: 'recent', label: 'Последние VPS', count: recentVps.length },
                { id: 'risk', label: 'Аккаунты', count: atRisk.length },
              ]}
              value={activeTab}
              onValueChange={setActiveTab}
            />
          )

          const runwayLow = runwayDays != null && runwayDays < 14

          const kpiCards: KpiStatCard[] = [
            {
              id: 'active-vps',
              label: 'Активные VPS',
              value: activeCount,
              icon: <ServerIcon className="size-4" />,
              iconClassName: 'text-primary',
              to: '/vps',
              hint: `из ${totalCount}`,
            },
            {
              id: 'burn',
              label: 'Расход в месяц',
              value: monthlyBurnEstimate != null ? formatCurrency(monthlyBurnEstimate, baseCur)
                : pricedVpsCount ? 'Нет курса' : 'Нет данных',
              icon: <TrendingUpIcon className="size-4" />,
              iconClassName: 'text-info',
              to: '/reports',
              hint: pricedVpsCount < activeCount ? `Цена у ${pricedVpsCount} из ${activeCount} VPS` : 'Оценка за 30 дней',
            },
            {
              id: 'balance',
              label: 'Баланс API',
              value: totalBalanceApi != null ? formatCurrency(totalBalanceApi, baseCur)
                : balanceAccountCount ? 'Нет курса' : 'Нет данных',
              icon: <WalletIcon className="size-4" />,
              iconClassName: 'text-success',
              to: '/accounts',
              hint: `Аккаунтов с данными · ${balanceAccountCount} из ${snap.providerAccounts.length}`,
            },
            {
              id: 'runway',
              label: 'До ближайшей оплаты',
              value: runwayDays != null ? `${runwayDays} дн.` : '—',
              icon: <ClockIcon className="size-4" />,
              iconClassName: runwayLow ? 'text-warning' : 'text-muted-foreground',
              variant: runwayLow ? 'warning' : 'default',
              to: '/accounts',
              hint: runwayDays == null ? 'Нет данных' : runwayLow ? 'Меньше 14 дней' : 'По активным VPS',
            },
          ]

          return (
            <div className="dashboard flex min-w-0 flex-col gap-4">
              <OpsDashboard
                heading={
                  <SectionHeading
                    kind="dashboard"
                    title="Обзор инфраструктуры"
                    meta={<>
                      <span data-health="up">Доступны <b>{availability.up}</b></span>
                      <span data-health="down">Недоступны <b>{availability.down}</b></span>
                      {availability.disabled > 0 && <span data-health="disabled">Без мониторинга <b>{availability.disabled}</b></span>}
                      {availability.unknown > 0 && <span data-health="disabled">Нет данных <b>{availability.unknown}</b></span>}
                    </>}
                    tools={
                      <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/vps" search={{ health: 'expiring-soon' }} />}>
                        <CalendarClockIcon data-icon="inline-start" aria-hidden />
                        Истекают в течение 7 дней · {expiringCount}
                      </Button>
                    }
                  />
                }
                actions={
                  <Button type="button" variant="outline" size="sm" onClick={() => exportActiveVpsCsv(activeVps)}>
                    <DownloadIcon data-icon="inline-start" aria-hidden />
                    Экспорт CSV
                  </Button>
                }
                title="Дашборд"
                description="Экспорт активных VPS"
                kpiCards={kpiCards}
              >
                <span className="sr-only">
                  {activeTab === 'issues'
                    ? (issuesCount ? 'Требует внимания' : 'Проверка инфраструктуры') + ' — ставка, оплата, синхронизация и баланс аккаунтов'
                    : activeTab === 'recent' ? 'Активные серверы' : 'Низкий баланс или устаревшие данные синхронизации'}
                </span>
                {activeTab === 'issues' ? (
                  <ResourcePage
                    key={activeTab}
                    className="dashboard-issues"
                    columns={columnDefFromDataGrid(issueColumns)}
                    data={issues}
                    getRowId={row => row.key}
                    emptyTitle="Проблем не найдено"
                    emptyDescription="Критичных проблем в инвентаре не обнаружено"
                    inventory={{
                      tabs,
                      placeholder: 'Поиск по проблемам',
                      search: row => [issueTitle(row), ISSUE_HINTS[row.key], row.hint, issueTarget(row), issueLevel(row), row.count],
                      facets: [
                        { label: 'Объект', value: issueTarget },
                        { label: 'Уровень', value: issueLevel },
                      ],
                    }}
                  />
                ) : activeTab === 'recent' ? (
                  <ResourcePage
                    key={activeTab}
                    className="dashboard-recent"
                    columns={columnDefFromDataGrid(vpsColumns)}
                    data={recentVps}
                    getRowId={v => v.id}
                    emptyTitle="Нет активных VPS"
                    onRowClick={v => navigate({ to: '/vps', search: { edit: v.id } })}
                    inventory={{
                      tabs,
                      placeholder: 'Сервер, IP или проект',
                      search: v => [v.dns, v.ip, v.project, providerById.get(v.providerId)?.name, monitoringLabel(v), v.city, v.country],
                      facets: [
                        { label: 'Проект', value: v => v.project || 'Без проекта' },
                        { label: 'Хостер', value: v => providerById.get(v.providerId)?.name || 'Не указан' },
                        { label: 'Мониторинг', value: monitoringLabel },
                      ],
                      controls: (
                        <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/vps" />}>
                          Все VPS
                        </Button>
                      ),
                    }}
                  />
                ) : (
                  <ResourcePage
                    key={activeTab}
                    className="dashboard-risk"
                    columns={columnDefFromDataGrid(riskColumns)}
                    data={atRisk}
                    getRowId={row => row.id}
                    emptyTitle="Рисков нет"
                    emptyDescription="Балансы и синхронизация в норме"
                    inventory={{
                      tabs,
                      placeholder: 'Аккаунт или хостер',
                      search: row => [row.name, accountHosters.get(row.id), riskReason(row), row.reason],
                      facets: [
                        { label: 'Причина', value: riskReason },
                        { label: 'Хостер', value: row => accountHosters.get(row.id) || 'Не указан' },
                      ],
                    }}
                  />
                )}
              </OpsDashboard>

              {activeTab === 'issues' && (
                <>
                  <ChartsGrid>
                    <DashboardPaymentsChart
                      payments={snap.payments}
                      settings={snap.settings}
                      transactionValue={transactionValue}
                      className="h-full"
                    />
                    <DashboardExpensesChart
                      transactionValue={transactionValue}
                      payments={snap.payments}
                      balanceLedger={snap.balanceLedger ?? []}
                      vps={snap.vps}
                      providers={snap.providers}
                      settings={snap.settings}
                      ratesData={ratesData}
                      className="h-full"
                    />
                  </ChartsGrid>
                  {settings?.showQuickActions !== false && (
                    <QuickActionGrid
                      className="dashboard-quick-actions"
                      actions={DASHBOARD_QUICK_ACTIONS}
                      title="Быстрые переходы"
                    />
                  )}
                </>
              )}
            </div>
          )
        }}
    </QueryState>
  )
}
