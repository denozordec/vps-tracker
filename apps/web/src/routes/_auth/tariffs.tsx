import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, useEffect } from 'react'
import { toast } from 'sonner'
import { z } from 'zod'

import { snapshotQueryOptions } from '@/queries/snapshot'
import { api, ApiError } from '@/lib/api-client'
import { Alert, AlertDescription, AlertTitle } from '@/components/reui/alert'
import { SectionHeading } from '@/components/section-heading'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { TariffMatchTable } from '@/components/domain/tariff-match'
import { TruncatedText } from '@/components/truncated-text'
import '@/styles/hosting-lists.css'
import { ResourcePage, columnDefFromDataGrid, loadStoredColumnVisibility, dataGridColumnVisibilityOptions } from '@/components/reui-kit'
import type { ColumnVisibilityState } from '@tanstack/react-table'
import type { DataGridColumn } from '@/components/data-grid-types'
import { dataGridCellStack, dataGridCellWithFlag } from '@/components/data-grid-cells'
import { CrudListPage } from '@/components/crud-list-page'
import { Button } from '@cfdm/ui/components/button'
import {
  ServerIcon,
  UserRoundIcon,
  CpuIcon,
  CoinsIcon,
  HardDriveIcon,
  RefreshCwIcon,
  MapPinIcon,
  GlobeIcon,
  TriangleAlertIcon,
} from 'lucide-react'

import type { ActiveTariff } from '@/types/entities'
import { providerByIdMap, accountSelectLabel, billmanagerSyncableAccounts } from '@/lib/billmanager'
import { formatCurrency } from '@/lib/format'
import { computeTariffDiffs } from '@/lib/tariff-diff'
import {
  applyTariffFilters,
  buildDefaultTariffFilters,
  countActiveTariffFilters,
  type TariffFiltersState,
} from '@/components/tariff-filters'
import { TariffsFiltersToolbar } from '@/components/tariff-filters-toolbar'
import { CountryFlag } from '@/components/country-flag'
import { COUNTRY_BY_NAME_RU } from '@cfdm/shared/geo'

const tariffSearch = z.object({
  view: z.enum(['catalog', 'match']).optional(),
  vpsId: z.string().optional(),
})

export const Route = createFileRoute('/_auth/tariffs')({
  validateSearch: search => tariffSearch.parse(search),
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(snapshotQueryOptions()),
  component: TariffsPage,
})

const INITIAL_COLUMN_VISIBILITY: ColumnVisibilityState = {
  country: false,
  datacenterName: false,
}

function tariffDisplayId(t: ActiveTariff): string {
  return t.externalId ?? t.pricelistId ?? t.id
}

function TariffsPage() {
  const { view, vpsId } = Route.useSearch()
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const { data: snapshot, isLoading, isError, error, refetch } = useQuery(snapshotQueryOptions())
  const accounts = useMemo(() => new Map(snapshot?.providerAccounts.map((a) => [a.id, a])), [snapshot?.providerAccounts])
  const [filters, setFilters] = useState<TariffFiltersState>(buildDefaultTariffFilters())
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>(() => ({
    ...INITIAL_COLUMN_VISIBILITY,
    ...(loadStoredColumnVisibility('tariffs-column-visibility') ?? {}),
  }))

  useEffect(() => {
    localStorage.setItem('tariffs-column-visibility', JSON.stringify(columnVisibility))
  }, [columnVisibility])

  const providerById = useMemo(() => providerByIdMap(snapshot?.providers ?? []), [snapshot?.providers])
  const syncableCount = snapshot
    ? billmanagerSyncableAccounts(snapshot.providerAccounts, snapshot.providers).length
    : 0

  const filterCtx = useMemo(
    () => ({ providerAccounts: snapshot?.providerAccounts ?? [] }),
    [snapshot?.providerAccounts],
  )

  const candidates = useMemo(
    () => applyTariffFilters(snapshot?.activeTariffs ?? [], { ...filters, hideZeroPrice: false }, filterCtx),
    [snapshot?.activeTariffs, filters, filterCtx],
  )
  const filteredTariffs = useMemo(() => filters.hideZeroPrice
    ? candidates.filter(t => (t.monthlyRate ?? 0) > 0) : candidates, [candidates, filters.hideZeroPrice])

  const countryOptions = useMemo(() => {
    const names = new Set<string>()
    for (const t of snapshot?.activeTariffs ?? []) {
      const c = (t.country ?? '').trim()
      if (c) names.add(c)
    }
    return [...names].sort((a, b) => a.localeCompare(b, 'ru')).map((name) => {
      const ref = COUNTRY_BY_NAME_RU[name.toLowerCase()]
      return {
        value: name,
        label: name,
        code: ref?.code,
      }
    })
  }, [snapshot?.activeTariffs])

  const locationOptions = useMemo(() => {
    const names = new Set<string>()
    for (const t of snapshot?.activeTariffs ?? []) {
      const loc = (t.location ?? '').trim()
      if (loc) names.add(loc)
    }
    return [...names].sort((a, b) => a.localeCompare(b, 'ru')).map((value) => ({
      value,
      label: value,
    }))
  }, [snapshot?.activeTariffs])

  const diskTypeOptions = useMemo(() => {
    const types = new Set<string>()
    for (const t of snapshot?.activeTariffs ?? []) {
      const d = (t.diskType ?? '').trim()
      if (d) types.add(d)
    }
    return [...types].sort((a, b) => a.localeCompare(b, 'ru'))
  }, [snapshot?.activeTariffs])

  const currencyOptions = useMemo(() => {
    const currencies = new Set<string>()
    for (const t of snapshot?.activeTariffs ?? []) {
      const c = (t.currency ?? '').trim()
      if (c) currencies.add(c)
    }
    return [...currencies].sort((a, b) => a.localeCompare(b, 'ru'))
  }, [snapshot?.activeTariffs])

  const tariffDiffs = useMemo(
    () => (snapshot ? computeTariffDiffs(snapshot.vps, snapshot.activeTariffs) : []),
    [snapshot],
  )

  const syncTariffsMut = useMutation({
    mutationFn: async () => {
      if (!snapshot) return { tariffsCount: 0 }
      const accounts = billmanagerSyncableAccounts(snapshot.providerAccounts, snapshot.providers)
      let tariffsCount = 0
      for (const a of accounts) {
        const res = (await api.syncAccount(a.id, { onlyTariffs: true })) as {
          synced?: { tariffsCount?: number }
        }
        tariffsCount += res?.synced?.tariffsCount ?? 0
      }
      return { tariffsCount, accounts: accounts.length }
    },
    onSuccess: ({ tariffsCount, accounts }) => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      if (accounts === 0) {
        toast.error('Нет аккаунтов BILLmanager с настроенным API')
        return
      }
      toast.success(`Загружено тарифов: ${tariffsCount}`)
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка загрузки тарифов'),
  })

  const handleColumnVisibilityChange = (columnId: string, visible: boolean) => {
    setColumnVisibility(prev => ({ ...prev, [columnId]: visible }))
  }

  const columns: DataGridColumn<ActiveTariff>[] = useMemo(
    () => [
      {
        key: 'name',
        header: 'Тариф',
        icon: ServerIcon,
        size: 134,
        className: 'hosting-name',
        sortValue: t => t.name || tariffDisplayId(t),
        cell: (t) => dataGridCellStack(t.name || `#${tariffDisplayId(t)}`, t.name && `#${tariffDisplayId(t)}`, 'gap-0.5'),
      },
      {
        key: 'account',
        header: 'Хостер',
        icon: UserRoundIcon,
        size: 127,
        className: 'tariff-account',
        sortValue: (t) => {
          const acc = accounts.get(t.providerAccountId)
          return acc ? accountSelectLabel(acc, providerById) : ''
        },
        cell: (t) => {
          const acc = accounts.get(t.providerAccountId)
          if (!acc) return '—'
          const providerName = providerById.get(acc.providerId)?.name ?? '—'
          return dataGridCellStack(providerName, acc.name, 'gap-0.5')
        },
      },
      {
        key: 'specs',
        header: 'Ресурсы',
        icon: CpuIcon,
        size: 87,
        className: 'tariff-specs tabular-nums',
        sortValue: (t) => t.vcpu ?? 0,
        cell: (t) => dataGridCellStack(`${t.vcpu ?? '—'} vCPU`, `${t.ramGb ?? '—'} ГБ ОЗУ`, 'gap-0.5'),
      },
      {
        key: 'disk',
        header: 'Диск',
        icon: HardDriveIcon,
        size: 68,
        className: 'tariff-disk tabular-nums',
        sortValue: (t) => t.diskType ?? '',
        cell: (t) => dataGridCellStack(t.diskGb == null ? '—' : `${t.diskGb} ГБ`, t.diskType, 'gap-0.5'),
      },
      {
        key: 'location',
        header: 'Локация',
        icon: MapPinIcon,
        size: 124,
        className: 'tariff-city',
        sortValue: (t) => t.location ?? '',
        cell: (t) => t.country && columnVisibility.country === false
          ? dataGridCellWithFlag(<CountryFlag country={t.country} />, t.location || '—', t.country)
          : <TruncatedText className="block">{t.location || '—'}</TruncatedText>,
      },
      {
        key: 'country',
        header: 'Страна',
        icon: GlobeIcon,
        size: 142,
        className: 'tariff-country',
        sortValue: (t) => t.country ?? '',
        cell: (t) => {
          const country = (t.country ?? '').trim()
          if (!country) return '—'
          const ref = COUNTRY_BY_NAME_RU[country.toLowerCase()]
          return (
            <span className="flex items-center gap-1.5 text-muted-foreground">
              <CountryFlag code={ref?.code} country={country} />
              <TruncatedText>{country}</TruncatedText>
            </span>
          )
        },
      },
      {
        key: 'datacenterName',
        header: 'Дата-центр',
        icon: MapPinIcon,
        size: 134,
        className: 'tariff-dc',
        sortValue: (t) => t.datacenterName ?? '',
        cell: (t) => <TruncatedText className="block font-mono text-xs">{t.datacenterName ?? '—'}</TruncatedText>,
      },
      {
        key: 'price',
        header: 'Цена/мес',
        icon: CoinsIcon,
        size: 98,
        headerClassName: 'hosting-money-title',
        className: 'hosting-money text-right font-semibold tabular-nums',
        sortValue: (t) => Number(t.monthlyRate ?? 0),
        cell: (t) => t.monthlyRate == null ? '—' : formatCurrency(Number(t.monthlyRate), t.currency ?? 'RUB'),
      },
    ],
    [accounts, providerById, columnVisibility.country],
  )

  const columnVisibilityOptions = useMemo(
    () => dataGridColumnVisibilityOptions(columns),
    [columns],
  )

  return (
    <CrudListPage
      title="Активные тарифы"
      description="Тарифы, загруженные из BILLmanager vds.order"
      heading={
        <SectionHeading kind="tariffs" title="Активные тарифы"
          tools={<CountedLineTabs className="table-status" listClassName="list-status-tabs"
            tabs={[{ id: 'catalog', label: 'Каталог' }, { id: 'match', label: 'Подбор тарифа' }]}
            value={view ?? 'catalog'}
            onValueChange={tab => void navigate({ search: tab === 'match' ? { view: 'match' } : {} })} />}
          meta={snapshot && <>
            <span>Загружено <b>{snapshot.activeTariffs.length}</b></span>
            <span>Локации <b>{locationOptions.length}</b></span>
            <span>Страны <b>{countryOptions.length}</b></span>
          </>}
        />
      }
      actions={
        syncableCount > 0 ? (
          <Button variant="outline" disabled={syncTariffsMut.isPending} onClick={() => syncTariffsMut.mutate()}>
            <RefreshCwIcon data-icon="inline-start" />
            <span className="max-[420px]:sr-only">Загрузить тарифы</span>
          </Button>
        ) : undefined
      }
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      empty={snapshot?.activeTariffs.length === 0}
      emptyTitle="Тарифы не загружены"
      emptyDescription="Синхронизация аккаунта BILLmanager загружает тарифы вместе с VPS и платежами"
      emptyAction={
        <div className="flex flex-wrap justify-center gap-2">
          {syncableCount > 0 ? (
            <Button disabled={syncTariffsMut.isPending} onClick={() => syncTariffsMut.mutate()}>
              <RefreshCwIcon data-icon="inline-start" />
              Загрузить тарифы
            </Button>
          ) : null}
          <Button variant="outline" render={<Link to="/accounts" />}>
            Перейти к аккаунтам
          </Button>
        </div>
      }
    >
      {(snap) => {
        if (view === 'match') return <TariffMatchTable snapshot={snap} vpsId={vpsId}
          onSelect={id => void navigate({ search: { view: 'match', vpsId: id } })} />
        const onlyZeroPrices = filters.hideZeroPrice && !countActiveTariffFilters(filters)
        return (
          <div className="flex min-w-0 flex-col gap-3">
            {tariffDiffs.length > 0 && (
              <Alert variant="warning">
                <TriangleAlertIcon aria-hidden />
                <AlertTitle>Расхождения с параметрами VPS ({tariffDiffs.length})</AlertTitle>
                <AlertDescription>
                  {tariffDiffs.slice(0, 5).map((d) => (
                    <span key={d.vpsId} className="wrap-anywhere">
                      <Link className="font-medium text-foreground hover:underline" to="/vps/$vpsId" params={{ vpsId: d.vpsId }}>
                        {d.vpsLabel}
                      </Link>
                      {' · '}{d.tariffName} · {d.issues.join(' · ')}
                    </span>
                  ))}
                  {tariffDiffs.length > 5 && <span>Ещё {tariffDiffs.length - 5}</span>}
                </AlertDescription>
              </Alert>
            )}
            <ResourcePage
              toolbarExtra={
                <TariffsFiltersToolbar
                  filters={filters}
                  onChange={setFilters}
                  providers={snap.providers}
                  providerAccounts={snap.providerAccounts}
                  tariffs={snap.activeTariffs}
                  countryOptions={countryOptions}
                  locationOptions={locationOptions}
                  diskTypeOptions={diskTypeOptions}
                  currencyOptions={currencyOptions}
                  shownCount={filteredTariffs.length}
                  candidates={candidates}
                  totalCount={snap.activeTariffs.length}
                  columnVisibilityOptions={columnVisibilityOptions}
                  columnVisibility={columnVisibility}
                  onColumnVisibilityChange={handleColumnVisibilityChange}
                />
              }
              className={filters.tableCompact ? 'hosting-list tariffs-grid compact' : 'hosting-list tariffs-grid'}
              columns={columnDefFromDataGrid(columns)}
              data={filteredTariffs}
              getRowId={(t) => t.id}
              emptyTitle="Тарифы не найдены"
              emptyDescription={onlyZeroPrices ? 'У всех тарифов цена нулевая или не указана' : 'Измените запрос или сбросьте фильтры'}
              emptyAction={
                <Button variant="outline" onClick={() => setFilters(onlyZeroPrices
                  ? { ...filters, hideZeroPrice: false }
                  : { ...buildDefaultTariffFilters(), tableCompact: filters.tableCompact })}>
                  {onlyZeroPrices ? 'Показать все тарифы' : 'Сбросить фильтры'}
                </Button>
              }
              dense={filters.tableCompact}
              virtualization={filteredTariffs.length > 200}
              height={560}
              enableColumnVisibility
              columnVisibility={columnVisibility}
              onColumnVisibilityChange={setColumnVisibility}
              columnVisibilityTrigger={false}
            />
          </div>
        )
      }}
    </CrudListPage>
  )
}
