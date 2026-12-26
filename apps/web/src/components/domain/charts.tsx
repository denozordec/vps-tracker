import { roundMoney } from '@cfdm/shared/utils/billing'
import { MoneySum } from '@cfdm/shared/utils/money'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  XAxis,
  YAxis,
  Cell,
  Pie,
  PieChart,
  Tooltip as RechartsTooltip,
  useActiveTooltipCoordinate,
  useActiveTooltipDataPoints,
  useChartHeight,
  useChartWidth,
  useYAxisScale,
} from 'recharts'
import {
  ChartContainer,
  ChartTooltipContent,
  type ChartConfig,
} from '@cfdm/ui/components/chart'
import {
  Frame,
  FrameDescription,
  FrameHeader,
  FramePanel,
  FrameTitle,
} from '@/components/reui/frame'
import { cn } from '@cfdm/ui/lib/utils'
import type { ReactElement, ReactNode } from 'react'
import { useId, useLayoutEffect, useMemo, useState } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@cfdm/ui/components/tooltip'

import { SelectField } from '@/components/select-field'
import {
  formatMonthShortRu,
  chartAmount,
  aggregatePaymentsByMonthYear,
  aggregateDashboardExpensesByMonthYear,
  availablePaymentYears,
  availableExpenseYears,
  type PaymentChartFilter,
  type TransactionValue,
} from '@/lib/chart-analytics'

import type { Vps, Provider, Payment, Settings, RatesData, ServerProject, BalanceLedgerRow } from '@/types/entities'
import {
  canonicalPaymentType,
  convertVpsMonthlyBurnToBase,
  formatCurrency,
  monthKey,
  paymentTypeLabel,
} from '@/lib/format'
import { providerByIdMap } from '@/lib/billmanager'
import { aggregateBurnByProject, periodLabel, type ReportsPeriod } from '@/lib/project-analytics'
import { Building2Icon, ChartPieIcon, ChartSplineIcon, FolderKanbanIcon, type LucideIcon } from 'lucide-react'
import { IconTile } from '@/components/reui/icon-tile'
import { Badge } from '@/components/reui/badge'
import type { financeReport } from '@/lib/finance-reports'
import { EmptyState } from '@/components/empty-state'
import '@/styles/chart-focus.css'

const activeBar = { stroke: 'var(--foreground)', strokeWidth: 1.5 }
const barCursor = { fill: 'var(--muted)', fillOpacity: 0.55 }

// На осевых графиках Recharts даёт высоту курсора, а нам нужна вершина столбца или точки.
export function ChartFocusTooltip({ children, line, onSlice, compare }: {
  children: ReactElement
  line?: boolean
  onSlice?: (key: string | undefined) => void
  compare?: boolean
}) {
  const coordinate = useActiveTooltipCoordinate()
  const point = useActiveTooltipDataPoints<{ amount?: number; prior?: number; type?: string; key?: string }>()?.[0]
  const scale = useYAxisScale()
  const width = useChartWidth()
  const height = useChartHeight()
  const slice = point?.type ?? point?.key
  useLayoutEffect(() => { onSlice?.(slice) }, [slice, onSlice])
  const x = onSlice && width ? width / 2 : coordinate?.x
  const amount = compare ? Math.max(point?.amount ?? 0, point?.prior ?? 0) : point?.amount
  // Кольцо меняет значение в центре. Оставляем его открытым для всех секторов.
  const y = onSlice ? 0 : amount != null ? scale?.(amount) ?? coordinate?.y : coordinate?.y
  const anchor = width && height && x != null && y != null ? { x, y } : undefined
  const translate = anchor && width
    ? `clamp(${-anchor.x}px, -50%, calc(${width - anchor.x}px - 100%)) calc(-100% - 8px)`
    : undefined
  return (
    <RechartsTooltip
      isAnimationActive={false}
      position={anchor}
      wrapperStyle={{ zIndex: 5, width: 'max-content', maxWidth: width, translate }}
      cursor={onSlice ? false : line ? { stroke: 'var(--muted-foreground)', strokeDasharray: '3 3' } : barCursor}
      content={children}
    />
  )
}

function ChartEmpty({ message }: { message: string }) {
  return (
    <EmptyState
      title={message}
      className="min-h-72 w-full flex-1 py-0"
      stackedIcon
    />
  )
}

/** Chart-15 Frame shell. Preview: https://reui.io/preview/base/chart-15 */
export function DashboardBarChart({
  title,
  description,
  action,
  className,
  ariaLabel,
  data,
  config,
  baseCurrency,
  year,
}: {
  title: string
  description?: ReactNode
  action: ReactNode
  className?: string
  ariaLabel: string
  data: { month: string; amount: number }[]
  config: ChartConfig
  baseCurrency: string
  year: number
}) {
  const gradient = useId()
  return (
    <Frame dense spacing="sm" className={cn('dashboard-chart w-full', className)}>
      <FrameHeader className="flex-row items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-px">
          <FrameTitle>{title}</FrameTitle>
          {description ? <FrameDescription>{description}</FrameDescription> : null}
        </div>
        {action}
      </FrameHeader>
      <FramePanel className="flex flex-1 flex-col items-center justify-center">
        {data.some((row) => !Number.isFinite(row.amount)) ? (
          <ChartEmpty message="Нет курса для пересчёта" />
        ) : !data.some((row) => row.amount > 0) ? (
          <ChartEmpty message="Нет данных за выбранный период" />
        ) : (
          <ChartContainer config={config} className="aspect-auto h-60 w-full" aria-label={ariaLabel}>
            <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-amount)" stopOpacity={0.94} />
                  <stop offset="100%" stopColor="var(--color-amount)" stopOpacity={0.56} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.65} strokeDasharray="3 4" />
              <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} minTickGap={8} />
              <YAxis tickLine={false} axisLine={false} width={62} tickFormatter={axisAmount.format} tickMargin={8} />
              <ChartFocusTooltip>
                <ChartTooltipContent className="chart-reading"
                  labelFormatter={month => `${title} · ${month} ${year}`}
                  formatter={v => <strong>{formatCurrency(Number(v), baseCurrency)}</strong>} />
              </ChartFocusTooltip>
              <Bar dataKey="amount" fill={`url(#${gradient})`} radius={[4, 4, 0, 0]} maxBarSize={32}
                activeBar={{ ...activeBar, fill: 'var(--color-amount)' }} isAnimationActive={false} />
            </BarChart>
          </ChartContainer>
        )}
      </FramePanel>
    </Frame>
  )
}

// Financial panels use the same Frame and chart tokens as the dashboard.
function ReportPanel({
  icon: Icon, title, description, children,
}: {
  icon: LucideIcon
  title: string
  description: string
  children: ReactNode
}) {
  return (
    <Frame spacing="sm" dense>
      <FrameHeader className="flex-row items-center gap-2.5">
        <IconTile size="sm" variant="outline" aria-hidden="true">
          <Icon />
        </IconTile>
        <div className="flex flex-col gap-px">
          <FrameTitle>{title}</FrameTitle>
          <FrameDescription>{description}</FrameDescription>
        </div>
      </FrameHeader>
      <FramePanel className="flex flex-col justify-center gap-3">
        {children}
      </FramePanel>
    </Frame>
  )
}

const reportShare = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 })

function ChartLabel({ children, detail, onHighlight, active }: {
  children: ReactElement
  detail: ReactNode
  onHighlight?: (highlight: boolean) => void
  active?: boolean
}) {
  return (
    <Tooltip>
      <TooltipTrigger delay={0} tabIndex={0} render={children} className="chart-reading-row"
        data-chart-active={active || undefined}
        onMouseEnter={() => onHighlight?.(true)} onMouseLeave={() => onHighlight?.(false)}
        onFocus={() => onHighlight?.(true)} onBlur={() => onHighlight?.(false)} />
      <TooltipContent className="flex-col items-start tabular-nums">{detail}</TooltipContent>
    </Tooltip>
  )
}

export function chartSector(color: string | undefined, highlighted: string | undefined, key: string) {
  return {
    fill: color,
    fillOpacity: highlighted && highlighted !== key ? 0.4 : 1,
    stroke: highlighted === key ? color : 'none',
    strokeWidth: 3,
  }
}

type ExpenseRow = { key: string; name: string; expense: number; color?: string | null }

export function ReportExpenses({ rows, currency, total, byProject = false, description = 'Текущие тарифы активных VPS · в месяц' }: {
  rows: ExpenseRow[]
  currency: string
  total: number
  byProject?: boolean
  description?: string
}) {
  const title = byProject ? 'Расходы по проектам' : 'Расходы по хостерам'
  return (
    <ReportPanel
      icon={byProject ? FolderKanbanIcon : Building2Icon}
      title={title}
      description={description}
    >
      {!Number.isFinite(total) || rows.some(row => !Number.isFinite(row.expense)) ? (
        <ChartEmpty message="Нет курса для пересчёта" />
      ) : !rows.length || !total ? (
        <ChartEmpty message="Нет расходов для выбранных VPS" />
      ) : (
        <ol className="flex flex-col gap-4 px-1 py-1" aria-label={title}>
          {rows.map(row => {
            const color = byProject ? row.color || 'var(--muted-foreground)' : 'var(--chart-1)'
            const share = row.expense / total
            return (
              <ChartLabel key={row.key} detail={<>
                <strong>{row.name} · {reportShare.format(share)}</strong>
                <span>{formatCurrency(row.expense, currency)} из {formatCurrency(total, currency)}</span>
              </>}>
                <li className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 text-[13px] tabular-nums">
                    <span className="min-w-0 truncate">{row.name}</span>
                    <span className="flex shrink-0 items-center gap-3">
                      <span className="font-medium">{formatCurrency(row.expense, currency)}</span>
                      <span className="w-14 text-right text-xs text-muted-foreground">{reportShare.format(share)}</span>
                    </span>
                  </div>
                  <div className="chart-reading-bar h-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <div className="h-full rounded-full" style={{ width: Math.min(100, 100 * share) + '%', backgroundColor: color }} />
                  </div>
                </li>
              </ChartLabel>
            )
          })}
        </ol>
      )}
    </ReportPanel>
  )
}

type ExpenseProps = {
  vps: Vps[]
  providers: Provider[]
  settings: Settings[]
  ratesData: RatesData | null
  total: number
}

export function MonthlyExpenseChart({ vps, providers, settings, ratesData, total }: ExpenseProps) {
  const baseCurrency = (settings[0]?.baseCurrency ?? 'RUB').toUpperCase()
  const providerById = providerByIdMap(providers)
  const monthlyByProvider = new Map<string, number>()
  for (const v of vps) {
    if (v.status !== 'active') continue
    const converted = convertVpsMonthlyBurnToBase(v, providerById.get(v.providerId), settings, ratesData)
    monthlyByProvider.set(v.providerId, (monthlyByProvider.get(v.providerId) ?? 0) + converted)
  }
  const rows = Array.from(monthlyByProvider, ([key, value]) => ({
    key, name: providerById.get(key)?.name ?? '—', expense: roundMoney(value),
  })).sort((a, b) => b.expense - a.expense).slice(0, 10)
  return <ReportExpenses rows={rows} currency={baseCurrency} total={total} />
}

export function ProjectExpenseChart({ vps, providers, settings, ratesData, projects, total }: ExpenseProps & {
  projects: ServerProject[]
}) {
  const rows = aggregateBurnByProject(vps, projects, { providers, settings, ratesData })
  return <ReportExpenses rows={rows} currency={settings[0]?.baseCurrency ?? 'RUB'} total={total} byProject />
}

const paymentColors: Record<string, string> = {
  direct_vps_payment: 'var(--chart-1)',
  provider_balance_topup: 'var(--chart-2)',
  daily_debit: 'var(--chart-3)',
  monthly_debit: 'var(--chart-4)',
  balance_debit: 'var(--chart-2)',
}

type PaymentsProps = {
  payments: Payment[]
  settings: Settings[]
  transactionValue: TransactionValue
  period: ReportsPeriod
}

// ReUI PRO chart-13 · https://reui.io/preview/base/chart-13?ref=mcp
export function PaymentsPieChart({ payments, settings, transactionValue, period }: PaymentsProps) {
  const baseCurrency = (settings[0]?.baseCurrency ?? 'RUB').toUpperCase()
  const rows = payments.map(p => ({ type: canonicalPaymentType(p.type), amount: chartAmount(p, transactionValue) }))
  return <ReportPie rows={rows} baseCurrency={baseCurrency} description={periodLabel(period) + ' · ' + baseCurrency} />
}

export function ReportPie({ rows, baseCurrency, description, expenses = false, total: exactTotal }: {
  rows: { type: string; amount: ReturnType<typeof chartAmount> }[]
  total?: number
  baseCurrency: string
  description: string
  expenses?: boolean
}) {
  const title = expenses ? 'Структура расходов' : 'Платежи по типам'
  const [slice, setSlice] = useState<string>()
  const [legend, setLegend] = useState<string>()
  const byType = new Map<string, MoneySum>()
  const sum = new MoneySum()
  for (const { type, amount } of rows) {
    byType.set(type, (byType.get(type) ?? new MoneySum()).add(amount))
    if (exactTotal === undefined) sum.add(amount)
  }
  const data = Array.from(byType, ([type, value]) => ({ type, amount: value.rounded() }))
    .filter(row => row.amount !== 0)
    .sort((a, b) => b.amount - a.amount)
  const total = exactTotal ?? sum.rounded()
  const highlighted = data.find(row => row.type === (legend ?? slice))
  const chartConfig: ChartConfig = { amount: { label: title } }
  data.forEach(row => {
    chartConfig[row.type] = {
      label: row.type === 'direct_vps_payment' ? 'Оплата VPS'
        : row.type === 'provider_balance_topup' ? 'Пополнение баланса'
        : row.type === 'balance_debit' ? 'Списание с баланса' : paymentTypeLabel(row.type),
      color: paymentColors[row.type] ?? 'var(--muted-foreground)',
    }
  })
  return (
    <ReportPanel
      icon={ChartPieIcon}
      title={title}
      description={description}
    >
      {!Number.isFinite(total) ? (
        <ChartEmpty message="Нет курса для пересчёта" />
      ) : !total ? (
        <ChartEmpty message={expenses ? 'Нет данных о расходах' : 'Нет данных о платежах'} />
      ) : (
        <>
          <div className="relative">
            <ChartContainer config={chartConfig} className="mx-auto aspect-auto h-40 w-full" aria-label={title}>
              <PieChart>
                <ChartFocusTooltip onSlice={setSlice}>
                  <ChartTooltipContent labelKey="type" className="chart-reading"
                    formatter={v => <strong>{formatCurrency(Number(v), baseCurrency)} · {reportShare.format(Number(v) / total)}</strong>} />
                </ChartFocusTooltip>
                <Pie
                  data={data} dataKey="amount" nameKey="type" innerRadius={62} outerRadius={75}
                  startAngle={90} endAngle={-270} paddingAngle={data.length > 1 ? 2 : 0}
                  cornerRadius={4} stroke="none" isAnimationActive={false}
                >
                  {data.map(row => <Cell key={row.type} {...chartSector(chartConfig[row.type]?.color, highlighted?.type, row.type)} />)}
                </Pie>
              </PieChart>
            </ChartContainer>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-0.5">
              <span className="text-xs text-muted-foreground">{highlighted ? reportShare.format(highlighted.amount / total) : 'Всего'}</span>
              <span className="max-w-28 text-center text-sm leading-tight font-semibold tracking-tight tabular-nums wrap-anywhere">
                {formatCurrency(highlighted?.amount ?? total, baseCurrency)}
              </span>
            </div>
          </div>
          <ul className="flex flex-col gap-2.5 px-1">
            {data.map(row => (
              <ChartLabel key={row.type} active={highlighted === row}
                onHighlight={active => setLegend(active ? row.type : undefined)}
                detail={<>
                  <strong>{chartConfig[row.type]?.label} · {reportShare.format(row.amount / total)}</strong>
                  <span>{formatCurrency(row.amount, baseCurrency)} из {formatCurrency(total, baseCurrency)}</span>
                </>}>
                <li className="flex items-center justify-between gap-2 text-xs tabular-nums">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: chartConfig[row.type]?.color }} />
                    <span>{chartConfig[row.type]?.label}</span>
                  </span>
                  <span className="flex shrink-0 gap-2 text-right font-medium">
                    {formatCurrency(row.amount, baseCurrency)}
                    <span className="w-12 text-xs font-normal text-muted-foreground">{reportShare.format(row.amount / total)}</span>
                  </span>
                </li>
              </ChartLabel>
            ))}
          </ul>
        </>
      )}
    </ReportPanel>
  )
}

function DashboardMonthlyBarChart({
  payments,
  settings,
  transactionValue,
  title,
  description = 'По месяцам выбранного года',
  chartColor,
  paymentFilter,
  className,
  ariaLabel,
}: {
  payments: Payment[]
  settings: Settings[]
  transactionValue: TransactionValue
  title: string
  description?: string
  chartColor: string
  paymentFilter: PaymentChartFilter
  className?: string
  ariaLabel: string
}) {
  const baseCurrency = (settings[0]?.baseCurrency ?? 'RUB').toUpperCase()
  const years = useMemo(() => availablePaymentYears(payments), [payments])
  const currentYear = new Date().getFullYear()
  const [year, setYear] = useState(currentYear)

  const effectiveYear = years.includes(year) ? year : currentYear

  const data = useMemo(
    () => aggregatePaymentsByMonthYear(payments, effectiveYear, transactionValue, paymentFilter),
    [payments, effectiveYear, transactionValue, paymentFilter],
  )

  const chartConfig: ChartConfig = useMemo(
    () => ({
      amount: { label: title, color: chartColor },
    }),
    [title, chartColor],
  )

  return (
    <DashboardBarChart
      data={data}
      year={effectiveYear}
      config={chartConfig}
      baseCurrency={baseCurrency}
      ariaLabel={ariaLabel}
      className={className}
      title={title}
      description={description}
      action={
        <SelectField
          size="sm"
          triggerClassName="w-[92px] shrink-0"
          aria-label="Год платежей"
          value={String(effectiveYear)}
          onValueChange={(v) => { if (v) setYear(Number(v)) }}
          options={years.map((y) => ({ value: String(y), label: String(y) }))}
        />
      }
    />
  )
}

export function DashboardPaymentsChart(props: {
  payments: Payment[]
  settings: Settings[]
  transactionValue: TransactionValue
  className?: string
}) {
  return (
    <DashboardMonthlyBarChart
      {...props}
      title="Платежи"
      chartColor="color-mix(in oklch, var(--chart-1) 76%, var(--muted-foreground))"
      paymentFilter="all"
      ariaLabel="График платежей по месяцам"
    />
  )
}

export function DashboardExpensesChart({
  payments,
  balanceLedger,
  vps,
  providers,
  settings,
  ratesData,
  transactionValue,
  className,
}: {
  payments: Payment[]
  balanceLedger: BalanceLedgerRow[]
  vps: Vps[]
  providers: Provider[]
  settings: Settings[]
  ratesData: RatesData | null
  transactionValue: TransactionValue
  className?: string
}) {
  const baseCurrency = (settings[0]?.baseCurrency ?? 'RUB').toUpperCase()
  const years = useMemo(
    () => availableExpenseYears(payments, balanceLedger),
    [payments, balanceLedger],
  )
  const currentYear = new Date().getFullYear()
  const [year, setYear] = useState(currentYear)

  const effectiveYear = years.includes(year) ? year : currentYear

  const { rows: data, mode } = useMemo(
    () =>
      aggregateDashboardExpensesByMonthYear(
        payments,
        balanceLedger,
        vps,
        providers,
        effectiveYear,
        settings,
        ratesData,
        transactionValue,
      ),
    [payments, balanceLedger, vps, providers, effectiveYear, settings, ratesData, transactionValue],
  )

  const chartConfig: ChartConfig = useMemo(
    () => ({
      amount: { label: 'Расходы', color: 'color-mix(in oklch, var(--chart-4) 72%, var(--muted-foreground))' },
    }),
    [],
  )

  const description =
    mode === 'estimate'
      ? 'Нет списаний в учёте — оценка тарифов за текущий месяц'
      : 'Списания и платежи за VPS по месяцам'

  return (
    <DashboardBarChart
      data={data}
      year={effectiveYear}
      config={chartConfig}
      baseCurrency={baseCurrency}
      ariaLabel="График расходов по месяцам"
      className={className}
      title="Расходы"
      description={description}
      action={
        <SelectField
          size="sm"
          triggerClassName="w-[92px] shrink-0"
          aria-label="Год расходов"
          value={String(effectiveYear)}
          onValueChange={(v) => { if (v) setYear(Number(v)) }}
          options={years.map((y) => ({ value: String(y), label: String(y) }))}
        />
      }
    />
  )
}

const monthTitle = new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric' })
const axisAmount = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 })
const reportDate = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', year: 'numeric' })
const reportChange = new Intl.NumberFormat('ru-RU', { style: 'percent', signDisplay: 'exceptZero', maximumFractionDigits: 1 })
const comparisonConfig = {
  amount: { label: 'Выбранный период', color: 'var(--chart-1)' },
  prior: { label: 'Предыдущий период', color: 'color-mix(in oklch, var(--muted-foreground) 52%, var(--muted))' },
}

type ComparisonPeriod = Pick<ReturnType<typeof financeReport>['current'], 'start' | 'end' | 'total' | 'missing'> & {
  expenses: { length: number }
  months: { size: number }
}

export function ReportComparison({ report, currency, projectOnly }: {
  report: Pick<ReturnType<typeof financeReport>, 'change' | 'trend'> & {
    current: ComparisonPeriod
    previous: ComparisonPeriod | null
  }
  currency: string
  projectOnly: boolean
}) {
  const { current, previous, change, trend } = report
  const [series, setSeries] = useState<number>()
  const hasTrend = trend.some(row => row.amount !== null)
  const showPrior = previous && previous.expenses.length > 0 && !previous.missing.length
  return (
    <ReportPanel icon={ChartSplineIcon} title="Расходы на услуги"
      description={projectOnly ? 'Только операции с привязкой к VPS' : 'Оплата VPS и списания с баланса'}>
      <dl className="report-comparison">
        {[current, previous].map((period, index) => period && (
          <ChartLabel key={index} active={series === index}
            onHighlight={active => setSeries(active ? index : undefined)}
            detail={<>
              <strong>{index ? comparisonConfig.prior.label : comparisonConfig.amount.label}</strong>
              <span>{reportDate.formatRange(period.start, period.end)}</span>
              <span>{period.expenses.length ? formatCurrency(period.total, currency) : 'Нет данных'} · операций {period.expenses.length}</span>
            </>}>
            <div>
              <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="size-2 shrink-0 rounded-full" aria-hidden
                  style={{ backgroundColor: index ? comparisonConfig.prior.color : comparisonConfig.amount.color }} />
                <span className="sr-only">{index ? 'Предыдущий период' : 'Выбранный период'}</span>
                {reportDate.formatRange(period.start, period.end)}
              </dt>
              <dd className="flex flex-wrap items-center gap-2">
                {period.missing.length ? <span>Нет курса · {period.missing.join(', ')}</span>
                  : !period.expenses.length ? <span className="text-muted-foreground">Нет данных</span>
                  : <strong className={index ? 'font-medium' : 'text-xl font-semibold tracking-tight'}>
                      {formatCurrency(period.total, currency)}
                    </strong>}
                {!index && change !== null && <Badge variant={change > 0 ? 'warning-light' : change < 0 ? 'success-light' : 'secondary'}>
                  {reportChange.format(change)}
                </Badge>}
              </dd>
              {previous && period.months.size > 0 && period.months.size < trend.length && (
                <dd className="text-xs text-muted-foreground">Есть записи за {period.months.size} из {trend.length} мес.</dd>
              )}
            </div>
          </ChartLabel>
        ))}
      </dl>
      {hasTrend && !current.missing.length && (
        <ChartContainer config={comparisonConfig} className="h-[202px] w-full aspect-auto grow" aria-label="Сравнение расходов по месяцам">
          <BarChart data={trend} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.65} strokeDasharray="3 4" />
            <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} minTickGap={8}
              tickFormatter={key => formatMonthShortRu(Number(String(key).slice(-2)) - 1)} />
            <YAxis tickLine={false} axisLine={false} width={62} tickFormatter={axisAmount.format} tickMargin={8} />
            <ChartFocusTooltip compare={Boolean(showPrior)}>
              <ChartTooltipContent className="chart-reading" hideLabel formatter={(value, name, item) => (
                <>
                  <span className="size-2 rounded-full" style={{ backgroundColor: item.color }} />
                  {monthTitle.format(new Date((name === 'prior' ? item.payload.priorMonth : item.payload.month) + '-01T12:00'))}
                  <strong className="ml-auto">{formatCurrency(Number(value), currency)}</strong>
                </>
              )} />
            </ChartFocusTooltip>
            {(showPrior ? ['amount', 'prior'] : ['amount']).map((key, index) => (
              <Bar key={key} dataKey={key} fill={`var(--color-${key})`} radius={[4, 4, 0, 0]} maxBarSize={40}
                fillOpacity={series == null || series === index ? 1 : 0.4}
                onMouseEnter={() => setSeries(index)} onMouseLeave={() => setSeries(undefined)}
                activeBar={{ ...activeBar, fillOpacity: 1 }} isAnimationActive={false} />
            ))}
          </BarChart>
        </ChartContainer>
      )}
      {!previous && !current.missing.length && <div className="text-xs text-muted-foreground">
        {hasTrend ? 'На графике последние 12 месяцев' : 'За последние 12 месяцев расходов нет'}
      </div>}
    </ReportPanel>
  )
}

// ReUI PRO chart-18 · https://reui.io/preview/base/chart-18?ref=mcp
export function MonthlyTrendChart({ payments, settings, transactionValue, period }: PaymentsProps) {
  const baseCurrency = (settings[0]?.baseCurrency ?? 'RUB').toUpperCase()
  const byMonth = new Map<string, MoneySum>()
  for (const p of payments) {
    const key = monthKey(p.date)
    if (!key) continue
    byMonth.set(key, (byMonth.get(key) ?? new MoneySum()).add(chartAmount(p, transactionValue)))
  }
  const data = Array.from(byMonth, ([month, value]) => ({
    month, amount: value.rounded(),
  })).sort((a, b) => a.month.localeCompare(b.month)).slice(-12)
  return <ReportPaymentTrend data={data} period={period} baseCurrency={baseCurrency} />
}

export function ReportPaymentTrend({ data, period, baseCurrency }: {
  data: { month: string; amount: number }[]
  period: ReportsPeriod
  baseCurrency: string
}) {
  const trendConfig: ChartConfig = { amount: { label: 'Платежи', color: 'color-mix(in oklch, var(--chart-1) 76%, var(--muted-foreground))' } }
  const last = data.at(-1)
  const lastDate = last && new Date(last.month + '-01T12:00')
  const description = (period === 'all' ? 'Последние 12 месяцев' : periodLabel(period)) + ' · ' + baseCurrency

  return (
    <ReportPanel icon={ChartSplineIcon} title="Динамика платежей" description={description}>
      {data.some(row => !Number.isFinite(row.amount)) ? (
        <ChartEmpty message="Нет курса для пересчёта" />
      ) : !last || !lastDate ? (
        <ChartEmpty message="Нет данных за выбранный период" />
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-2 px-1">
            <span className="text-xl font-semibold tracking-tight tabular-nums">{formatCurrency(last.amount, baseCurrency)}</span>
            <span className="text-xs text-muted-foreground">{monthTitle.format(lastDate)}</span>
          </div>
          <ChartContainer config={trendConfig} className="h-[202px] w-full aspect-auto grow" aria-label="Сумма платежей по месяцам">
            <AreaChart data={data} margin={{ top: 10, right: 14, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="report-payment-tint" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stopColor="var(--color-amount)" stopOpacity={0.2} />
                  <stop offset="100%" stopColor="var(--color-amount)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.65} strokeDasharray="3 4" />
              <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={9} minTickGap={12}
                tickFormatter={key => formatMonthShortRu(Number(String(key).slice(-2)) - 1)} />
              <YAxis tickLine={false} axisLine={false} width={62} tickMargin={8} tickFormatter={axisAmount.format} />
              <ChartFocusTooltip line>
                <ChartTooltipContent className="chart-reading"
                  labelFormatter={value => 'Платежи · ' + monthTitle.format(new Date(String(value) + '-01T12:00'))}
                  formatter={v => <strong>{formatCurrency(Number(v), baseCurrency)}</strong>} />
              </ChartFocusTooltip>
              <Area dataKey="amount" type="monotone" stroke="var(--color-amount)" strokeWidth={1.75}
                fill="url(#report-payment-tint)" fillOpacity={1} isAnimationActive={false}
                dot={{ r: 2.5, strokeWidth: 1.5, fill: 'var(--card)' }}
                activeDot={{ r: 6, strokeWidth: 2.5, stroke: 'var(--card)', fill: 'var(--chart-1)' }} />
            </AreaChart>
          </ChartContainer>
        </>
      )}
    </ReportPanel>
  )
}

export function ChartsGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid w-full gap-4 lg:grid-cols-2 lg:items-stretch [&>*]:min-h-0 [&>*]:h-full">
      {children}
    </div>
  )
}
