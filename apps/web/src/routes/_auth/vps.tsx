import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, useMemo, useEffect } from 'react'
import { PlusIcon, GlobeIcon, UserRoundIcon, FolderKanbanIcon, CpuIcon, CircleDotIcon, CreditCardIcon, MapPinIcon, CalendarIcon, ActivityIcon, Share2Icon } from 'lucide-react'
import { toast } from 'sonner'
import { inventoryQueryOptions, inventoryDomainsQueryOptions, ratesQueryOptions } from '@/queries/snapshot'
import { vpsCoverage } from '@cfdm/shared/utils/coverage'
import { api, ApiError } from '@/lib/api-client'
import type { VpsFormValues } from '@/lib/schemas'
import { effectiveVpsTariffCurrency, formatInProviderCurrency, environmentLabel, vpsTariffRateAmount, vpsTariffComparableDailyRate, convertWithProviderRate, localDateKey } from '@/lib/format'
import { PageShell } from '@/components/page-shell'
import { PageHeader } from '@/components/page-header'
import { Button } from '@cfdm/ui/components/button'
import { Skeleton } from '@cfdm/ui/components/skeleton'
import { Alert, AlertDescription, AlertTitle } from '@cfdm/ui/components/alert'
import { ServerIdentity, ServiceStatus, Availability, ServerTerm, InventoryTitle } from '@/components/domain/vps-inventory'
import { canEditVps, visibleSelection, vpsUpdatePayload } from '@/lib/vps-inventory'
import '@/styles/vps-inventory.css'
import { ResourcePage, columnDefFromDataGrid, loadStoredColumnVisibility, dataGridColumnVisibilityOptions } from '@/components/reui-kit'
import type { ColumnVisibilityState, RowSelectionState } from '@tanstack/react-table'
import type { DataGridColumn } from '@/components/data-grid-types'
import { dataGridCellStack, dataGridCellWithFlag } from '@/components/data-grid-cells'
import { TruncatedText } from '@/components/truncated-text'
import { CountryFlag } from '@/components/country-flag'
import { QueryState } from '@/components/query-state'
import { TableSkeleton } from '@/components/skeletons'
import { RowActions } from '@/components/row-actions'
import { VpsEditSheet, VPS_FORM_EMPTY, vpsFormFromRow } from '@/components/domain/vps-edit-sheet'
import {
  applyVpsFilters,
  buildDefaultVpsFilters,
  hasActiveVpsFilters,
  type VpsFiltersState,
} from '@/components/vps-filters'
import { VpsFiltersToolbar } from '@/components/vps-filters-toolbar'
import { HealthModeBanner } from '@/components/health-mode-banner'
import { expiryWeek } from '@/lib/expiry-week'
import { AccountCoverage, ExpiryHeader, FundingTabs, MobileFunding, MobileRate } from '@/components/domain/expiry-week'
import { ProjectColorDot } from '@/components/project-color-dot'
import { VpsBulkToolbar } from '@/components/domain/vps-bulk-toolbar'
import { VpsDomainsCell, UnmatchedDomainsBanner } from '@/components/integrations/vps-domains-cell'
import { VpsAccessSheet } from '@/components/vps-access-sheet'

import type { Vps, VpsDomain } from '@/types/entities'
import { providerByIdMap, accountSelectLabel } from '@/lib/billmanager'
import { COUNTRIES, COUNTRY_BY_NAME_RU, buildCityOptions } from '@cfdm/shared/geo'
import { paidUntilDates } from '@/lib/paid-until'
import { parseCustomFieldDefs, buildCustomFieldColumns, buildCustomFieldColumnVisibility } from '@/lib/custom-fields'

import { z } from 'zod'

const vpsSearchSchema = z.object({
  health: z.string().optional(),
  edit: z.string().optional(),
  project: z.string().optional(),
  provider: z.string().optional(),
})

export const Route = createFileRoute('/_auth/vps')({
  validateSearch: (search) => vpsSearchSchema.parse(search),
  component: VpsPage,
})

const EMPTY_FORM = VPS_FORM_EMPTY

function VpsPage() {
  const expiry = Route.useSearch().health === 'expiring-soon'
  return <VpsInventory key={expiry ? 'week' : 'all'} expiry={expiry} />
}

function VpsInventory({ expiry }: { expiry: boolean }) {
  const [funding, setFunding] = useState('all')
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { health, edit, project: projectSearch, provider } = Route.useSearch()
  const { data: snapshot, dataUpdatedAt, isLoading, isError, error, refetch } = useQuery(inventoryQueryOptions())
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [defaultValues, setDefaultValues] = useState<VpsFormValues>(EMPTY_FORM)
  const [filters, setFilters] = useState<VpsFiltersState>(() => ({
    ...buildDefaultVpsFilters(), providerId: provider ? [provider] : [],
  }))
  const [selection, setSelection] = useState<RowSelectionState>({})
  const [accessVps, setAccessVps] = useState<Vps | null>(null)
  const [accessOpen, setAccessOpen] = useState(false)

  useEffect(() => {
    if (!health || expiry) return
    setFilters((prev) => ({ ...prev, status: prev.status.length ? prev.status : ['active'] }))
  }, [health, expiry])

  useEffect(() => {
    if (!projectSearch) return
    setFilters((prev) => ({
      ...prev,
      project: [projectSearch],
    }))
  }, [projectSearch])

  useEffect(() => {
    if (provider) setFilters(prev => ({ ...prev, providerId: [provider] }))
  }, [provider])

  useEffect(() => {
    if (!edit || !snapshot) return
    const row = snapshot.vps.find((v) => v.id === edit)
    if (row) {
      if (!canEditVps(row)) {
        void navigate({ to: '/vps/$vpsId', params: { vpsId: row.id }, replace: true })
        return
      }
      setEditingId(row.id)
      setDefaultValues(vpsFormFromRow(row))
      setSheetOpen(true)
      void navigate({ to: '/vps', search: { edit: undefined }, replace: true })
    }
  }, [edit, snapshot, navigate])

  const settings = snapshot?.settings[0]
  const { data: ratesData = null } = useQuery(ratesQueryOptions(settings?.ratesUrl))

  const createMutation = useMutation({
    mutationFn: (record: VpsFormValues) => api.create('vps', record as unknown as Vps),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('VPS создан')
      setSheetOpen(false)
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка создания'),
  })

  const updateMutation = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Vps> }) =>
      api.update<Vps>('vps', id, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('VPS обновлён')
      setSheetOpen(false)
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка обновления'),
  })

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.remove<Vps>('vps', id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('VPS удалён')
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка удаления'),
  })

  const bulkMutation = useMutation({
    mutationFn: (payload: { ids: string[]; action: string; value?: unknown }) =>
      api.bulkUpdateVps(payload.ids, payload.action, payload.value),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      setSelection({})
      toast.success('Массовое действие выполнено')
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })

  const openCreate = () => {
    setEditingId(null)
    setDefaultValues({
      ...EMPTY_FORM,
      providerId: snapshot?.providers[0]?.id ?? '',
      providerAccountId: snapshot?.providerAccounts[0]?.id ?? '',
    })
    setSheetOpen(true)
  }
  const openEdit = (v: Vps) => {
    setEditingId(v.id)
    setDefaultValues(vpsFormFromRow(v))
    setSheetOpen(true)
  }
  const submit = (values: VpsFormValues) => {
    const { userOverrides: _ignored, ...rest } = values
    const payload = {
      ...rest,
      customData: JSON.stringify(values.customData ?? {}),
    } as unknown as Partial<Vps>
    if (editingId) {
      const current = snapshot?.vps.find(v => v.id === editingId)
      if (!current || !canEditVps(current)) return toast.error('VPS недоступен для изменения')
      void updateMutation.mutate({ id: editingId, patch: vpsUpdatePayload(current, payload) })
    } else {
      void createMutation.mutate(payload as unknown as VpsFormValues)
    }
  }

  const providerById = useMemo(() => providerByIdMap(snapshot?.providers ?? []), [snapshot?.providers])

  const projectNameOptions = useMemo(() => {
    const names = new Set<string>()
    for (const p of snapshot?.serverProjects ?? []) {
      const name = (p as { name?: string }).name?.trim()
      if (name) names.add(name)
    }
    for (const v of snapshot?.vps ?? []) {
      const p = (v.project || '').trim()
      if (p) names.add(p)
    }
    return [...names].sort((a, b) => a.localeCompare(b, 'ru'))
  }, [snapshot])

  const projectFormOptions = useMemo(() => {
    const colorByName = new Map<string, string | null>()
    for (const p of snapshot?.serverProjects ?? []) {
      const row = p as { name?: string; color?: string | null }
      const name = row.name?.trim()
      if (name) colorByName.set(name, row.color ?? null)
    }
    return projectNameOptions.map((name) => {
      const color = colorByName.get(name)
      return {
        value: name,
        label: name,
        leading: color ? (
          <ProjectColorDot color={color} className="ring-1 ring-foreground/10" />
        ) : undefined,
      }
    })
  }, [snapshot?.serverProjects, projectNameOptions])

  const week = useMemo(() => expiry && snapshot ? expiryWeek(snapshot, ratesData, new Date(dataUpdatedAt)) : null,
    [snapshot, ratesData, expiry, dataUpdatedAt])
  const expiringVps = useMemo(() => week?.rows.map(row => row.vps), [week])
  const dates = useMemo(() => week ? new Map(week.rows.map(row => [row.vps.id, row.date])) :
    snapshot && paidUntilDates({ ...snapshot, rates: ratesData, now: new Date(dataUpdatedAt) }),
    [week, snapshot, ratesData, dataUpdatedAt])
  const statusCandidates = useMemo(() => {
    if (expiringVps) return applyVpsFilters(expiringVps, filters, dates)
    const now = new Date()
    let rows = applyVpsFilters(snapshot?.vps ?? [], { ...filters, status: [] }, dates)
    if (!health || !snapshot) return rows
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    if (health === 'no-rate') {
      rows = rows.filter((v) => {
        if (v.status !== 'active') return false
        const dr = Number(v.dailyRate || 0)
        const mr = Number(v.monthlyRate || 0)
        const noMoney = (!Number.isFinite(dr) || dr <= 0) && (!Number.isFinite(mr) || mr <= 0)
        const noCur = !(v.currency || '').trim()
        return noMoney || noCur
      })
    } else if (health === 'missing-fx' || health === 'missing-currency') {
      const { missing } = vpsCoverage(snapshot, ratesData)
      const ids = new Set(health === 'missing-fx' ? missing.fx : missing.currency)
      rows = rows.filter(v => ids.has(v.id))
    } else if (health === 'paid-overdue') {
      rows = rows.filter((v) => {
        if (v.status !== 'active') return false
        const d = dates?.get(v.id)
        return d != null && d < todayStart
      })
    }
    return rows
  }, [snapshot, filters, health, dates, expiringVps, ratesData])

  const filteredVps = useMemo(
    () => week && funding !== 'all'
      ? statusCandidates.filter(v => week.accounts.get(v.providerAccountId)?.state === funding)
      : filters.status.length
      ? applyVpsFilters(statusCandidates, [{ field: 'status', operator: 'is_any_of', values: filters.status }])
      : statusCandidates,
    [statusCandidates, filters.status, week, funding],
  )

  const checked = useMemo(() => visibleSelection(filteredVps, selection), [filteredVps, selection])
  const selectedIds = Object.keys(checked)
  useEffect(() => {
    if (Object.keys(selection).length !== Object.keys(checked).length) setSelection(checked)
  }, [checked, selection])

  const dbCountryNames = useMemo(() => {
    const names = new Set<string>()
    for (const v of snapshot?.vps ?? []) {
      const c = (v.country || '').trim()
      if (c) names.add(c)
    }
    return names
  }, [snapshot?.vps])

  const mapCountryOptions = (names: Iterable<string>) =>
    [...names].sort((a, b) => a.localeCompare(b, 'ru')).map((name) => {
      const ref = COUNTRY_BY_NAME_RU[name.toLowerCase()]
      return {
        value: name,
        label: name,
        code: ref?.code,
        leading: <CountryFlag code={ref?.code} country={name} />,
      }
    })

  const filterCountryOptions = useMemo(
    () => mapCountryOptions(dbCountryNames),
    [dbCountryNames],
  )

  const formCountryOptions = useMemo(() => {
    const names = new Set(dbCountryNames)
    for (const c of COUNTRIES) names.add(c.name)
    return mapCountryOptions(names)
  }, [dbCountryNames])

  const filterCityOptions = useMemo(
    () => buildCityOptions(snapshot?.vps.filter(v => !filters.country.length || filters.country.includes(v.country?.trim() || '')),
      undefined, { includeCatalog: false }),
    [snapshot?.vps, filters.country],
  )

  const tableSections = useMemo(() => {
    if (!filters.groupByProject || !filteredVps.length) {
      return [{ key: '_flat', label: null as string | null, items: filteredVps }]
    }
    const map = new Map<string, Vps[]>()
    for (const item of filteredVps) {
      const key = (item.project || '').trim() || '__none__'
      const arr = map.get(key) ?? []
      arr.push(item)
      map.set(key, arr)
    }
    const keys = [...map.keys()].sort((a, b) => {
      if (a === '__none__') return 1
      if (b === '__none__') return -1
      return a.localeCompare(b, 'ru')
    })
    return keys.map((key) => ({
      key,
      label: key === '__none__' ? 'Без проекта' : key,
      items: map.get(key) ?? [],
    }))
  }, [filteredVps, filters.groupByProject])

  const customFieldDefs = useMemo(
    () => parseCustomFieldDefs((settings as { customFields?: unknown })?.customFields),
    [settings],
  )

  const customColumnVisibility = useMemo(
    () => buildCustomFieldColumnVisibility(customFieldDefs),
    [customFieldDefs],
  )

  const visibilityKey = expiry ? 'vps-expiring-visibility' : 'vps-column-visibility'
  const [columnVisibility, setColumnVisibility] = useState<ColumnVisibilityState>(() =>
    loadStoredColumnVisibility(visibilityKey) ?? { domains: false, specs: false, health: false,
      ...(expiry ? { status: false, location: false } : {}) },
  )
  const domains = useQuery({
    ...inventoryDomainsQueryOptions(),
    enabled: !!snapshot && (columnVisibility.domains !== false || (!expiry && !!settings?.integrationEnabled)),
  })
  const domainsByVps = useMemo(() => {
    const groups = new Map<string, VpsDomain[]>()
    for (const row of domains.data ?? []) {
      if (!row.vpsId) continue
      const group = groups.get(row.vpsId) ?? []
      group.push(row)
      groups.set(row.vpsId, group)
    }
    return groups
  }, [domains.data])

  useEffect(() => {
    setColumnVisibility((prev) => ({ ...customColumnVisibility, ...prev }))
  }, [customColumnVisibility])

  useEffect(() => {
    localStorage.setItem(visibilityKey, JSON.stringify(columnVisibility))
  }, [columnVisibility, visibilityKey])

  const handleColumnVisibilityChange = (columnId: string, visible: boolean) => {
    setColumnVisibility((prev) => {
      const next = { ...prev }
      if (visible) {
        delete next[columnId]
      } else {
        next[columnId] = false
      }
      return next
    })
  }

  const columns: DataGridColumn<Vps>[] = useMemo(() => {
    const base: DataGridColumn<Vps>[] = [
    {
      key: 'ip',
      header: 'Сервер',
      icon: GlobeIcon,
      size: 195,
      sortValue: (v) => v.dns || v.ip || '',
      cell: (v) => <>
        <ServerIdentity vps={v} />
        {week && <MobileFunding funding={week.accounts.get(v.providerAccountId)!} />}
      </>,
    },
    {
      key: 'status',
      header: 'Статус',
      icon: CircleDotIcon,
      size: 122,
      cell: (v) => <ServiceStatus vps={v} showHealth={columnVisibility.health === false} />,
    },
    {
      key: 'domains',
      size: 194,
      header: 'Домены',
      icon: GlobeIcon,
      sortValue: v => domainsByVps.get(v.id)?.map(d => d.fqdn).join(', ') ?? '',
      cell: v => domains.isLoading ? <Skeleton className="h-4 w-24" /> :
        <VpsDomainsCell domains={domainsByVps.get(v.id) ?? []} />,
    },
    {
      key: 'account',
      size: 132,
      header: 'Хостер',
      icon: UserRoundIcon,
      sortValue: (v) => {
        const acc = snapshot?.providerAccounts.find((a) => a.id === v.providerAccountId)
        return acc ? accountSelectLabel(acc, providerById) : ''
      },
      cell: (v) => {
        const acc = snapshot?.providerAccounts.find((a) => a.id === v.providerAccountId)
        if (!acc) return <span className="text-muted-foreground">—</span>
        const providerName = providerById.get(acc.providerId)?.name ?? '—'
        return dataGridCellStack(providerName, acc.name, 'gap-0.5')
      },
    },
    {
      key: 'location',
      size: 139,
      header: 'Размещение',
      icon: MapPinIcon,
      sortValue: (v) => v.city || v.country || '',
      cell: (v) => dataGridCellWithFlag(
        <CountryFlag country={v.country} />, v.city || v.country || '—', v.datacenter || (v.city && v.country),
      ),
    },
    {
      key: 'project',
      size: 115,
      header: 'Проект',
      icon: FolderKanbanIcon,
      cell: (v) => {
        const color = snapshot?.serverProjects?.find(p => p.name === v.project)?.color
        return (
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex items-center gap-1.5 font-medium">
              {color && <ProjectColorDot color={color} />}
              <TruncatedText>{v.project || '—'}</TruncatedText>
            </div>
            <TruncatedText className="text-xs text-muted-foreground">{v.environment ? environmentLabel(v.environment) : '—'}</TruncatedText>
          </div>
        )
      },
    },
    {
      key: 'specs',
      size: 128,
      header: 'Ресурсы',
      icon: CpuIcon,
      sortingFn: 'basic',
      sortValue: (v) => v.vcpu,
      cell: (v) => dataGridCellStack(
        [v.vcpu ? v.vcpu + ' vCPU' : '', v.ramGb ? v.ramGb + ' ГБ' : ''].filter(Boolean).join(' · ') || '—',
        v.diskGb ? [v.diskGb + ' ГБ', v.diskType].filter(Boolean).join(' ') : '—', 'gap-0.5 tabular-nums',
      ),
    },
    {
      key: 'tariff',
      size: 98,
      header: 'Тариф',
      icon: CreditCardIcon,
      headerClassName: 'text-right [&>div]:justify-end',
      className: 'text-right',
      // Единый знаменатель: суточная стоимость в базовой валюте (5,59/сутки > 75/мес).
      sortingFn: 'basic',
      sortValue: (v) => {
        const provider = providerById.get(v.providerId)
        const daily = vpsTariffComparableDailyRate(v)
        if (!(daily > 0)) return 0
        const currency = effectiveVpsTariffCurrency(v, provider)
        return convertWithProviderRate(
          daily,
          currency,
          provider,
          snapshot?.settings ?? null,
          ratesData,
        ).value
      },
      cell: (v) => {
        const provider = providerById.get(v.providerId)
        const currency = effectiveVpsTariffCurrency(v, provider)
        const amount = vpsTariffRateAmount(v)
        return dataGridCellStack(
          formatInProviderCurrency(amount, currency, provider, snapshot?.settings ?? null, ratesData),
          v.tariffType === 'daily' ? 'за сутки' : 'в месяц', 'gap-0.5 tabular-nums',
        )
      },
    },
    {
      key: 'health',
      header: 'Мониторинг',
      icon: ActivityIcon,
      sortable: false,
      size: 122,
      cell: (v) => <Availability vps={v} />,
    },
    {
      key: 'paidUntil',
      size: 111,
      header: week ? 'Срок' : 'Срок оплаты',
      icon: CalendarIcon,
      sortValue: (v) => dates?.get(v.id)?.getTime() ?? 0,
      cell: (v) => <>
        <ServerTerm date={dates?.get(v.id)} daily={v.tariffType === 'daily'} upcoming={!!week} />
        {week && <MobileRate vps={v} />}
      </>,
    },
    {
      key: 'actions',
      size: 48,
      header: '',
      sortable: false,
      enableHiding: false,
      className: 'w-12 text-right',
      cell: (v) => (
        <RowActions
          onEdit={canEditVps(v) ? () => openEdit(v) : undefined}
          onDelete={v.access === 'shared' ? undefined : () => deleteMutation.mutate(v.id)}
          deleteTitle="Удалить VPS?"
          deleteDescription={`IP ${v.ip} будет удалён безвозвратно.`}
          extra={
            v.access !== 'shared'
              ? [
                  {
                    label: 'Доступ',
                    icon: Share2Icon,
                    onSelect: () => {
                      setAccessVps(v)
                      setAccessOpen(true)
                    },
                  },
                ]
              : undefined
          }
        />
      ),
    },
    ]
    const customCols = buildCustomFieldColumns<Vps>(customFieldDefs)
    const actionsCol = base.pop()!
    if (week) {
      const priority = ['ip', 'paidUntil', 'tariff', 'coverage', 'account', 'project']
      base.push({
        key: 'coverage', header: 'Баланс аккаунта', size: 195, icon: CreditCardIcon, sortable: false,
        cell: v => <AccountCoverage funding={week.accounts.get(v.providerAccountId)!} />,
      })
      const rank = (key: string) => priority.includes(key) ? priority.indexOf(key) : priority.length
      base.sort((a, b) => rank(a.key) - rank(b.key))
    }
    return [...base, ...customCols, actionsCol].map(c => ({
      ...c,
      className: 'inventory-cell-' + c.key + ' ' + (c.className ?? ''),
      headerClassName: 'inventory-head-' + c.key + ' ' + (c.headerClassName ?? ''),
    }))
  }, [
    snapshot,
    providerById,
    ratesData,
    customFieldDefs,
    deleteMutation,
    dates,
    domainsByVps,
    domains.isLoading,
    columnVisibility.health,
    week,
  ])

  const columnVisibilityOptions = useMemo(
    () => dataGridColumnVisibilityOptions(columns),
    [columns],
  )

  return (
    <PageShell className="vps-inventory">
      <PageHeader
        title="VPS"
        description="Виртуальные серверы"
        actions={
          <Button onClick={openCreate}>
            <PlusIcon data-icon="inline-start" />
            Добавить<span className="max-[360px]:sr-only"> VPS</span>
          </Button>
        }
      />

      {domains.isError && (
        <Alert variant="destructive">
          <AlertTitle>Не удалось загрузить домены VPS</AlertTitle>
          <AlertDescription>
            <Button size="sm" variant="outline" onClick={() => domains.refetch()}>Повторить</Button>
          </AlertDescription>
        </Alert>
      )}
      {!expiry && domains.data?.length ? (
        <UnmatchedDomainsBanner domains={domains.data} />
      ) : null}

      <QueryState
        data={snapshot}
        isLoading={isLoading}
        isError={isError}
        error={error}
        onRetry={() => refetch()}
        skeleton={<TableSkeleton />}
        empty={snapshot?.vps.length === 0}
        emptyTitle="VPS не найдены"
        emptyDescription="Добавьте первый виртуальный сервер"
        emptyAction={
          <Button onClick={openCreate}>
            <PlusIcon data-icon="inline-start" />
            Добавить VPS
          </Button>
        }
      >
        {(snap) => {
          const filtersActive = hasActiveVpsFilters(filters)
          const zeroResults =
            snap.vps.length > 0 && filteredVps.length === 0 && (filtersActive || Boolean(health))

          const resetFilters = () => {
            setFilters(buildDefaultVpsFilters())
            if (week) {
              setFunding('all')
              void navigate({ to: '/vps', search: { health } })
              return
            }
            if (health || projectSearch || provider) {
              void navigate({ to: '/vps', search: {} })
            }
          }

          const filtersToolbar = (
            <VpsFiltersToolbar
              expiryTabs={week && <FundingTabs accounts={week.accounts} rows={statusCandidates}
                value={funding} onChange={setFunding} />}
              expiryDates={week?.calendar.map(({ date }) => ({ value: localDateKey(date),
                label: date.toLocaleDateString('ru', { day: 'numeric', month: 'long' }) }))}
              filters={filters}
              onChange={next => {
                const keepProject = next.project.length === 1 && next.project[0] === projectSearch
                const keepHost = next.providerId.length === 1 && next.providerId[0] === provider
                if ((projectSearch && !keepProject) || (provider && !keepHost)) {
                  void navigate({ to: '/vps', search: { health, project: keepProject ? projectSearch : undefined,
                    provider: keepHost ? provider : undefined }, replace: true })
                }
                setFilters(next)
              }}
              providers={snap.providers}
              providerAccounts={snap.providerAccounts}
              vps={expiringVps ?? snap.vps}
              statusCandidates={statusCandidates}
              projectNameOptions={projectNameOptions}
              countryOptions={filterCountryOptions}
              cityOptions={filterCityOptions}
              shownCount={filteredVps.length}
              totalCount={week?.count ?? snap.vps.length}
              columnVisibilityOptions={columnVisibilityOptions}
              columnVisibility={columnVisibility}
              onColumnVisibilityChange={handleColumnVisibilityChange}
            />
          )

          return (
          <div className="flex min-w-0 flex-col gap-4">
            {week ? <ExpiryHeader plan={week} onExit={() => void navigate({ to: '/vps', search: {} })}
              selected={filters.paidUntilOperator === 'is' ? filters.paidUntilStart : null}
              onSelect={date => setFilters(prev => ({ ...prev, paidUntilStart: date, paidUntilEnd: null,
                paidUntilOperator: date ? 'is' : null }))} /> : <InventoryTitle rows={filteredVps} />}
            {filters.groupByProject && <div className="grouped-filters">{filtersToolbar}</div>}
            {health && !week ? <HealthModeBanner health={health} exitTo="/vps" /> : null}
            {!zeroResults && <VpsBulkToolbar
              selectedCount={selectedIds.length}
              projectOptions={projectNameOptions}
              busy={bulkMutation.isPending}
              onSetStatus={(status) => bulkMutation.mutate({ ids: selectedIds, action: 'status', value: status })}
              onSetProject={(project) => bulkMutation.mutate({ ids: selectedIds, action: 'project', value: project })}
              onDelete={() => bulkMutation.mutate({ ids: selectedIds, action: 'delete' })}
            />}
            {tableSections.map((section) => (
              <ResourcePage
                key={section.key}
                toolbarExtra={filters.groupByProject ? undefined : filtersToolbar}
                title={section.label ? section.label + ' · ' + section.items.length : undefined}
                pagination={!filters.groupByProject || section.items.length > 10}
                pageResetKey={JSON.stringify([filters, health, funding])}
                columns={columnDefFromDataGrid(columns)}
                data={section.items}
                getRowId={(v) => v.id}
                initialSorting={expiry ? [{ id: 'paidUntil', desc: false }] : undefined}
                emptyTitle={week?.count === 0 ? 'Продлений в ближайшие 7 дней нет' : 'Ничего не найдено'}
                emptyDescription={week?.count === 0 ? 'Другие даты доступны в разделе «Продления».' : 'По текущим фильтрам VPS не найдены'}
                emptyAction={
                  week?.count === 0 ? undefined : <Button variant="outline" onClick={resetFilters}>
                    {health && !expiry ? 'Выйти из режима и сбросить фильтры' : 'Сбросить фильтры'}
                  </Button>
                }
                className={'vps-list' + (filters.tableCompact ? ' vps-list-compact' : '') + (expiry ? ' expiry-list' : '')}
                horizontalScroll
                dense={filters.tableCompact}
                enableRowSelection
                rowSelection={checked}
                onSelectionUpdate={setSelection}
                virtualization={section.items.length > 200}
                height={560}
                enableColumnVisibility
                columnVisibility={columnVisibility}
                onColumnVisibilityChange={setColumnVisibility}
                columnVisibilityTrigger={false}
              />
            ))}
          </div>
          )
        }}
      </QueryState>

      {snapshot ? (
        <VpsEditSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          editingId={editingId}
          defaultValues={defaultValues}
          providers={snapshot.providers}
          providerAccounts={snapshot.providerAccounts}
          vpsRows={snapshot.vps}
          formCountryOptions={formCountryOptions}
          projectFormOptions={projectFormOptions}
          customFieldDefs={parseCustomFieldDefs(
            (snapshot.settings[0] as { customFields?: unknown })?.customFields,
          )}
          onSubmit={submit}
          submitting={createMutation.isPending || updateMutation.isPending}
        />
      ) : null}
      <VpsAccessSheet
        vps={accessVps}
        open={accessOpen}
        onOpenChange={setAccessOpen}
      />
    </PageShell>
  )
}
