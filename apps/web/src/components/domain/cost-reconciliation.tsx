import { useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { DownloadIcon } from 'lucide-react'
import { Button } from '@cfdm/ui/components/button'
import { Input } from '@cfdm/ui/components/input'
import { ToggleGroup, ToggleGroupItem } from '@cfdm/ui/components/toggle-group'
import { tariffChangeSchema, type TariffChangeInput } from '@cfdm/shared/contracts/tariff-history'
import type { FxMode } from '@cfdm/shared/utils/finance'
import { calendarDate } from '@cfdm/shared/utils/paid-until'
import { shiftDay, sumKnown } from '@cfdm/shared/utils/planning'
import { reconcileCosts } from '@cfdm/shared/utils/reconciliation'
import { dataGridCellStack } from '@/components/data-grid-cells'
import type { DataGridColumn } from '@/components/data-grid-types'
import { FormField } from '@/components/form-field'
import { FormSheetRhf } from '@/components/form-sheet-rhf'
import { PageHeader } from '@/components/page-header'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { SectionHeading } from '@/components/section-heading'
import { SelectField } from '@/components/select-field'
import { reconciliationQueryOptions } from '@/queries/planning'
import { fetchApi } from '@/lib/api-client'
import { downloadFinanceCsv } from '@/lib/finance-csv'
import type { PlanningSelection } from '@/lib/finance-planning'
import { formatCurrency, localDateKey, paymentTypeLabel, tariffTypeLabel } from '@/lib/format'
import type { DataSnapshot, RatesData, Vps } from '@/types/entities'

type Report = ReturnType<typeof reconcileCosts>
type Row = Report['rows'][number]
const billingLabels = { paid: 'По тарифу', free: 'Без начислений', unknown: 'Условия неизвестны' }

function Charges({ items, currency }: { items: Report['unassigned']; currency: string }) {
  return <ul className="grid gap-1">
    {items.map(({ row, amount, limitation }) => {
      const date = localDateKey(calendarDate(row.date)!)
      return <li key={JSON.stringify([row.providerAccountId, row.id])} className="break-words">
        <Link className="underline underline-offset-2" to={row.direction ? '/balance' : '/payments'}
          search={{ account: row.providerAccountId || undefined, from: date, to: date, status: 'posted' }}>
          {date} · {row.id}
        </Link> · {row.direction ? 'Списание' : paymentTypeLabel(row.type)} · {row.amount} {row.currency}
        {row.serviceFrom && row.serviceUntil && <> · {row.serviceFrom} – {row.serviceUntil}</>}
        {amount != null && <> · учтено {formatCurrency(amount, currency)}</>} {limitation}
      </li>
    })}
  </ul>
}

export function CostReconciliation({ data, rates, today, selected, accounts, controls, currency }: {
  data: DataSnapshot
  rates: RatesData | null
  today: Date
  selected: PlanningSelection
  accounts: Map<string, string>
  controls: React.ReactNode
  currency: string
}) {
  const [from, setFrom] = useState(localDateKey(shiftDay(today, -29)))
  const [until, setUntil] = useState(localDateKey(today))
  const [mode, setMode] = useState<FxMode>('current')
  const [active, setActive] = useState<string>()
  const [edit, setEdit] = useState<Vps>()
  const inputs = useQuery(reconciliationQueryOptions(from, until))
  const report = useMemo(() => {
    const start = calendarDate(from)
    const end = calendarDate(until)
    if (!start || !end || start > end || end > today || !inputs.data || inputs.isError) return null
    const { history, payments, balanceLedger } = inputs.data
    return reconcileCosts({ ...data, payments, balanceLedger }, rates, history, start, end, today, mode)
  }, [data, rates, inputs.data, inputs.isError, from, until, today, mode])
  const rows = report?.rows.filter(row => selected.has(row.id)) ?? []
  const detail = rows.find(row => row.id === active)
  const server = detail && data.vps.find(vps => vps.id === detail.id)
  const unassigned = report?.unassigned.filter(({ row }) => !row.providerAccountId || accounts.has(row.providerAccountId)) ?? []
  const display = (amount: number | null) => amount == null ? '—' : formatCurrency(amount, currency)
  const signed = (amount: number) => amount > 0 ? '+' : ''
  const columns: DataGridColumn<Row>[] = [
    { key: 'name', header: 'VPS', size: 189, sortValue: row => selected.get(row.id)!.vps,
      cell: row => dataGridCellStack(<Link to="/vps/$vpsId" params={{ vpsId: row.id }} className="underline">{selected.get(row.id)!.vps}</Link>,
        selected.get(row.id)?.account) },
    { key: 'expected', header: 'По тарифу', size: 125, cell: row => display(row.expected) },
    { key: 'actual', header: 'Списания', size: 125, cell: row => display(row.actual) },
    { key: 'difference', header: 'Отклонение', size: 150,
      cell: row => dataGridCellStack(row.difference == null ? '—' : signed(row.difference) + display(row.difference),
        row.percent != null ? signed(row.percent) + row.percent.toLocaleString('ru-RU') + ' %' : undefined) },
    { key: 'limitations', header: 'Ограничения', size: 175, cell: row => dataGridCellStack(row.limitations.join(', ') || '—') },
    { key: 'detail', header: 'Источники', size: 140, sortable: false,
      cell: row => <Button type="button" size="sm" variant="outline" aria-expanded={detail?.id === row.id}
        onClick={() => setActive(detail?.id === row.id ? undefined : row.id)}>Ставки и строки</Button> },
  ]
  const fxLabel = mode === 'current' ? 'Текущий' : 'На дату операции'
  function exportRows() {
    downloadFinanceCsv('costs-' + from + '-' + until + '.csv', rows.map(row => ({
      'ID VPS': row.id, VPS: selected.get(row.id)!.vps, С: from, По: until, Валюта: currency,
      'Курс списаний': fxLabel, 'Курс тарифов': 'Текущий', 'По тарифу': row.expected ?? '',
      Списания: row.actual ?? '', Отклонение: row.difference ?? '', 'Отклонение, %': row.percent ?? '',
      Ограничения: row.limitations.join(', '), 'ID операций': row.operations.map(o => o.row.id).join(', '),
    })))
  }
  return <>
    <PageHeader title="Сверка" actions={<Button type="button" size="sm" variant="outline" disabled={!rows.length} onClick={exportRows}>
      <DownloadIcon data-icon="inline-start" /> CSV
    </Button>} />
    <SectionHeading kind="renewals" title="Сверка стоимости VPS" meta={rows.length > 0 && <>
      <span>По тарифу <b>{display(sumKnown(rows.map(r => r.expected)))}</b></span>
      <span>Списания <b>{display(sumKnown(rows.map(r => r.actual)))}</b></span>
      <span>Отклонение <b>{display(sumKnown(rows.map(r => r.difference)))}</b></span>
    </>} />
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <label className="flex items-center gap-2">С <Input className="w-auto" type="date" max={until} value={from}
        onChange={e => setFrom(e.target.value)} /></label>
      <label className="flex items-center gap-2">По <Input className="w-auto" type="date" min={from} max={localDateKey(today)}
        value={until} onChange={e => setUntil(e.target.value)} /></label>
      <ToggleGroup size="sm" spacing={1} aria-label="Курс списаний" value={[mode]} onValueChange={([value]) => value && setMode(value as FxMode)}>
        <ToggleGroupItem value="current">Текущий курс</ToggleGroupItem>
        <ToggleGroupItem value="historical">На дату операции</ToggleGroupItem>
      </ToggleGroup>
      {controls}
    </div>
    {inputs.isLoading ? <p role="status">Загружаем данные сверки…</p>
      : inputs.isError ? <p role="alert">Не удалось загрузить данные сверки.{' '}
        <Button type="button" size="sm" variant="outline" onClick={() => inputs.refetch()}>Повторить</Button>
      </p> : !report ? <p role="alert">Укажите период в порядке возрастания по сегодняшний день включительно.</p> : <>
      <ResourcePage columns={columnDefFromDataGrid(columns)} data={rows} getRowId={row => row.id}
        enableRowSelection={false} emptyTitle="Нет VPS по выбранным условиям" />
      {detail && server && <section className="grid gap-2 text-sm" aria-label="Ставки и строки">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="font-medium">{selected.get(detail.id)?.vps}</h3>
          {server.access !== 'shared' && <Button type="button" size="sm" variant="outline" onClick={() => setEdit(server)}>Уточнить тариф</Button>}
        </div>
        {detail.limitations.length > 0 && <p>{detail.limitations.join(' · ')}</p>}
        {detail.intervals.map(({ change, start, end, amount }) => <p key={change.effectiveFrom}>
          {localDateKey(start)} – {localDateKey(shiftDay(end, -1))} · {tariffTypeLabel(change.tariffType || '')} · {
            change.tariffType === 'daily' ? change.dailyRate : change.monthlyRate
          } {change.currency} · {billingLabels[change.billingState ?? 'unknown']} · {display(amount)} · {change.source}
        </p>)}
        <Charges items={detail.operations} currency={currency} />
      </section>}
      {unassigned.length > 0 && <details className="text-sm">
        <summary className="cursor-pointer">Без привязки к VPS · {unassigned.length} · {display(sumKnown(unassigned.map(r => r.amount)))}</summary>
        <Charges items={unassigned} currency={currency} />
      </details>}
      <p className="text-xs text-muted-foreground">
        Границы включены. Тарифы пересчитаны по текущему курсу. Предоплату распределяем по дням услуги.
        Без периода показываем сумму на дату платежа и пропускаем сравнение предоплаты. Разница может включать дополнительные услуги.
        При паузе уточните условия начисления в разделе «Ставки и строки». Без них отклонение не рассчитывается.
      </p>
    </>}
    {edit && <TariffCorrection server={edit} from={from} onClose={() => setEdit(undefined)} />}
  </>
}

function TariffCorrection({ server, from, onClose }: { server: Vps; from: string; onClose: () => void }) {
  const client = useQueryClient()
  const [defaults] = useState({ effectiveFrom: from, tariffType: server.tariffType, currency: server.currency,
    dailyRate: server.tariffType === 'daily' ? server.dailyRate : null,
    monthlyRate: server.tariffType === 'monthly' ? server.monthlyRate : null })
  const save = useMutation({
    mutationFn: (values: TariffChangeInput) => fetchApi('/api/tariff-history/' + encodeURIComponent(server.id), {
      method: 'PUT', body: JSON.stringify({ ...values, [values.tariffType === 'daily' ? 'monthlyRate' : 'dailyRate']: null }),
    }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Тариф уточнён')
      onClose()
    },
  })
  return <FormSheetRhf open onOpenChange={open => !open && onClose()} title={'Тариф · ' + (server.dns || server.ip)}
    description="Ставка заменит запись на выбранную дату и действует до следующего изменения. Последняя запись меняет текущий тариф."
    schema={tariffChangeSchema} defaultValues={defaults} submitting={save.isPending} onSubmit={values => save.mutate(values)}>
    {({ register, watch, setValue, formState: { errors } }) => {
      const type = watch('tariffType')
      const field = type === 'daily' ? 'dailyRate' : 'monthlyRate'
      return <>
        <FormField label="Действует с" htmlFor="tariff-from" error={errors.effectiveFrom?.message}>
          <Input type="date" max={localDateKey()} {...register('effectiveFrom')} />
        </FormField>
        <FormField label="Тип тарифа" htmlFor="tariff-type" error={errors.tariffType?.message}>
          <SelectField triggerId="tariff-type" options={[{ value: 'daily', label: 'Суточный' }, { value: 'monthly', label: 'Месячный' }]}
            value={type} onValueChange={value => setValue('tariffType', value === 'daily' ? 'daily' : 'monthly')} />
        </FormField>
        <FormField label="Начисления за период" htmlFor="tariff-billing" error={errors.billingState?.message}>
          <SelectField triggerId="tariff-billing" options={[
            { value: 'keep', label: 'Без изменений' },
            ...Object.entries(billingLabels).map(([value, label]) => ({ value, label })),
          ]} value={watch('billingState') ?? 'keep'} onValueChange={value => setValue('billingState',
            value === 'paid' || value === 'free' || value === 'unknown' ? value : undefined)} />
        </FormField>
        <FormField label="Ставка" htmlFor="tariff-rate" error={errors[field]?.message}>
          <Input key={field} type="number" step="any" min={0} required {...register(field, { valueAsNumber: true, shouldUnregister: true })} />
        </FormField>
        <FormField label="Валюта" htmlFor="tariff-currency" error={errors.currency?.message}>
          <Input maxLength={3} {...register('currency')} />
        </FormField>
        {save.isError && <p role="alert">{save.error.message}</p>}
      </>
    }}
  </FormSheetRhf>
}
