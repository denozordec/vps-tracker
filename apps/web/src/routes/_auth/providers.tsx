import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { PlusIcon, BuildingIcon, PlugIcon, CircleDollarSignIcon, ServerIcon, UsersIcon, ActivityIcon, CpuIcon, CoinsIcon, NetworkIcon } from 'lucide-react'
import { toast } from 'sonner'

import { z } from 'zod'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@cfdm/ui/components/tabs'
import { DataHint } from '@/components/data-hint'
import { ProviderHealth, ProviderImpact } from '@/components/domain/provider-impact'
import { providerInventory } from '@/lib/provider-impact'
import { formatCurrency } from '@/lib/format'
import { ratesQueryOptions, snapshotQueryOptions } from '@/queries/snapshot'
import { api, ApiError } from '@/lib/api-client'
import { Button } from '@cfdm/ui/components/button'
import { SectionHeading } from '@/components/section-heading'
import '@/styles/hosting-lists.css'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import type { DataGridColumn } from '@/components/data-grid-types'
import { dataGridCellStack } from '@/components/data-grid-cells'
import { CrudListPage } from '@/components/crud-list-page'
import { RowActions } from '@/components/row-actions'
import { ProviderEditSheet, providerFormDefaults } from '@/components/domain/provider-edit-sheet'
import type { ProviderFormValues } from '@/lib/schemas'
import type { Provider } from '@/types/entities'

const apiNames = {
  billmanager: 'BILLmanager', '4vps': '4VPS.SU', macloud: 'Маклауд', vdsina: 'VDSina',
  veesp: 'Veesp', ruvds: 'RuVDS', none: 'Нет',
}

const providerSearch = z.object({
  view: z.literal('impact').optional().catch(undefined),
  hosts: z.array(z.string()).optional().catch(undefined),
})

export const Route = createFileRoute('/_auth/providers')({
  validateSearch: search => providerSearch.parse(search),
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(snapshotQueryOptions()),
  component: ProvidersPage,
})

function ProvidersPage() {
  const queryClient = useQueryClient()
  const { data: snapshot, isLoading, isError, error, refetch } = useQuery(snapshotQueryOptions())
  const [open, setOpen] = useState(false)
  const [formDefaults, setFormDefaults] = useState<ProviderFormValues>(providerFormDefaults())

  const saveMut = useMutation({
    mutationFn: (r: ProviderFormValues) =>
      r.id
        ? api.update<Provider>('providers', r.id, r as unknown as Provider)
        : api.create('providers', r as unknown as Provider),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Хостер сохранён')
      setOpen(false)
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })
  const delMut = useMutation({
    mutationFn: (id: string) => api.remove<Provider>('providers', id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Хостер удалён')
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })

  const openCreate = () => {
    setFormDefaults(providerFormDefaults())
    setOpen(true)
  }
  const openEdit = (p: Provider) => {
    setFormDefaults(
      providerFormDefaults({
        id: p.id,
        name: p.name,
        website: p.website ?? '',
        apiType: p.apiType,
        apiBaseUrl: p.apiBaseUrl ?? '',
        baseCurrency: p.baseCurrency ?? 'RUB',
        usdRate: String(p.usdRate ?? ''),
        eurRate: String(p.eurRate ?? ''),
        supportPhone: p.supportPhone ?? '',
        supportUrl: p.supportUrl ?? '',
        notes: p.notes ?? '',
      }),
    )
    setOpen(true)
  }

  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { data: rates = null } = useQuery(ratesQueryOptions(snapshot?.settings[0]?.ratesUrl))
  const { rows, monthly, currency } = useMemo(() => snapshot
    ? providerInventory(snapshot, rates)
    : { rows: [], monthly: null, currency: 'RUB' }, [snapshot, rates])
  const active = rows.filter(p => p.active.length)
  const ids = search.hosts
    ? active.filter(p => search.hosts?.includes(p.id)).map(p => p.id)
    : active.slice(0, 1).map(p => p.id)
  const simulate = (hosts: string[], replace = false) => {
    void navigate({ search: { view: 'impact', hosts }, replace, resetScroll: false })
  }

  const columns: DataGridColumn<typeof rows[number]>[] = [
    {
      key: 'name',
      header: 'Хостер',
      icon: BuildingIcon,
      size: 180, enableHiding: false,
      className: 'hosting-name',
      cell: (p) => dataGridCellStack(
        <Link to="/vps" search={{ provider: p.id }} className="font-semibold hover:underline">{p.name}</Link>,
        p.website || (p.apiBaseUrl && URL.canParse(p.apiBaseUrl) ? new URL(p.apiBaseUrl).hostname : undefined),
        'gap-0.5',
      ),
    },
    {
      key: 'health', header: 'Мониторинг', icon: ActivityIcon, size: 129,
      sortValue: p => p.active.length ? p.up / p.active.length : -1,
      cell: p => <ProviderHealth provider={p} />,
    },
    {
      key: 'servers', header: 'VPS', icon: ServerIcon, size: 78,
      className: 'hosting-servers tabular-nums',
      sortValue: p => p.active.length,
      cell: p => <DataHint tip="Активные VPS из всех серверов хостера">
        <Link to="/vps" search={{ provider: p.id }} className="font-medium hover:underline">
          {p.active.length} <span className="text-xs text-muted-foreground">из {p.servers}</span>
        </Link>
      </DataHint>,
    },
    {
      key: 'vcpu', header: 'Конфигурация', icon: CpuIcon, size: 143,
      cell: p => dataGridCellStack(p.vcpu + ' vCPU · ' + p.ram + ' ГБ', 'Диск ' + p.disk + ' ГБ', 'gap-0.5 tabular-nums'),
    },
    {
      key: 'monthly', header: 'В месяц', icon: CoinsIcon, size: 125,
      headerClassName: 'hosting-money-title', className: 'text-right hosting-money tabular-nums',
      sortValue: p => p.monthly ?? -1,
      cell: p => p.monthly == null ? <span className="text-xs text-muted-foreground">Нет цены или курса</span> :
        <DataHint tip="Тарифы активных VPS за месяц. Суточная ставка умножена на 30.">
          <div tabIndex={0}>{dataGridCellStack(formatCurrency(p.monthly, currency),
            monthly ? (p.monthly / monthly).toLocaleString('ru', { style: 'percent', maximumFractionDigits: 1 }) + ' затрат' : null,
            'gap-0.5')}</div>
        </DataHint>,
    },
    {
      key: 'apiType',
      header: 'Тип API',
      icon: PlugIcon,
      size: 104,
      className: 'hosting-api',
      sortValue: (p) => apiNames[p.apiType],
      cell: (p) => apiNames[p.apiType],
    },
    {
      key: 'accounts',
      header: 'Аккаунты',
      icon: UsersIcon,
      size: 88,
      className: 'hosting-count tabular-nums',
      cell: (p) => p.accounts,
    },
    {
      key: 'baseCurrency',
      header: 'Валюта',
      icon: CircleDollarSignIcon,
      size: 96,
      className: 'hosting-currency text-muted-foreground',
      cell: (p) => p.baseCurrency || '—',
    },
    {
      key: 'actions',
      header: '',
      sortable: false,
      enableHiding: false,
      size: 48,
      className: 'hosting-actions text-right',
      cell: (p) => (
        <RowActions
          extra={[{ label: 'Сценарий сбоя', icon: NetworkIcon, onSelect: () => simulate([p.id]), disabled: !p.active.length }]}
          onEdit={() => openEdit(p)}
          onDelete={() => delMut.mutate(p.id)}
          deleteTitle="Удалить хостера?"
          deleteDescription={`«${p.name}» будет удалён. Аккаунты и VPS не затрагиваются, но потеряют привязку.`}
        />
      ),
    },
  ]

  return (
    <CrudListPage
      title="Хостеры"
      description="Провайдеры хостинга и параметры API"
      heading={
        <SectionHeading kind="providers" title="Хостеры" meta={snapshot && <>
          <span>Всего <b>{rows.length}</b></span>
          <span>Аккаунты <b>{rows.reduce((sum, p) => sum + p.accounts, 0)}</b></span>
          <span>VPS <b>{rows.reduce((sum, p) => sum + p.servers, 0)}</b></span>
          {monthly != null && <span>Тарифы в месяц <b>{formatCurrency(monthly, currency)}</b></span>}
        </>} />
      }
      actions={
        <Button onClick={openCreate}>
          <PlusIcon data-icon="inline-start" />
          Добавить<span className="max-[420px]:sr-only"> хостера</span>
        </Button>
      }
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      empty={snapshot?.providers.length === 0}
      emptyTitle="Хостеры не найдены"
      emptyDescription="Добавьте первого хостера для учёта VPS и синхронизации"
      emptyAction={
        <Button onClick={openCreate}>
          <PlusIcon data-icon="inline-start" />
          Добавить хостера
        </Button>
      }
      sheet={
        <ProviderEditSheet
          open={open}
          onOpenChange={setOpen}
          defaultValues={formDefaults}
          onSubmit={(values) => saveMut.mutate(values)}
          submitting={saveMut.isPending}
        />
      }
    >
      {data => (
        <Tabs value={search.view ?? 'list'} className="flex-col gap-4"
          onValueChange={view => void navigate({ search: view === 'impact' ? { view: 'impact' } : {}, resetScroll: false })}>
          <TabsList variant="line" aria-label="Хостеры">
            <TabsTrigger value="list">Сравнение</TabsTrigger>
            <TabsTrigger value="impact">Сценарий сбоя</TabsTrigger>
          </TabsList>
          <TabsContent value="list">
            <ResourcePage<typeof rows[number]>
              className="hosting-list hosts-grid"
              inventory={{
                placeholder: 'Хостер, сервер, IP или API…',
                search: p => [p.name, p.website, p.apiBaseUrl, apiNames[p.apiType], p.baseCurrency, ...p.active.flatMap(v => [v.ip, v.dns, v.city])],
                segments: [
                  { label: 'С API', test: p => p.apiType !== 'none' },
                  { label: 'Без API', test: p => p.apiType === 'none' },
                ],
                facets: [
                  { label: 'Хостер', value: p => p.name },
                  { label: 'Мониторинг', value: p => !p.active.length ? 'Нет активных VPS' : p.down ? 'Есть сбои' : p.unverified ? 'Нет части данных' : 'Все доступны' },
                  { label: 'Тип API', value: p => apiNames[p.apiType] },
                  { label: 'Валюта', value: p => p.baseCurrency || 'Не указана' },
                  { label: 'Аккаунты', value: p => String(p.accounts) },
                ],
              }}
              columns={columnDefFromDataGrid(columns)}
              initialColumnVisibility={{ baseCurrency: false }}
              data={rows}
              getRowId={(p) => p.id}
            />
          </TabsContent>
          <TabsContent value="impact">
            <ProviderImpact data={data} providers={rows} ids={ids} onChange={next => simulate(next, true)} />
          </TabsContent>
        </Tabs>
      )}
    </CrudListPage>
  )
}
