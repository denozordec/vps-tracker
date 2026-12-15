import { transactionAmounts } from '@/lib/chart-analytics'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { ChevronDownIcon, DownloadIcon, ReceiptTextIcon, ServerIcon } from 'lucide-react'
import { z } from 'zod'

import { snapshotQueryOptions, ratesQueryOptions } from '@/queries/snapshot'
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
  PaymentsPieChart,
  MonthlyTrendChart,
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
  filterPaymentsByPeriod,
  filterVpsByProjectKeys,
  periodLabel,
  projectKeysFromSearch,
  sumVpsMonthlyBurn,
} from '@/lib/project-analytics'
import '@/styles/reports.css'

const reportsSearchSchema = z.object({
  view: z.enum(['expenses', 'changes', 'payments']).optional().catch(undefined),
  project: z.union([z.string(), z.array(z.string())]).optional(),
  period: z.enum(['3m', '6m', '12m', 'all']).optional(),
})

export const Route = createFileRoute('/_auth/reports')({
  validateSearch: (search) => reportsSearchSchema.parse(search),
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(snapshotQueryOptions()),
  component: ReportsPage,
})

function ReportsPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { data: snapshot, isLoading, isError, error, refetch } = useQuery(snapshotQueryOptions())
  const settings = snapshot?.settings?.[0]
  const { data: ratesData = null } = useQuery(ratesQueryOptions(settings?.ratesUrl))
  const money = useMemo(
    () => transactionAmounts(snapshot, ratesData),
    [snapshot, ratesData],
  )
  const projects = useMemo(() => snapshot?.serverProjects ?? [], [snapshot?.serverProjects])
  const filters = useMemo(() => ({
    projectKeys: projectKeysFromSearch(search.project, projects),
    period: search.period ?? buildDefaultReportsFilters().period,
  }), [search.project, search.period, projects])
  const setFilters = (next: ReportsFiltersState) => void navigate({
    search: {
      view: search.view,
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
  const report = useMemo(
    () => financeReport(snapshot, money, filteredVps, projectOnly, filters.period),
    [snapshot, money, filteredVps, projectOnly, filters.period],
  )
  const filteredPayments = report.payments

  const trendPayments = useMemo(
    () => filters.period === 'all' ? filterPaymentsByPeriod(filteredPayments, '12m') : filteredPayments,
    [filteredPayments, filters.period],
  )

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
      })),
      `vps-report${suffix}.csv`,
    )
  }

  const active = filteredVps.filter(v => v.status === 'active')
  const analyticsCtx = { providers: snapshot?.providers ?? [], settings: snapshot?.settings ?? [], ratesData }
  const monthly = sumVpsMonthlyBurn(active, analyticsCtx)
  const expenseProps = { vps: active, ...analyticsCtx, total: monthly }
  const paymentProps = { settings: analyticsCtx.settings, transactionValue: money.transactionValue, period: filters.period }
  const currency = (settings?.baseCurrency || 'RUB').toUpperCase()
  const description = periodLabel(filters.period) + ' · ' + currency
  const showBreakdown = report.current.expenses.length > 0 && !report.current.missing.length
  const populated = Boolean(snapshot?.vps.length || snapshot?.payments.length || snapshot?.balanceLedger.length) && !isError

  return (
    <AnalyticsPage
      title="Отчёты"
      description="Расходы, платежи и динамика в разрезе проектов"
      heading={
        <SectionHeading kind="reports" title="Отчёты"
          meta={populated && (
            <>
              <span>Активные VPS <b>{active.length} из {filteredVps.length}</b></span>
              <span>Тарифы в месяц <b>{formatCurrency(monthly, currency)}</b></span>
              <span>Операций за период <b>{report.operations.length}</b></span>
            </>
          )}
          tools={populated && (
            <ReportsFiltersToolbar filters={filters} onChange={setFilters} projects={projects}
              shownVps={filteredVps.length} totalVps={snapshot?.vps.length ?? 0} />
          )}
        />
      }
      actions={
        <DropdownMenu>
          <DropdownMenuTrigger disabled={!populated || (!filteredVps.length && !report.operations.length)}
            render={<Button size="sm" variant="outline" />}>
            <DownloadIcon data-icon="inline-start" /> <span className="max-[390px]:sr-only">Экспорт </span>CSV <ChevronDownIcon data-icon="inline-end" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem disabled={!report.operations.length} onClick={() =>
              downloadFinanceCsv('operations-' + filters.period + '.csv', financeReportRows(report.operations, currency))}>
              <ReceiptTextIcon /> Операции за период · {report.operations.length}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!filteredVps.length} onClick={exportCsv}>
              <ServerIcon /> Список VPS · {filteredVps.length}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      skeleton={<Skeleton className="h-80 w-full" />}
      analyticsEmpty={!populated}
      emptyAction={
        <Button variant="outline" nativeButton={false} render={<Link to="/vps" />}>
          Перейти к VPS
        </Button>
      }
    >
      {data => projectOnly && filteredVps.length === 0 ? (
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
          <TabsList variant="line" aria-label="Раздел отчёта">
            <TabsTrigger value="expenses">Расходы</TabsTrigger>
            <TabsTrigger value="changes">Изменения</TabsTrigger>
            <TabsTrigger value="payments">Платежи и тарифы</TabsTrigger>
          </TabsList>
          <TabsContent value="expenses" className="report-analysis">
            <section aria-label="Расходы за период" className="report-payments">
              <ReportComparison report={report} currency={currency} projectOnly={projectOnly} />
              {showBreakdown && <ReportPie rows={report.types} baseCurrency={currency} description={description} expenses />}
            </section>
            {showBreakdown && (
              <section aria-label="Распределение расходов" className="report-expenses">
                <ReportExpenses rows={report.projects} description={description} currency={currency} total={report.current.total} byProject />
                <ReportExpenses rows={report.providers} description={description} currency={currency} total={report.current.total} />
              </section>
            )}
          </TabsContent>
          <TabsContent value="changes" className="report-analysis">
            <CostChanges report={report} snapshot={data} rates={ratesData} currency={currency} projectOnly={projectOnly}
              onCompare={() => setFilters({ ...filters, period: '3m' })} />
          </TabsContent>
          <TabsContent value="payments" className="report-analysis">
            <section aria-label="Платежи за период" className="report-payments">
              <MonthlyTrendChart payments={trendPayments} {...paymentProps} />
              <PaymentsPieChart payments={filteredPayments} {...paymentProps} />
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
