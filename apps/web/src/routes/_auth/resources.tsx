import { useMemo, useState } from 'react'
import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Building2Icon, CoinsIcon, CpuIcon, FolderIcon, HardDriveIcon, MemoryStickIcon, ServerIcon } from 'lucide-react'
import { Button } from '@cfdm/ui/components/button'
import { snapshotQueryOptions, ratesQueryOptions } from '@/queries/snapshot'
import { AnalyticsPage } from '@/components/analytics-page'
import { CountryFlag } from '@/components/country-flag'
import type { DataGridColumn } from '@/components/data-grid-types'
import { ResourceBreakdown } from '@/components/domain/resource-breakdown'
import { createFilter, type Filter } from '@/components/reui/filters'
import { ProjectColorDot } from '@/components/project-color-dot'
import { ResourceFilters, resourceFilterState } from '@/components/resource-filters'
import { SectionHeading } from '@/components/section-heading'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { TableSkeleton } from '@/components/skeletons'
import { toIsoCurrency } from '@/lib/format'
import { allocateResources, type GroupBy, type ResourceRow } from '@/lib/resource-allocation'
import '@/styles/resources.css'

export const Route = createFileRoute('/_auth/resources')({
  loader: ({ context: { queryClient } }) => queryClient.ensureQueryData(snapshotQueryOptions()),
  component: ResourcesPage,
})

// ReUI PRO Stock Ledger · https://reui.io/preview/base/solution-inventory-2?ref=mcp
function serverColumns(money: (amount: number) => string): DataGridColumn<ResourceRow>[] {
  return [
    {
      key: 'dns', header: 'Сервер', icon: ServerIcon, size: 188, enableHiding: false, sortValue: v => v.dns || v.ip,
      cell: v => (
        <Link to="/vps/$vpsId" params={{ vpsId: v.id }} className="flex min-w-0 flex-col gap-0.5 hover:underline">
          <span className="font-semibold">{v.dns || v.ip || v.id}</span>
          {v.dns && v.ip && <span className="font-mono text-xs text-muted-foreground">{v.ip}</span>}
        </Link>
      ),
    },
    {
      key: 'project', header: 'Проект', icon: FolderIcon, size: 160,
      cell: v => (
        <div className="flex items-start gap-2">
          <ProjectColorDot color={v.projectColor} className="mt-1 size-2" />
          <div className="flex min-w-0 flex-col gap-0.5">
            <span>{v.project || 'Без проекта'}</span>
            <span className="text-xs text-muted-foreground">{v.purpose}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'hoster', header: 'Хостер', icon: Building2Icon, size: 140,
      cell: v => (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span>{v.hoster}</span>
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground" title={v.country}>
            <CountryFlag country={v.country} className="size-3" />{v.city || v.country}
          </span>
        </div>
      ),
    },
    { key: 'vcpu', header: 'vCPU', icon: CpuIcon, sortingFn: 'basic', size: 80,
      className: 'resource-number', headerClassName: 'resource-number', cell: v => v.vcpu },
    { key: 'ramGb', header: 'RAM', icon: MemoryStickIcon, sortingFn: 'basic', size: 84,
      className: 'resource-number', headerClassName: 'resource-number', cell: v => v.ramGb + ' ГБ' },
    { key: 'diskGb', header: 'Диск', icon: HardDriveIcon, sortingFn: 'basic', size: 94,
      className: 'resource-number', headerClassName: 'resource-number',
      cell: v => <>{v.diskGb} ГБ<span className="block text-xs text-muted-foreground">{v.diskType || 'диск'}</span></> },
    { key: 'monthly', header: 'В месяц', icon: CoinsIcon, sortingFn: 'basic', size: 112,
      className: 'resource-number', headerClassName: 'resource-number',
      cell: v => <span className="font-semibold">{money(v.monthly)}</span> },
  ]
}

function ResourcesPage() {
  const { data: snapshot, isLoading, isError, error, refetch } = useQuery(snapshotQueryOptions())
  const settings = snapshot?.settings[0]
  const { data: rates = null } = useQuery(ratesQueryOptions(settings?.ratesUrl))
  const [filters, setFilters] = useState<Filter<string>[]>([])
  const [search, setSearch] = useState('')
  const [by, setBy] = useState<GroupBy>('project')
  const allocation = useMemo(() => snapshot && allocateResources(snapshot, rates, resourceFilterState(search, filters), by),
    [snapshot, rates, search, filters, by])
  const currency = new Intl.NumberFormat('ru-RU', {
    style: 'currency', currency: toIsoCurrency(settings?.baseCurrency || 'RUB'), minimumFractionDigits: 0, maximumFractionDigits: 2,
  })
  const money = (n: number) => Number.isFinite(n) ? currency.format(n) : 'Нет курса'
  const total = allocation?.total

  return (
    <AnalyticsPage
      title="Ресурсы" data={allocation} isLoading={isLoading} isError={isError} error={error}
      heading={
        <SectionHeading
          kind="resources"
          title="Ресурсы серверов"
          meta={total && allocation && <>
            <span>VPS <b>{total.count}{total.count !== allocation.active.length && ` из ${allocation.active.length}`}</b></span>
            <span>vCPU <b>{total.vcpu}</b></span>
            <span>RAM <b>{total.ramGb} ГБ</b></span>
            <span>Диск <b>{total.diskGb} ГБ</b></span>
          </>}
        />
      }
      onRetry={() => refetch()} skeleton={<TableSkeleton rows={5} />}
      analyticsEmpty={allocation?.active.length === 0} emptyDescription="Нет активных VPS для построения сводки"
      emptyAction={<Button variant="outline" nativeButton={false} render={<Link to="/vps" />}>Перейти к VPS</Button>}
    >
      {result => (
        <div className="resources-view flex flex-col gap-4">
          <ResourceBreakdown
            allocation={result} by={by} money={money}
            onFilter={key => setFilters([...filters.filter(f => f.field !== by), createFilter(by, 'is_any_of', [key])])}
            toolbar={<ResourceFilters allocation={result} by={by} onGroup={setBy} providers={snapshot?.providers ?? []}
              search={search} onSearch={setSearch} filters={filters} onChange={setFilters} />}
          />
          {result.rows.length > 0 && (
            <ResourcePage<ResourceRow>
              title="Конфигурации VPS"
              className="server-inventory" data={result.rows} columns={columnDefFromDataGrid(serverColumns(money))}
              getRowId={v => v.id} initialSorting={[{ id: 'monthly', desc: true }]}
              inventory={{
                placeholder: 'Сервер, проект, хостер…',
                search: v => [v.dns, v.ip, v.project, v.hoster, v.purpose, v.city, v.diskType],
                facets: [
                  { label: 'Город', value: v => v.city || 'Не указан' },
                  { label: 'Тип диска', value: v => v.diskType || 'Не указан' },
                ],
                segments: [
                  { label: 'Месячные', test: v => v.tariffType === 'monthly' },
                  { label: 'Суточные', test: v => v.tariffType === 'daily' },
                ],
              }}
              description={result.rows.some(v => v.tariffType === 'daily') ? 'Суточные тарифы рассчитаны за 30 дней' : undefined}
            />
          )}
        </div>
      )}
    </AnalyticsPage>
  )
}
