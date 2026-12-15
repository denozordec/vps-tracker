import { useMemo, useState, type ReactNode } from 'react'
import { Building2Icon, ChevronRightIcon, CoinsIcon, CpuIcon, FolderIcon, HardDriveIcon, MemoryStickIcon, PercentIcon, ServerIcon } from 'lucide-react'
import { Cell, Pie, PieChart } from 'recharts'
import { ChartContainer, ChartTooltipContent } from '@cfdm/ui/components/chart'
import { Frame, FramePanel } from '@/components/reui/frame'
import { SelectField } from '@/components/select-field'
import type { DataGridColumn } from '@/components/data-grid-types'
import { useDataGrid } from '@/components/reui/data-grid/data-grid'
import { DataGridTableFootRow, DataGridTableFootRowCell } from '@/components/reui/data-grid/data-grid-table'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import type { Allocation, GroupBy } from '@/lib/resource-allocation'
import { ChartFocusTooltip, chartSector } from './charts'

const metrics = {
  diskGb: ['Доля диска', 'Диск', ' ГБ'],
  ramGb: ['Доля RAM', 'RAM', ' ГБ'],
  vcpu: ['Доля vCPU', 'vCPU', ''],
  monthly: ['Доля расходов', 'В месяц', ''],
}
type Metric = keyof typeof metrics
const amount = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
const percent = new Intl.NumberFormat('ru-RU', { style: 'percent', maximumFractionDigits: 1 })

type Group = Allocation['groups'][number]

function AllocationTotals({ values, total }: {
  values: DataGridColumn<Allocation['total']>[]
  total: Allocation['total']
}) {
  const { table } = useDataGrid<Group>()
  return (
    <DataGridTableFootRow>
      {table.getVisibleLeafColumns().map(({ id }, index) => (
        <DataGridTableFootRowCell key={id} className={id === 'name' ? 'text-left' : 'resource-number'}>
          {id === 'name' ? 'Всего' : values.find(col => col.key === id)?.cell(total, index)}
        </DataGridTableFootRowCell>
      ))}
    </DataGridTableFootRow>
  )
}

// ReUI PRO chart-13 · https://reui.io/preview/base/chart-13?ref=mcp
export function ResourceBreakdown({ allocation, by, toolbar, onFilter, money }: {
  allocation: Allocation
  by: GroupBy
  toolbar: ReactNode
  onFilter: (key: string) => void
  money: (n: number) => string
}) {
  const [metric, setMetric] = useState<Metric>('diskGb')
  const [slice, setSlice] = useState<string>()
  const [tableKey, setTableKey] = useState<string>()
  const { groups, total } = allocation
  const sorted = useMemo(() => [...groups].sort((a,b) => b[metric] - a[metric]), [groups, metric])
  const multiple = groups.length > 1
  const sum = total[metric]
  const hasShare = multiple && Number.isFinite(sum) && sum > 0
  const [, label, unit] = metrics[metric]
  const value = (n: number) => metric === 'monthly' ? money(n) : amount.format(n) + unit
  const share = (n: number) => percent.format(n / sum)
  const segments = sorted.filter(g => g[metric] > 0)
  const highlighted = hasShare ? segments.find(g => g.key === (tableKey ?? slice)) : undefined
  const highlightRow = (target: EventTarget) => {
    if (target instanceof Element) setTableKey(target.closest<HTMLElement>('tbody tr[data-row-id]')?.dataset.rowId)
  }
  const values: DataGridColumn<Allocation['total']>[] = [
    { key: 'count', header: 'VPS', icon: ServerIcon, size: 74, cell: row => row.count },
    { key: 'vcpu', header: 'vCPU', icon: CpuIcon, size: 80, cell: row => amount.format(row.vcpu) },
    { key: 'ramGb', header: 'RAM', icon: MemoryStickIcon, size: 86, cell: row => amount.format(row.ramGb) + ' ГБ' },
    { key: 'diskGb', header: 'Диск', icon: HardDriveIcon, size: 94, cell: row => amount.format(row.diskGb) + ' ГБ' },
    { key: 'monthly', header: 'В месяц', icon: CoinsIcon, size: 112, cell: row => money(row.monthly) },
  ]
  if (multiple) values.push({
    key: 'share', header: 'Доля', icon: PercentIcon, size: 89,
    sortValue: row => row[metric], cell: row => hasShare ? share(row[metric]) : '—',
  })
  const columns: DataGridColumn<Group>[] = [
    {
      key: 'name', header: by === 'project' ? 'Проект' : 'Хостер',
      icon: by === 'project' ? FolderIcon : Building2Icon, size: 183, enableHiding: false,
      cell: row => multiple && row.key ? (
        <button type="button" className="allocation-filter" aria-label={'Оставить только «' + row.name + '»'}
          data-chart-active={highlighted === row || undefined}
          onClick={() => { setTableKey(undefined); onFilter(row.key) }}>
          <span className="size-2 shrink-0 rounded-full" aria-hidden style={{ backgroundColor: row.color }} />
          <span>{row.name}</span>
          <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </button>
      ) : <span>{row.name}</span>,
    },
    ...values.map(column => {
      const cls = column.key === metric && multiple ? 'resource-number allocation-metric' : 'resource-number'
      return { ...column, className: cls, headerClassName: cls, sortingFn: 'basic' as const }
    }),
  ]
  return (
    <div className="allocation-panel"
      onMouseOver={event => highlightRow(event.target)} onMouseLeave={() => setTableKey(undefined)}
      onFocus={event => highlightRow(event.target)} onBlur={() => setTableKey(undefined)}>
      {multiple && (
        <Frame dense spacing="sm" className="allocation-chart">
          <FramePanel className="flex items-center justify-center gap-4">
            <SelectField aria-label="Показатель для сравнения" size="sm" triggerClassName="w-auto max-w-full"
              options={Object.entries(metrics).map(([key, [title]]) => ({ value: key, label: title }))}
              value={metric} onValueChange={v => { if (v) setMetric(v as Metric) }} />
            {hasShare ? (
              <div className="allocation-ring relative shrink-0">
                <ChartContainer config={{}} className="aspect-square w-full" aria-label={metrics[metric][0]}>
                  <PieChart>
                    <Pie data={segments}
                      nameKey="name" dataKey={metric} startAngle={90} endAngle={-270}
                      outerRadius="97%" innerRadius="80%" cornerRadius={4} paddingAngle={2}
                      stroke="none" isAnimationActive={false}>
                      {segments.map(g => <Cell key={g.key} {...chartSector(g.color, highlighted?.key, g.key)} />)}
                    </Pie>
                    <ChartFocusTooltip onSlice={setSlice}>
                      <ChartTooltipContent className="chart-reading"
                        labelFormatter={(_, payload) => payload[0]?.name}
                        formatter={v => <span>{label} · <strong>{value(Number(v))}</strong> · {share(Number(v))}</span>} />
                    </ChartFocusTooltip>
                  </PieChart>
                </ChartContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="max-w-[72%] truncate text-xs text-muted-foreground">{highlighted?.name ?? label}</span>
                  <span className="font-semibold tracking-tight tabular-nums">{value(highlighted?.[metric] ?? sum)}</span>
                </div>
              </div>
            ) : (
              <span className="text-xs text-muted-foreground">{Number.isFinite(sum) ? 'Нет данных' : 'Нет курса'}</span>
            )}
          </FramePanel>
        </Frame>
      )}
      <ResourcePage<Group>
        key={by}
        className="allocation-grid"
        title="Распределение ресурсов"
        toolbarExtra={toolbar}
        data={sorted}
        columns={columnDefFromDataGrid(columns)}
        getRowId={row => row.key}
        emptyTitle="Нет подходящих VPS"
        emptyDescription="Измените условия или сбросьте фильтры."
        footerContent={multiple && <AllocationTotals values={values} total={total} />}
      />
    </div>
  )
}
