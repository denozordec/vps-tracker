import { toast } from 'sonner'
import { calendarDate } from '@cfdm/shared/utils/paid-until'
import { vpsCoverage, coverageLabels } from '@cfdm/shared/utils/coverage'
import type { ExpensePeriod, ReportSummary } from '@cfdm/shared/contracts/finance-report'
import type { DataSnapshot, RatesData } from '@/types/entities'
import { useSpaceId } from '@/lib/space'
import { financeOptions, useFinanceDay } from '@/queries/finance'
import { FinanceCoverage } from '@/components/domain/finance-coverage'
import { SelectField } from '@/components/select-field'
import { transactionAmounts } from '@/lib/chart-analytics'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { ChevronDownIcon, DownloadIcon, ReceiptTextIcon, ServerIcon } from 'lucide-react'
import { z } from 'zod'

import { inventoryQueryOptions, ratesQueryOptions } from '@/queries/snapshot'
import { Button } from '@cfdm/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@cfdm/ui/components/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@cfdm/ui/components/tabs'
import { AnalyticsPage } from '@/components/analytics-page'
import { SectionHeading } from '@/components/section-heading'
import { Skeleton } from '@cfdm/ui/components/skeleton'
import { EmptyState } from '@/components/empty-state'
import { CostChanges } from '@/components/domain/cost-changes'
import {
  MonthlyExpenseChart,
  ReportPaymentTrend,
  ProjectExpenseChart,
  ReportComparison,
  ReportExpenses,
  ReportPie,
} from '@/components/domain/charts'
import {
  ReportsFiltersToolbar,
  buildDefaultReportsFilters,
  type ReportsFiltersState,
} from '@/components/reports-filters-toolbar'
import { exportVpsCsv } from '@/lib/export-csv'
import { downloadFinanceCsv } from '@/lib/finance-csv'
import { financeReport, financeReportRows } from '@/lib/finance-reports'
import { formatCurrency, vpsTariffMonthlyBurn } from '@/lib/format'
import {
  filterVpsByProjectKeys,
  periodLabel,
  projectKeysFromSearch,
  sumVpsMonthlyBurn,
} from '@/lib/project-analytics'
import '@/styles/reports.css'

const reportsSearchSchema = z.object({
  mode: z.enum(['current','historical']).optional().catch(undefined),
  view: z.enum(['expenses', 'changes', 'payments']).optional().catch(undefined),
  project: z.union([z.string(), z.array(z.string())]).optional(),
  period: z.enum(['3m', '6m', '12m', 'all']).optional(),
})

export const Route = createFileRoute('/_auth/reports')({
  validateSearch: (search) => reportsSearchSchema.parse(search),
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(inventoryQueryOptions()),
  component: ReportsPage,
})

type Detail = Pick<DataSnapshot, 'payments' | 'balanceLedger'> & { rates: RatesData | null }

function comparisonPeriod(period: ExpensePeriod) {
  return { start: calendarDate(period.start)!, end: calendarDate(period.end)!, total: period.total ?? NaN,
    missing: period.missing, months: { size: period.months }, expenses: { length: period.count } }
}

function ReportsPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { spaceId } = useSpaceId()
  const today = useFinanceDay()
  const inventory = useQuery(inventoryQueryOptions(spaceId))
  const snapshot = inventory.data
  const settings = snapshot?.settings?.[0]
  const { data: ratesData = null } = useQuery(ratesQueryOptions(settings?.ratesUrl, spaceId))
  const mode = search.mode ?? 'current'
  const projects = useMemo(() => snapshot?.serverProjects ?? [], [snapshot?.serverProjects])
  const filters = useMemo(() => ({
    projectKeys: projectKeysFromSearch(search.project, projects),
    period: search.period ?? buildDefaultReportsFilters().period,
  }), [search.project, search.period, projects])
  const setFilters = (next: ReportsFiltersState) => void navigate({
    search: {
      view: search.view,
      mode: search.mode,
      project: next.projectKeys.length ? next.projectKeys : undefined,
      period: next.period === buildDefaultReportsFilters().period ? undefined : next.period,
    },
    replace: true, resetScroll: false,
  })

  const filteredVps = useMemo(() => {
    if (!snapshot) return []
    return filterVpsByProjectKeys(snapshot.vps, filters.projectKeys, projects)
  }, [snapshot, filters.projectKeys, projects])

  const projectOnly = filters.projectKeys.length > 0
  const params = new URLSearchParams({ period: filters.period, mode, today })
  for (const id of filters.projectKeys) params.append('project', id)
  const summary = useQuery({ ...financeOptions<ReportSummary>(spaceId, 'report', params), enabled: !!snapshot })
  const report = summary.data
  params.set('detail', '1')
  const details = useQuery({ ...financeOptions<Detail>(spaceId, 'report', params),
    enabled: !!snapshot && search.view === 'changes' })
  const makeReport = (data: Detail) => financeReport(snapshot && { ...snapshot, ...data },
    transactionAmounts(snapshot, data.rates, mode), filteredVps, projectOnly, filters.period, calendarDate(today)!)
  const detail = details.data && search.view === 'changes' ? makeReport(details.data) : null
  const exportOperations = async () => {
    const result = await details.refetch()
    if (result.isError || !result.data) return toast.error('Не удалось получить операции для экспорта')
    const rows = financeReportRows(makeReport(result.data).operations, currency)
    if (!rows.length) return toast.info('Нет операций за выбранный период')
    downloadFinanceCsv('operations-' + filters.period + '-' + mode + '.csv', rows)
  }

  const coverage = useMemo(() => snapshot && vpsCoverage({ ...snapshot, vps: filteredVps }, ratesData),
    [filteredVps, snapshot, ratesData])
  const exportCsv = () => {
    if (!snapshot) return
    const suffix =
      filters.projectKeys.length === 1
        ? `-${projects.find((p) => p.id === filters.projectKeys[0])?.name ?? 'project'}`
        : filters.projectKeys.length > 1
          ? '-filtered'
          : ''
    exportVpsCsv(
      filteredVps.map((v) => ({
        ip: v.ip,
        project: v.project ?? '',
        status: v.status,
        vcpu: v.vcpu,
        ramGb: v.ramGb,
        diskGb: v.diskGb,
        monthlyRate: vpsTariffMonthlyBurn(v),
        currency: v.currency,
        'Покрытие, %': coverage?.percent ?? '',
        'Причины исключения': v.status !== 'active' ? 'Неактивен' : coverage &&
          (Object.keys(coverage.missing) as (keyof typeof coverageLabels)[])
            .filter(key => coverage.missing[key].includes(v.id)).map(key => coverageLabels[key]).join(', '),
      })),
      `vps-report${suffix}.csv`,
    )
  }

  const active = filteredVps.filter(v => v.status === 'active')
  const analyticsCtx = { providers: snapshot?.providers ?? [], settings: snapshot?.settings ?? [], ratesData }
  const monthly = sumVpsMonthlyBurn(active, analyticsCtx)
  const expenseProps = { vps: active, ...analyticsCtx, total: monthly }
  const currency = (settings?.baseCurrency || 'RUB').toUpperCase()
  const description = periodLabel(filters.period) + ' · ' + currency + (mode === 'historical' ? ' · Курс на дату операции' : '')
  const showBreakdown = !!report?.current.count && !report.current.missing.length
  const populated = Boolean(snapshot?.vps.length || report?.operationCount || report?.previous?.count || filters.projectKeys.length)
  const count = report?.operationCount ?? 0

  return (
    <AnalyticsPage
      title="Отчёты"
      description="Расходы, платежи и динамика в разрезе проектов"
      heading={
        <SectionHeading kind="reports" title="Отчёты"
          meta={populated && (
            <>
              <span>Активные VPS <b>{active.length} из {filteredVps.length}</b></span>
              <span>Тарифы в месяц{coverage && coverage.included < coverage.total ? ' (неполные данные)' : ''} <b>{formatCurrency(monthly, currency)}</b></span>
              <span>Операций за период <b>{count}</b></span>
            </>
          )}
          tools={snapshot && (
            <ReportsFiltersToolbar filters={filters} onChange={setFilters} projects={projects}
              shownVps={filteredVps.length} totalVps={snapshot?.vps.length ?? 0} />
          )}
        />
      }
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger disabled={!populated || (!filteredVps.length && !count)}
            render={<Button size="sm" variant="outline" />}>
            <DownloadIcon data-icon="inline-start" /> <span className="max-[390px]:sr-only">Экспорт </span>CSV <ChevronDownIcon data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={!count || details.isFetching} onClick={() => void exportOperations()}>
              <ReceiptTextIcon /> Операции за период · {count}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!filteredVps.length} onClick={exportCsv}>
              <ServerIcon /> Список VPS · {filteredVps.length}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
      data={snapshot && report ? snapshot : undefined}
      isLoading={inventory.isLoading || summary.isLoading}
      isError={inventory.isError || summary.isError}
      error={inventory.error ?? summary.error}
      onRetry={() => { void inventory.refetch(); if (snapshot) void summary.refetch() }}
      skeleton={<Skeleton className="h-80 w-full" />}
      analyticsEmpty={!populated}
      emptyAction={
        <Button variant="outline" nativeButton={false} render={<Link to="/vps" />}>
          Перейти к VPS
        </Button>
      }
    >
      {data => !report ? null : projectOnly && filteredVps.length === 0 ? (
        <EmptyState
          title="Нет данных по фильтру"
          description="Выберите другие проекты или сбросьте фильтры"
          action={
            <Button variant="outline" onClick={() => setFilters(buildDefaultReportsFilters())}>
              Сбросить фильтры
            </Button>
          }
        />
      ) : (
        <Tabs value={search.view ?? 'expenses'} className="flex-col gap-4 report-views"
          onValueChange={view => void navigate({
            search: { ...search, view: view === 'changes' || view === 'payments' ? view : undefined },
            resetScroll: false,
          })}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FinanceCoverage snapshot={{ ...data, vps: filteredVps }} rates={ratesData} />
            <SelectField size="sm" aria-label="Курс для операций" value={mode}
              options={[{ value: 'current', label: 'Текущий курс' }, { value: 'historical', label: 'Курс на дату операции' }]}
              onValueChange={value => void navigate({ search: { ...search, mode: value === 'historical' ? 'historical' : undefined }, replace: true, resetScroll: false })} />
          </div>
          <TabsList variant="line" aria-label="Раздел отчёта">
            <TabsTrigger value="expenses">Расходы</TabsTrigger>
            <TabsTrigger value="changes">Изменения</TabsTrigger>
            <TabsTrigger value="payments">Платежи и тарифы</TabsTrigger>
          </TabsList>
          <TabsContent value="expenses" className="report-analysis">
            <section aria-label="Расходы за период" className="report-payments">
              <ReportComparison report={{ ...report, current: comparisonPeriod(report.current),
                previous: report.previous && comparisonPeriod(report.previous) }} currency={currency} projectOnly={projectOnly} />
              {showBreakdown && <ReportPie rows={report.types.map(row => ({ ...row, amount: row.amount ?? NaN }))} baseCurrency={currency} description={description} expenses />}
            </section>
            {showBreakdown && (
              <section aria-label="Распределение расходов" className="report-expenses">
                <ReportExpenses rows={report.projects.map(row => ({ ...row, expense: row.expense ?? NaN }))} description={description} currency={currency} total={report.current.total ?? NaN} byProject />
                <ReportExpenses rows={report.providers.map(row => ({ ...row, expense: row.expense ?? NaN }))} description={description} currency={currency} total={report.current.total ?? NaN} />
              </section>
            )}
          </TabsContent>
          <TabsContent value="changes" className="report-analysis">
            {details.isError ? <Button variant="outline" onClick={() => void details.refetch()}>Повторить загрузку операций</Button>
              : detail ? <CostChanges report={detail} snapshot={data} rates={details.data?.rates ?? null} mode={mode} currency={currency} projectOnly={projectOnly}
                onCompare={() => setFilters({ ...filters, period: '3m' })} />
              : <Skeleton className="h-72 w-full" />}
          </TabsContent>
          <TabsContent value="payments" className="report-analysis">
            <section aria-label="Платежи за период" className="report-payments">
              <ReportPaymentTrend data={report.paymentMonths.map(row => ({ ...row, amount: row.amount ?? NaN }))}
                period={filters.period} baseCurrency={currency} />
              <ReportPie rows={report.paymentTypes.map(row => ({ ...row, amount: row.amount ?? NaN }))}
                baseCurrency={currency} description={description} />
            </section>
            <section aria-label="Ежемесячные расходы на активные VPS" className="report-expenses">
              <ProjectExpenseChart {...expenseProps} projects={projects} />
              <MonthlyExpenseChart {...expenseProps} />
            </section>
          </TabsContent>
        </Tabs>
      )}
    </AnalyticsPage>
  )
}
