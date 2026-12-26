import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { DownloadIcon } from 'lucide-react'
import { Button } from '@cfdm/ui/components/button'
import { Input } from '@cfdm/ui/components/input'
import { ToggleGroup, ToggleGroupItem } from '@cfdm/ui/components/toggle-group'
import { coverageLabels, vpsCoverage } from '@cfdm/shared/utils/coverage'
import { expenseForecast, forecastHorizons } from '@cfdm/shared/utils/forecast'
import { calendarDate } from '@cfdm/shared/utils/paid-until'
import { shiftDay } from '@cfdm/shared/utils/planning'
import { dataGridCellStack } from '@/components/data-grid-cells'
import type { DataGridColumn } from '@/components/data-grid-types'
import { InventoryFilters } from '@/components/inventory-filters'
import { PageHeader } from '@/components/page-header'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { SectionHeading } from '@/components/section-heading'
import { downloadFinanceCsv } from '@/lib/finance-csv'
import { budgetCsvRows, budgetGroups, budgetTotals, planningSelection, type BudgetGroup, type PlanningSelection } from '@/lib/finance-planning'
import { formatCurrency, localDateKey, paymentTypeLabel } from '@/lib/format'
import { NO_PROJECT_KEY } from '@/lib/project-analytics'
import type { usePlanning } from '@/queries/planning'
import type { DataSnapshot } from '@/types/entities'
import { CostReconciliation } from './cost-reconciliation'

interface ReportProps {
  data: DataSnapshot
  planning: ReturnType<typeof usePlanning>
  initialFilters: Record<string, string | undefined>
  budget: boolean
}

export function PlanningReports({ data, planning, budget, initialFilters }: ReportProps) {
  const [filters, setFilters] = useState(initialFilters)
  const selected = useMemo(() => planningSelection(data, filters), [data, filters])
  const accounts = useMemo(() => {
    const linked = filters.projectId || filters.vpsId
      ? new Set(data.vps.filter(vps => selected.has(vps.id)).map(vps => vps.providerAccountId)) : null
    return new Map(data.providerAccounts.filter(a => (!linked || linked.has(a.id)) &&
      (!filters.accountId || a.id === filters.accountId) && (!filters.providerId || a.providerId === filters.providerId),
    ).map(a => [a.id, a.name]))
  }, [data, selected, filters])
  const controls = (
    <InventoryFilters fields={[
      { key: 'providerId', label: 'Хостер', options: data.providers.map(p => ({ value: p.id, label: p.name })) },
      { key: 'accountId', label: 'Аккаунт', options: data.providerAccounts.map(a => ({ value: a.id, label: a.name })) },
      { key: 'projectId', label: 'Проект', options: [
        { value: NO_PROJECT_KEY, label: 'Без проекта' },
        ...(data.serverProjects ?? []).map(p => ({ value: p.id, label: p.name })),
      ] },
      { key: 'vpsId', label: 'VPS', options: data.vps.map(v => ({ value: v.id, label: v.dns || v.ip || v.id })) },
    ]} values={filters} onChange={(key, value) => setFilters(current => ({ ...current, [key]: value }))} />
  )
  const currency = data.settings[0]?.baseCurrency || 'RUB'
  const { today, rates, estimates, plans } = planning
  if (!budget) return <CostReconciliation data={data} today={today} rates={rates} currency={currency}
    selected={selected} accounts={accounts} controls={controls} />
  if (!estimates) return <p role="status">Загружаем курсы…</p>
  return <BudgetReport data={data} rates={rates} today={today} selected={selected} accounts={accounts} currency={currency}
    controls={controls} estimates={estimates} plans={plans.data ?? []} />
}

type BudgetRow = ReturnType<typeof budgetGroups>[number]

export function BudgetReport({ data, rates, today, selected, accounts, currency, controls, estimates, plans }: {
  data: DataSnapshot
  rates: ReportProps['planning']['rates']
  today: Date
  selected: PlanningSelection
  accounts: Map<string, string>
  currency: string
  controls: React.ReactNode
  estimates: NonNullable<ReportProps['planning']['estimates']>
  plans: NonNullable<ReportProps['planning']['plans']['data']>
}) {
  const [horizon, setHorizon] = useState<typeof forecastHorizons[number]>(30)
  const [group, setGroup] = useState<BudgetGroup>('vps')
  const [month, setMonth] = useState(localDateKey(today).slice(0, 7))
  const report = useMemo(() => expenseForecast(data, rates, estimates, plans, today, horizon, calendarDate(month + '-01') ?? today),
    [data, rates, estimates, plans, today, horizon, month])
  const rows = report.rows.filter(row => selected.has(row.id))
  const coverage = rows.length === report.rows.length ? report.coverage
    : vpsCoverage({ ...data, vps: data.vps.filter(v => selected.has(v.id)) }, rates, true)
  const planned = report.planned.filter(p => p.vpsId ? selected.has(p.vpsId) : accounts.has(p.providerAccountId))
  const totals = budgetTotals(rows)
  const display = (amount: number | null) => amount == null ? '—' : formatCurrency(amount, currency)
  const groups = budgetGroups(rows, selected, group)
  const names = { vps: 'VPS', account: 'Аккаунты', project: 'Проекты' }
  const metrics = { cost: 'Услуги', due: 'К оплате', topUp: 'Пополнить', comparable: 'За 30 дней', month }
  const columns: DataGridColumn<BudgetRow>[] = [
    {
      key: 'label', header: names[group], size: 202, sortValue: row => row.label,
      cell: row => group === 'vps'
        ? dataGridCellStack(<Link className="underline underline-offset-2" to="/vps/$vpsId" params={{ vpsId: row.id }}>{row.label}</Link>,
          row.name.account + ' · ' + row.name.project)
        : dataGridCellStack(row.label, row.count + ' VPS'),
    },
    ...(Object.keys(metrics) as (keyof typeof metrics)[]).map(key => ({
      key, header: metrics[key], size: key === 'topUp' ? 170 : 124, className: 'tabular-nums',
      sortValue: (row: BudgetRow) => row[key] ?? Infinity,
      cell: (row: BudgetRow) => key === 'topUp' ? dataGridCellStack(display(row[key]), row.sources) : display(row[key]),
    })),
    { key: 'issues', header: 'Ограничения', size: 180, cell: row => dataGridCellStack(row.reasons.join(', ') || '—') },
  ]
  const start = localDateKey(report.start)
  return <>
    <PageHeader title="Бюджет" actions={
      <Button type="button" size="sm" variant="outline" disabled={!rows.length} onClick={() =>
        downloadFinanceCsv('budget-' + start + '.csv', budgetCsvRows(report, rows, selected, coverage, currency))}>
        <DownloadIcon data-icon="inline-start" /> CSV
      </Button>
    } />
    <SectionHeading kind="renewals" title="Бюджет" meta={<>
      <span>{report.start.toLocaleDateString('ru-RU')} – {shiftDay(report.end, -1).toLocaleDateString('ru-RU')} включительно</span>
      {rows.length > 0 && <>
        <span>Услуги <b>{display(totals.cost)}</b></span>
        <span>К оплате <b>{display(totals.due)}</b></span>
        <span>Пополнить <b>{display(totals.topUp)}</b></span>
        <span>Учтено <b>{coverage.included} из {coverage.total} VPS · {coverage.percent} %</b></span>
      </>}
    </>} tools={
      <ToggleGroup size="sm" spacing={1} className="list-status-tabs" aria-label="Горизонт бюджета"
        value={[String(horizon)]} onValueChange={([value]) => setHorizon(forecastHorizons.find(n => String(n) === value) ?? horizon)}>
        {forecastHorizons.map(n => <ToggleGroupItem key={n} value={String(n)}>{n} дней</ToggleGroupItem>)}
      </ToggleGroup>
    } />
    <div className="flex flex-wrap items-center gap-3">
      <ToggleGroup size="sm" spacing={1} aria-label="Разбивка бюджета" value={[group]}
        onValueChange={([value]) => value && setGroup(value as BudgetGroup)}>
        {Object.entries(names).map(([key, label]) => <ToggleGroupItem key={key} value={key}>{label}</ToggleGroupItem>)}
      </ToggleGroup>
      <label className="flex flex-wrap items-center gap-2 text-sm">Календарный месяц
        <Input type="month" className="w-auto" value={month} onChange={event => {
          if (calendarDate(event.target.value + '-01')) setMonth(event.target.value)
        }} />
      </label>
      {controls}
    </div>
    {coverage.total > coverage.included && <details className="text-sm">
      <summary className="cursor-pointer">Пропуски в прогнозе · {coverage.total - coverage.included} VPS
        {coverage.partialAmount != null && <> · Неполная сумма за 30 дней {display(coverage.partialAmount)}</>}
      </summary>
      {(Object.keys(coverageLabels) as (keyof typeof coverageLabels)[]).map(key => coverage.missing[key].length > 0 &&
        <div key={key} className="flex flex-wrap gap-2">
          <b>{coverageLabels[key]}</b>
          {coverage.missing[key].map(id => <Link className="underline" key={id} to="/vps/$vpsId" params={{ vpsId: id }}>{selected.get(id)?.vps}</Link>)}
        </div>)}
    </details>}
    <ResourcePage columns={columnDefFromDataGrid(columns)} data={groups} getRowId={row => row.id}
      enableRowSelection={false} emptyTitle="Нет активных VPS по выбранным условиям" />
    {rows.length > 0 && <p className="text-sm">
      За 30 дней <b>{display(totals.comparable)}</b> · За {month} <b>{display(totals.month)}</b>
    </p>}
    <p className="text-xs text-muted-foreground">
      Услуги оценены по текущим ставкам. За часть месяца берём долю календарных дней. К оплате включены суточные расходы и продления
      по известным срокам. Просроченный тариф продлеваем с сегодняшнего дня без начисления долга за прошлое.
      Под суммой пополнения указана дата снимка API или последнего движения в журнале, если снимка нет.
      Дефицит каждого аккаунта делится пропорционально обязательствам до фильтрации. Прочерк означает, что данных недостаточно.
    </p>
    <details className="text-sm">
      <summary className="cursor-pointer">Планы до конца периода · {planned.length} · без изменения остатка</summary>
      <ul className="mt-2 grid gap-1">
        {planned.map(p => <li key={p.id}>{p.date} {p.date < start && '· Просрочено'} · {accounts.get(p.providerAccountId)} · {
          p.kind === 'payment' ? paymentTypeLabel(p.type) : p.direction === 'credit' ? 'Приход' : 'Списание'
        } · {formatCurrency(p.amount, p.currency)}</li>)}
      </ul>
    </details>
  </>
}
