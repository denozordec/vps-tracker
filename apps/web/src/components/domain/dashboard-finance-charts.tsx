import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { AnnualCharts } from '@cfdm/shared/contracts/finance-report'
import { Skeleton } from '@cfdm/ui/components/skeleton'
import { Button } from '@cfdm/ui/components/button'
import { useSpaceId } from '@/lib/space'
import { aggregateEstimatedVpsBurnByMonthYear, formatMonthShortRu } from '@/lib/chart-analytics'
import { financeOptions, useFinanceDay } from '@/queries/finance'
import { SelectField } from '@/components/select-field'
import type { DataSnapshot, RatesData } from '@/types/entities'
import { ChartsGrid, DashboardBarChart } from './charts'

type Props = { snapshot: DataSnapshot; rates: RatesData | null }

function AnnualChart({ kind, snapshot, rates, today }: Props & { kind: 'expenses' | 'payments'; today: string }) {
  const { spaceId } = useSpaceId()
  const current = Number(today.slice(0, 4))
  const [chosen, setChosen] = useState<number>()
  const year = chosen ?? current
  const query = useQuery(financeOptions<AnnualCharts>(spaceId, 'charts', new URLSearchParams({ today, year: String(year) })))
  const data = query.data
  if (query.isError) return <div role="alert" className="flex items-center justify-between gap-2 text-sm">
    Не удалось загрузить график
    <Button size="sm" variant="outline" onClick={() => void query.refetch()}>Повторить</Button>
  </div>
  if (!data) return <Skeleton className="h-72 w-full" />
  const expense = kind === 'expenses'
  const title = expense ? 'Расходы' : 'Платежи'
  const years = [...new Set([current, year, ...data.years])].sort((a,b) => b-a)
  const fallback = expense && data.expenseCount === 0 && year === current
    ? aggregateEstimatedVpsBurnByMonthYear(snapshot.vps, snapshot.providers, year, snapshot.settings, rates) : []
  const estimate = fallback.some(row => row.amount !== 0)
  const rows = estimate ? fallback : data[kind].map((value, i) => ({ month: formatMonthShortRu(i), amount: value ?? NaN }))
  const description = estimate ? 'Нет списаний в учёте — оценка тарифов за текущий месяц'
    : expense ? 'Списания и платежи за VPS по месяцам' : 'По месяцам выбранного года'
  return <DashboardBarChart title={title} year={year} data={rows} className="h-full" description={description}
    ariaLabel={expense ? 'График расходов по месяцам' : 'График платежей по месяцам'} baseCurrency={data.currency}
    config={{ amount: { label: title, color: expense ? 'color-mix(in oklch, var(--chart-4) 72%, var(--muted-foreground))'
      : 'color-mix(in oklch, var(--chart-1) 76%, var(--muted-foreground))' } }}
    action={<SelectField size="sm" triggerClassName="w-[92px] shrink-0" aria-label={expense ? 'Год расходов' : 'Год платежей'}
      value={String(year)} onValueChange={v => { if (v) setChosen(Number(v)) }}
      options={years.map(y => ({ value: String(y), label: String(y) }))} />} />
}

export function DashboardFinanceCharts(props: Props) {
  const today = useFinanceDay()
  return <ChartsGrid>
    <AnnualChart {...props} kind="payments" today={today} />
    <AnnualChart {...props} kind="expenses" today={today} />
  </ChartsGrid>
}
