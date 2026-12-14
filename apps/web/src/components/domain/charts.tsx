import { roundMoney } from '@cfdm/shared/utils/billing'
import {
  Bar,
  BarChart,
  CartesianGrid,
  XAxis,
  YAxis,
  Cell,
  Pie,
  PieChart,
  Tooltip as RechartsTooltip,
} from 'recharts'
import {
  ChartContainer,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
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
import type { ReactNode } from 'react'
import { useMemo, useState } from 'react'

import { SelectField } from '@/components/select-field'
import {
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
import { aggregateBurnByProject } from '@/lib/project-analytics'
import { EmptyState } from '@/components/empty-state'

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
function ChartShell({
  title,
  description,
  action,
  className,
  children,
}: {
  title: string
  description?: ReactNode
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <Frame dense spacing="sm" className={cn('w-full', className)}>
      <FrameHeader className={action ? 'flex-row items-start justify-between gap-3' : undefined}>
        <div className="flex min-w-0 flex-col gap-px">
          <FrameTitle>{title}</FrameTitle>
          {description ? <FrameDescription>{description}</FrameDescription> : null}
        </div>
        {action}
      </FrameHeader>
      <FramePanel className="flex min-h-72 flex-1 flex-col items-center justify-center">
        {children}
      </FramePanel>
    </Frame>
  )
}

const EXPENSE_CONFIG: ChartConfig = {
  expense: { label: 'Расход', color: 'var(--chart-1)' },
}

export function MonthlyExpenseChart({
  vps,
  providers,
  settings,
  ratesData,
  className,
  title = 'Расходы по хостерам (мес)',
  description,
}: {
  vps: Vps[]
  providers: Provider[]
  settings: Settings[]
  ratesData: RatesData | null
  className?: string
  title?: string
  description?: string
}) {
  const baseCurrency = (settings[0]?.baseCurrency ?? 'RUB').toUpperCase()
  const providerById = providerByIdMap(providers)
  const monthlyByProvider = new Map<string, number>()
  for (const v of vps) {
    if (v.status !== 'active') continue
    const converted = convertVpsMonthlyBurnToBase(v, providerById.get(v.providerId), settings, ratesData)
    monthlyByProvider.set(v.providerId, (monthlyByProvider.get(v.providerId) ?? 0) + converted)
  }

  const data = Array.from(monthlyByProvider.entries())
    .map(([id, value]) => ({
      name: providerById.get(id)?.name ?? '—',
      expense: roundMoney(value),
    }))
    .sort((a, b) => b.expense - a.expense)
    .slice(0, 10)

  return (
    <ChartShell
      className={className}
      title={title}
      description={description ?? `Топ-10 по расходам, в ${baseCurrency}`}
    >
        {[...monthlyByProvider.values()].some((n) => !Number.isFinite(n)) ? (
          <ChartEmpty message="Нет курса для пересчёта" />
        ) : data.length === 0 ? (
          <ChartEmpty message="Нет данных для графика" />
        ) : (
        <ChartContainer config={EXPENSE_CONFIG} className="h-72 w-full" aria-label="График расходов по VPS">
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 3" />
            <XAxis dataKey="name" tickLine={false} axisLine={false} tickMargin={8} />
            <YAxis tickLine={false} axisLine={false} width={48} />
            <RechartsTooltip cursor={false} content={<ChartTooltipContent formatter={(v) => formatCurrency(Number(v), baseCurrency)} />} />
            <Bar dataKey="expense" fill="var(--color-expense)" radius={4} />
          </BarChart>
        </ChartContainer>
        )}
    </ChartShell>
  )
}

const PIE_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)']

export function PaymentsPieChart({
  payments,
  settings,
  transactionValue,
  className,
}: {
  payments: Payment[]
  settings: Settings[]
  transactionValue: TransactionValue
  className?: string
}) {
  const baseCurrency = (settings[0]?.baseCurrency ?? 'RUB').toUpperCase()

  const { data, chartConfig } = useMemo(() => {
    const byType = new Map<string, number>()
    for (const p of payments) {
      const type = canonicalPaymentType(p.type)
      const converted = transactionValue(p)
      byType.set(type, (byType.get(type) ?? 0) + converted)
    }
    const entries = Array.from(byType.entries())
      .map(([type, amount]) => ({ type, amount: roundMoney(amount) }))
      .filter((row) => row.amount !== 0)
      .sort((a, b) => b.amount - a.amount)

    const config: ChartConfig = {
      amount: { label: 'Платежи', color: 'var(--chart-2)' },
    }
    entries.forEach((row, i) => {
      config[row.type] = {
        label: paymentTypeLabel(row.type),
        color: PIE_COLORS[i % PIE_COLORS.length],
      }
    })
    return { data: entries, chartConfig: config }
  }, [payments, transactionValue])

  return (
    <ChartShell
      className={className}
      title="Платежи по типам"
      description={`Структура в ${baseCurrency}`}
    >
        {data.some((row) => !Number.isFinite(row.amount)) ? (
          <ChartEmpty message="Нет курса для пересчёта" />
        ) : data.length === 0 ? (
          <ChartEmpty message="Нет данных о платежах" />
        ) : (
        <ChartContainer config={chartConfig} className="mx-auto h-72 w-full" aria-label="График платежей по типам">
          <PieChart>
            <RechartsTooltip
              content={
                <ChartTooltipContent
                  nameKey="type"
                  formatter={(v) => formatCurrency(Number(v), baseCurrency)}
                />
              }
            />
            <ChartLegend content={<ChartLegendContent nameKey="type" />} />
            <Pie data={data} dataKey="amount" nameKey="type" innerRadius={50} outerRadius={90} strokeWidth={2}>
              {data.map((row, i) => (
                <Cell key={row.type} fill={PIE_COLORS[i % PIE_COLORS.length]} />
              ))}
            </Pie>
          </PieChart>
        </ChartContainer>
        )}
    </ChartShell>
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

  const hasData = data.some((row) => row.amount > 0)

  return (
    <ChartShell
      className={className}
      title={title}
      description={description}
      action={
          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              size="sm"
              triggerClassName="w-[130px]"
              aria-label="Группировка"
              value="month"
              options={[{ value: 'month', label: 'По месяцам' }]}
            />
            <SelectField
              size="sm"
              triggerClassName="w-[100px]"
              aria-label="Год"
              value={String(effectiveYear)}
              onValueChange={(v) => {
                if (v) setYear(Number(v))
              }}
              options={years.map((y) => ({ value: String(y), label: String(y) }))}
            />
          </div>
      }
    >
        {data.some((row) => !Number.isFinite(row.amount)) ? (
          <ChartEmpty message="Нет курса для пересчёта" />
        ) : !hasData ? (
          <ChartEmpty message="Нет данных за выбранный период" />
        ) : (
          <ChartContainer config={chartConfig} className="h-72 w-full" aria-label={ariaLabel}>
            <BarChart data={data} margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} />
              <YAxis tickLine={false} axisLine={false} width={48} />
              <RechartsTooltip
                cursor={false}
                content={
                  <ChartTooltipContent formatter={(v) => formatCurrency(Number(v), baseCurrency)} />
                }
              />
              <Bar dataKey="amount" fill="var(--color-amount)" radius={4} />
            </BarChart>
          </ChartContainer>
        )}
    </ChartShell>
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
      chartColor="var(--chart-3)"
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
      amount: { label: 'Расходы', color: 'var(--chart-1)' },
    }),
    [],
  )

  const hasData = data.some((row) => row.amount > 0)
  const description =
    mode === 'estimate'
      ? 'Нет списаний в учёте — оценка тарифов за текущий месяц'
      : 'Списания и платежи за VPS по месяцам'

  return (
    <ChartShell
      className={className}
      title="Расходы"
      description={description}
      action={
          <div className="flex flex-wrap items-center gap-2">
            <SelectField
              size="sm"
              triggerClassName="w-[130px]"
              aria-label="Группировка"
              value="month"
              options={[{ value: 'month', label: 'По месяцам' }]}
            />
            <SelectField
              size="sm"
              triggerClassName="w-[100px]"
              aria-label="Год"
              value={String(effectiveYear)}
              onValueChange={(v) => {
                if (v) setYear(Number(v))
              }}
              options={years.map((y) => ({ value: String(y), label: String(y) }))}
            />
          </div>
      }
    >
        {data.some((row) => !Number.isFinite(row.amount)) ? (
          <ChartEmpty message="Нет курса для пересчёта" />
        ) : !hasData ? (
          <ChartEmpty message="Нет данных за выбранный период" />
        ) : (
          <ChartContainer config={chartConfig} className="h-72 w-full" aria-label="График расходов по месяцам">
            <BarChart data={data} margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} />
              <YAxis tickLine={false} axisLine={false} width={48} />
              <RechartsTooltip
                cursor={false}
                content={
                  <ChartTooltipContent formatter={(v) => formatCurrency(Number(v), baseCurrency)} />
                }
              />
              <Bar dataKey="amount" fill="var(--color-amount)" radius={4} />
            </BarChart>
          </ChartContainer>
        )}
    </ChartShell>
  )
}

export function MonthlyTrendChart({
  payments,
  settings,
  transactionValue,
  className,
}: {
  payments: Payment[]
  settings: Settings[]
  transactionValue: TransactionValue
  className?: string
}) {
  const baseCurrency = (settings[0]?.baseCurrency ?? 'RUB').toUpperCase()
  const byMonth = new Map<string, number>()
  for (const p of payments) {
    const key = monthKey(p.date)
    if (!key) continue
    const converted = transactionValue(p)
    byMonth.set(key, (byMonth.get(key) ?? 0) + converted)
  }
  const data = Array.from(byMonth.entries())
    .map(([month, amount]) => ({ month, amount: roundMoney(amount) }))
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-12)

  const trendConfig: ChartConfig = { amount: { label: 'Платежи', color: 'var(--chart-3)' } }

  return (
    <ChartShell
      className={className}
      title="Динамика платежей"
      description={`Последние 12 месяцев, ${baseCurrency}`}
    >
        {data.some((row) => !Number.isFinite(row.amount)) ? (
          <ChartEmpty message="Нет курса для пересчёта" />
        ) : data.length === 0 ? (
          <ChartEmpty message="Нет данных за выбранный период" />
        ) : (
        <ChartContainer config={trendConfig} className="h-72 w-full" aria-label="График тренда расходов">
          <BarChart data={data} margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 3" />
            <XAxis dataKey="month" tickLine={false} axisLine={false} tickMargin={8} />
            <YAxis tickLine={false} axisLine={false} width={48} />
            <RechartsTooltip cursor={false} content={<ChartTooltipContent formatter={(v) => formatCurrency(Number(v), baseCurrency)} />} />
            <Bar dataKey="amount" fill="var(--color-amount)" radius={4} />
          </BarChart>
        </ChartContainer>
        )}
    </ChartShell>
  )
}

export function ChartsGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid w-full gap-4 lg:grid-cols-2 lg:items-stretch [&>*]:min-h-0 [&>*]:h-full">
      {children}
    </div>
  )
}

export function ProjectExpenseChart({
  vps,
  projects,
  providers,
  settings,
  ratesData,
  className,
}: {
  vps: Vps[]
  projects: ServerProject[]
  providers: Provider[]
  settings: Settings[]
  ratesData: RatesData | null
  className?: string
}) {
  const baseCurrency = (settings[0]?.baseCurrency ?? 'RUB').toUpperCase()
  const data = useMemo(
    () =>
      aggregateBurnByProject(vps, projects, {
        providers,
        settings,
        ratesData,
      }),
    [vps, projects, providers, settings, ratesData],
  )

  const chartConfig: ChartConfig = useMemo(() => {
    const config: ChartConfig = { expense: { label: 'Расход', color: 'var(--chart-1)' } }
    data.forEach((row, i) => {
      config[row.key] = {
        label: row.name,
        color: row.color ?? `var(--chart-${(i % 5) + 1})`,
      }
    })
    return config
  }, [data])

  return (
    <ChartShell
      className={className}
      title="Расходы по проектам (мес)"
      description={`Активные VPS, в ${baseCurrency}`}
    >
        {data.some((row) => !Number.isFinite(row.expense)) ? (
          <ChartEmpty message="Нет курса для пересчёта" />
        ) : data.length === 0 ? (
          <ChartEmpty message="Нет данных для графика" />
        ) : (
          <ChartContainer config={chartConfig} className="h-72 w-full" aria-label="График расходов по проектам">
            <BarChart data={data} margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" />
              <XAxis dataKey="name" tickLine={false} axisLine={false} tickMargin={8} />
              <YAxis tickLine={false} axisLine={false} width={48} />
              <RechartsTooltip
                cursor={false}
                content={
                  <ChartTooltipContent formatter={(v) => formatCurrency(Number(v), baseCurrency)} />
                }
              />
              <Bar dataKey="expense" radius={4}>
                {data.map((row) => (
                  <Cell
                    key={row.key}
                    fill={row.color ?? chartConfig[row.key]?.color ?? 'var(--chart-1)'}
                  />
                ))}
              </Bar>
            </BarChart>
          </ChartContainer>
        )}
    </ChartShell>
  )
}
