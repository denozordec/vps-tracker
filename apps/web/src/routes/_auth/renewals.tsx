import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { format } from 'date-fns'
import { ru } from 'date-fns/locale'
import {
  CalendarClockIcon, CalendarDaysIcon, CoinsIcon, DownloadIcon, FolderKanbanIcon, ServerIcon, UserRoundIcon,
} from 'lucide-react'

import { Button } from '@cfdm/ui/components/button'
import { coverageLabels, vpsCoverage } from '@cfdm/shared/utils/coverage'
import { ToggleGroup, ToggleGroupItem } from '@cfdm/ui/components/toggle-group'
import { Skeleton } from '@cfdm/ui/components/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@cfdm/ui/components/tooltip'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { dataGridCellStack } from '@/components/data-grid-cells'
import type { DataGridColumn } from '@/components/data-grid-types'
import { RenewalCalendar } from '@/components/domain/renewal-calendar'
import { RenewalFunding } from '@/components/domain/renewal-funding'
import { PlanningReports } from '@/components/domain/planning-reports'
import { ServerIdentity, ServerTerm } from '@/components/domain/vps-inventory'
import { InventoryFilters } from '@/components/inventory-filters'
import { ListFiltersBar } from '@/components/list-filters-bar'
import { PageShell } from '@/components/page-shell'
import { PageHeader } from '@/components/page-header'
import { ProjectColorDot } from '@/components/project-color-dot'
import { QueryState } from '@/components/query-state'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { SectionHeading } from '@/components/section-heading'
import { TruncatedText } from '@/components/truncated-text'
import { downloadFinanceCsv } from '@/lib/finance-csv'
import { buildRenewalSchedule, renewalCsvRows, renewalTones, type RenewalFilters, type RenewalSchedule } from '@/lib/finance-renewals'
import { environmentLabel, formatCurrency, localDateKey, vpsTariffMonthlyBurn } from '@/lib/format'
import { NO_PROJECT_KEY } from '@/lib/project-analytics'
import { fundingForSchedule } from '@/lib/renewal-funding'
import { inventoryQueryOptions } from '@/queries/snapshot'
import { usePlanning } from '@/queries/planning'
import '@/styles/vps-inventory.css'
import '@/styles/renewals.css'

export const Route = createFileRoute('/_auth/renewals')({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(inventoryQueryOptions()),
  component: RenewalsPage,
})

function RenewalsPage() {
  const [view, setView] = useState('schedule')
  const [horizon, setHorizon] = useState('30')
  const [filters, setFilters] = useState<RenewalFilters>({})
  const [showCalendar, setShowCalendar] = useState(false)
  const { data: snapshot, isLoading, isError, error, refetch } = useQuery(inventoryQueryOptions())
  const settings = snapshot?.settings[0]
  const planning = usePlanning(settings?.ratesUrl, view === 'budget')
  const { rates, estimates, today, balances, loadingRates } = planning
  const currency = settings?.baseCurrency || 'RUB'
  const fullPlan = useMemo(
    () => view === 'schedule' && snapshot ? buildRenewalSchedule(snapshot, rates, today, Number(horizon), {}, estimates) : undefined,
    [snapshot, rates, today, horizon, estimates, view],
  )
  const funding = useMemo(() => snapshot && fullPlan && fundingForSchedule(snapshot, fullPlan, balances.dataUpdatedAt || undefined),
    [snapshot, fullPlan, balances.dataUpdatedAt])
  const filtered = Object.values(filters).some(Boolean)
  const schedule = useMemo(
    () => filtered && snapshot && fullPlan
      ? buildRenewalSchedule(snapshot, rates, fullPlan.today, Number(horizon), filters, estimates)
      : fullPlan,
    [filtered, snapshot, rates, fullPlan, horizon, filters, estimates],
  )
  const coverage = useMemo(() => snapshot && schedule &&
    vpsCoverage({ ...snapshot, vps: schedule.rows.map(row => row.vps) }, rates), [snapshot, schedule, rates])
  const accounts = snapshot?.providerAccounts.filter(a => !filters.providerId || a.providerId === filters.providerId)
  const projects = snapshot?.serverProjects ?? []
  function updateFilters(change: RenewalFilters) {
    setFilters(current => ({ ...current, ...change }))
  }
  function exportCsv() {
    if (!schedule || !coverage) return
    const date = localDateKey(filters.date ?? schedule.end)
    downloadFinanceCsv(`renewals-${date}.csv`, renewalCsvRows(schedule, currency).map((row, i) => {
      const { missing } = schedule.rows[i]
      return {
        ...row, 'Учтено VPS': coverage.included, 'Всего VPS': coverage.total, 'Покрытие, %': coverage.percent ?? '',
        'Причина пропуска': missing ? coverageLabels[missing] : '',
      }
    }))
  }

  const tabs = <CountedLineTabs value={view} onValueChange={setView} tabs={[
    { id: 'schedule', label: 'Продления' }, { id: 'budget', label: 'Бюджет' }, { id: 'reconcile', label: 'Сверка' },
  ]} />
  if (view !== 'schedule') {
    const plans = view === 'budget' ? planning.plans : undefined
    return (
      <PageShell className="renewals-page">
        {tabs}
        <QueryState data={snapshot} isLoading={isLoading || balances.isLoading || loadingRates || !!plans?.isLoading}
          isError={isError || balances.isError || !!plans?.isError} error={error || balances.error || plans?.error}
          onRetry={() => { void refetch(); void balances.refetch(); void plans?.refetch() }}>
          {data => <PlanningReports data={data} planning={planning} budget={view === 'budget'}
            initialFilters={{ accountId: filters.accountId, providerId: filters.providerId, projectId: filters.projectId }} />}
        </QueryState>
      </PageShell>
    )
  }

  const columns: DataGridColumn<RenewalSchedule['rows'][number]>[] = [
    {
      key: 'date', header: 'Срок оплаты', size: 130, icon: CalendarClockIcon,
      sortValue: row => row.days, sortingFn: 'basic',
      cell: row => <ServerTerm date={row.date} daily={row.vps.tariffType === 'daily'} />,
    },
    {
      key: 'server', header: 'Сервер', size: 188, icon: ServerIcon,
      sortValue: row => row.vps.dns || row.vps.ip || row.vps.id,
      cell: row => <ServerIdentity vps={row.vps} />,
    },
    {
      key: 'account', header: 'Аккаунт', size: 165, icon: UserRoundIcon,
      sortValue: row => [row.account, row.provider].join(' '),
      cell: row => dataGridCellStack(row.account || '—', row.provider || '—', 'gap-0.5'),
    },
    {
      key: 'project', header: 'Проект', size: 130, icon: FolderKanbanIcon,
      sortValue: row => row.project || '',
      cell: ({ project, vps }) => {
        const color = projects.find(p => p.name === project)?.color
        return (
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex items-center gap-1.5 font-medium">
              {color && <ProjectColorDot color={color} />}
              <TruncatedText>{project || '—'}</TruncatedText>
            </div>
            <TruncatedText className="text-xs text-muted-foreground">{vps.environment ? environmentLabel(vps.environment) : '—'}</TruncatedText>
          </div>
        )
      },
    },
    {
      key: 'cost', header: 'За 30 дней', size: 116, icon: CoinsIcon,
      headerClassName: 'text-right [&>div]:justify-end', className: 'text-right',
      sortValue: row => Number.isFinite(row.cost) ? row.cost : Infinity, sortingFn: 'basic',
      cell: row => dataGridCellStack(
        Number.isFinite(row.cost)
          ? formatCurrency(row.cost, currency)
          : row.missing === 'fx' ? formatCurrency(vpsTariffMonthlyBurn(row.vps), row.currency) : '—',
        row.missing ? coverageLabels[row.missing] : row.vps.tariffType === 'daily' ? 'за 30 дней' : undefined,
        'items-end gap-0.5 tabular-nums',
      ),
    },
  ]

  return (
    <PageShell className="renewals-page">
      {tabs}
      <PageHeader title="Продления" actions={
        <Button size="sm" variant="outline" disabled={!schedule?.count || isError} onClick={exportCsv}>
          <DownloadIcon data-icon="inline-start" />
          <span className="max-[380px]:sr-only">Экспорт </span>CSV
        </Button>
      } />
      <SectionHeading kind="renewals" title="Продления"
        meta={schedule && !isError && (
          <>
            <span>{filters.date
              ? format(filters.date, 'd MMMM yyyy', { locale: ru })
              : `По ${format(schedule.end, 'd MMMM yyyy', { locale: ru })} включительно`}</span>
            <span>В графике <b>{schedule.count} VPS</b></span>
            {coverage && coverage.percent != null && <span>Учтено <b>{coverage.included} из {coverage.total} · {coverage.percent} %</b></span>}
            <Tooltip>
              <TooltipTrigger render={<span tabIndex={0} role="status" className="renewal-forecast" />}>
                Оценка за 30 дней <b>{schedule.missingRates ? 'неполные данные' : formatCurrency(schedule.total, currency)}</b>
              </TooltipTrigger>
              <TooltipContent side="top">
                <span className="grid gap-1 tabular-nums">
                  <strong>{filters.date
                    ? format(filters.date, 'd MMMM yyyy', { locale: ru })
                    : `Сроки по ${format(schedule.end, 'd MMMM yyyy', { locale: ru })}`} · {schedule.count} VPS</strong>
                  {(['overdue', 'soon', 'later'] as const).map(tone => schedule[tone] > 0 && (
                    <span key={tone} className="flex justify-between gap-4">
                      <span>{renewalTones[tone]} · {schedule[tone]} VPS</span>
                      <b>{Number.isFinite(schedule.amounts[tone]) ? formatCurrency(schedule.amounts[tone], currency) : '—'}</b>
                    </span>
                  ))}
                </span>
              </TooltipContent>
            </Tooltip>
            {schedule.missingRates > 0 && coverage?.partialAmount != null && <span data-health="warning">
              Неполная сумма <b>{formatCurrency(coverage.partialAmount, currency)}</b>
            </span>}
          </>
        )}
        tools={<>
          <ToggleGroup
            size="sm"
            spacing={1}
            className="list-status-tabs"
            value={[horizon]}
            onValueChange={([value]) => {
              if (!value) return
              setHorizon(value)
              updateFilters({ date: undefined })
            }}
            aria-label="Горизонт продлений"
          >
            {['7', '30', '90'].map(days => (
              <ToggleGroupItem key={days} value={days}>{days} дней</ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button size="sm" variant="outline" className="renewal-toggle" aria-controls="renewal-calendar"
            aria-expanded={showCalendar} onClick={() => setShowCalendar(!showCalendar)} disabled={!schedule || isError}>
            <CalendarDaysIcon data-icon="inline-start" />
            <span>Календарь</span>
          </Button>
        </>}
      />
      {balances.isError && <p role="alert" className="text-sm">
        Расчёт остатков недоступен. Сроки рассчитаны по снимку баланса.{' '}
        <Button type="button" size="sm" variant="outline" onClick={() => balances.refetch()}>Повторить</Button>
      </p>}
      <QueryState
        data={schedule}
        isLoading={isLoading || balances.isLoading || loadingRates}
        isError={isError}
        error={error}
        onRetry={() => refetch()}
        skeleton={
          <div className="renewal-layout">
            <Skeleton className="h-96" />
            <Skeleton className="h-80" />
          </div>
        }
      >
        {(plan) => (
          <div className="renewal-layout" data-open={showCalendar || undefined}>
            <div className="flex min-w-0 flex-col gap-3">
              {funding && funding.size > 0 && (
                <RenewalFunding key={horizon} accounts={funding} horizon={horizon} selected={filters.accountId}
                  onSelect={accountId => accountId ? setFilters({ accountId }) : updateFilters({ accountId })} />
              )}
              {plan.missingRates > 0 && <details className="text-sm">
                <summary className="cursor-pointer">Пропуски в оценке · {plan.missingRates} VPS</summary>
                <ul className="mt-2 grid gap-1">
                  {plan.rows.map(({ vps, missing }) => missing && <li key={vps.id}>
                    <Link className="underline underline-offset-2" to="/vps/$vpsId" params={{ vpsId: vps.id }}>
                      {vps.dns || vps.ip || vps.id}
                    </Link> · {coverageLabels[missing]}
                  </li>)}
                </ul>
              </details>}
              {plan.undated.length > 0 && (
                <details className="text-xs">
                  <summary className="cursor-pointer">Без срока оплаты · {plan.undated.length} VPS вне прогноза</summary>
                  <ul className="mt-2 grid gap-2">
                    {plan.undated.map(v => <li key={v.id}>
                      <Link className="underline underline-offset-2" to="/vps/$vpsId" params={{ vpsId: v.id }}>{v.dns || v.ip || v.id}</Link>
                    </li>)}
                  </ul>
                </details>
              )}
              <ResourcePage
                columns={columnDefFromDataGrid(columns)}
                data={plan.rows}
                getRowId={row => row.vps.id}
                emptyTitle={filtered ? 'Нет продлений по фильтрам' : 'В этом периоде нет продлений'}
                emptyDescription={filtered ? 'Измените условия или сбросьте фильтры.' : 'Нет активных VPS с расчётным сроком оплаты в этом периоде.'}
                emptyAction={filtered && <Button variant="outline" onClick={() => setFilters({})}>Сбросить фильтры</Button>}
                toolbarExtra={
                  <ListFiltersBar
                    tabs={
                      <CountedLineTabs
                        className="table-status"
                        listClassName="list-status-tabs"
                        tabs={[
                          { id: 'all', label: 'Все', count: plan.tabCounts.all },
                          { id: 'overdue', label: renewalTones.overdue, count: plan.tabCounts.overdue },
                          { id: 'soon', label: renewalTones.soon, count: plan.tabCounts.soon },
                          { id: 'later', label: renewalTones.later, count: plan.tabCounts.later },
                        ]}
                        value={filters.tone ?? 'all'}
                        onValueChange={tone => updateFilters({ tone: tone === 'all' ? undefined : tone })}
                      />
                    }
                    search={{
                      name: 'renewals-search', placeholder: 'Сервер, IP, аккаунт…',
                      value: filters.search ?? '', onChange: search => updateFilters({ search }),
                    }}
                    controls={
                      <InventoryFilters
                        fields={[
                          { key: 'providerId', label: 'Хостер', options: (snapshot?.providers ?? []).map(p => ({ value: p.id, label: p.name })) },
                          { key: 'accountId', label: 'Аккаунт', options: (accounts ?? []).map(a => ({ value: a.id, label: a.name })) },
                          { key: 'projectId', label: 'Проект', options: [
                            { value: NO_PROJECT_KEY, label: 'Без проекта' },
                            ...projects.map(p => ({ value: p.id, label: p.name })),
                          ] },
                        ]}
                        values={{ providerId: filters.providerId, accountId: filters.accountId, projectId: filters.projectId }}
                        onChange={(key, value) => updateFilters(key === 'providerId'
                          ? { providerId: value, accountId: undefined }
                          : { [key]: value })}
                      />
                    }
                    chips={filters.date ? [{
                      id: 'renewal-date', label: format(filters.date, 'd MMMM yyyy', { locale: ru }),
                      onRemove: () => updateFilters({ date: undefined }),
                    }] : undefined}
                    shown={plan.count}
                    total={plan.tabCounts.all}
                    showReset={filtered}
                    onReset={() => setFilters({})}
                  />
                }
              />
              {plan.count > 0 && (
                <p className="text-xs text-muted-foreground">
                  Каждый VPS учтён один раз. Для суточных тарифов берём расход за 30 дней и рассчитываем срок по общему балансу аккаунта.
                </p>
              )}
            </div>
            <RenewalCalendar schedule={plan} selected={filters.date} onSelect={date => {
              updateFilters({ date })
              setShowCalendar(false)
            }} />
          </div>
        )}
      </QueryState>
    </PageShell>
  )
}
