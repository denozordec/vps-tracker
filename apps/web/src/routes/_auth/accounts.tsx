import { DataHint } from '@/components/data-hint'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import {
  PlusIcon,
  RefreshCwIcon,
  UserRoundIcon,
  KeyRoundIcon,
  PlugIcon,
  UnplugIcon,
  ReceiptIcon,
  WalletIcon,
  ActivityIcon,
  ClockIcon,
  ServerIcon,
} from 'lucide-react'
import { toast } from 'sonner'
import { z } from 'zod'
import { buildApiCredentials } from '@cfdm/shared/utils/api-credentials'

import { inventoryQueryOptions, useInventorySection } from '@/queries/snapshot'
import { calendarDate } from '@cfdm/shared/utils/paid-until'
import { useEstimates } from '@/queries/planning'
import { api, ApiError } from '@/lib/api-client'
import { Button } from '@cfdm/ui/components/button'
import { Badge } from '@/components/reui/badge'
import { StatusBadge } from '@/components/status-badge'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import type { DataGridColumn } from '@/components/data-grid-types'
import { dataGridCellStack } from '@/components/data-grid-cells'
import { TruncatedText } from '@/components/truncated-text'
import { SectionHeading } from '@/components/section-heading'
import '@/styles/hosting-lists.css'
import { CrudListPage } from '@/components/crud-list-page'
import { RowActions } from '@/components/row-actions'
import { HealthModeBanner } from '@/components/health-mode-banner'
import {
  ProviderAccountEditSheet,
  providerAccountFormDefaults,
} from '@/components/domain/account-edit-sheet'
import type { ProviderAccountFormValues } from '@/lib/schemas'
import { accountBalanceApi, effectiveAccountBalanceCurrency } from '@/lib/account'
import type { ProviderAccount } from '@/types/entities'
import { providerByIdMap, accountBillmanagerUiReady, billmanagerSyncableAccounts } from '@/lib/billmanager'
import { billingModeLabel, formatCurrency, formatRelativeTime } from '@/lib/format'
import {
  ACCOUNT_HEALTH_LABELS,
  accountHealthFlags,
  type AccountHealthFlag,
} from '@/lib/account-health'
import {
  applyAccountFilters,
  buildDefaultAccountFilters,
  hasActiveAccountFilters,
  type AccountFiltersState,
} from '@/components/account-filters'
import { AccountFiltersToolbar } from '@/components/account-filters-toolbar'

const accountsSearchSchema = z.object({
  health: z.string().optional(),
})

const HEALTH_BADGE_VARIANT: Record<
  AccountHealthFlag,
  'warning-light' | 'destructive-light'
> = {
  'stale-sync': 'warning-light',
  'low-balance': 'destructive-light',
  'balance-mismatch': 'warning-light',
  'no-creds': 'warning-light',
}

export const Route = createFileRoute('/_auth/accounts')({
  validateSearch: (search) => accountsSearchSchema.parse(search),
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(inventoryQueryOptions()),
  component: AccountsPage,
})

function buildSavePayload(r: ProviderAccountFormValues) {
  const { apiLogin, apiPassword, balanceAlertBelow, ...rest } = r
  const alertRaw = balanceAlertBelow === '' || balanceAlertBelow == null ? '' : String(balanceAlertBelow)
  const alertNum = alertRaw ? Number(alertRaw) : null
  const base = {
    ...rest,
    balanceAlertBelow: Number.isFinite(alertNum) ? alertNum : null,
  }
  const creds = buildApiCredentials(apiLogin ?? '', apiPassword ?? '')
  return creds ? { ...base, apiCredentials: creds } : base
}

function AccountsPage() {
  const { health } = Route.useSearch()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { data: snapshot, isLoading, isError, error, refetch } = useInventorySection('syncLog')
  const { estimates, balances, today } = useEstimates()
  const [open, setOpen] = useState(false)
  const [visibility, setVisibility] = useState<Record<string, boolean>>({ login: false, sync: false })
  const [filters, setFilters] = useState<AccountFiltersState>(buildDefaultAccountFilters())
  const [formDefaults, setFormDefaults] = useState<ProviderAccountFormValues>(
    providerAccountFormDefaults(null, snapshot?.providers[0]?.id ?? ''),
  )
  const selected = snapshot?.providerAccounts.find(account => account.id === formDefaults.id)

  const saveMut = useMutation({
    mutationFn: (r: ProviderAccountFormValues) => {
      const payload = buildSavePayload(r)
      return r.id
        ? api.update<ProviderAccount>('providerAccounts', r.id, payload as unknown as Partial<ProviderAccount>)
        : api.create('providerAccounts', payload as unknown as ProviderAccount)
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Аккаунт сохранён')
      setOpen(false)
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })
  const delMut = useMutation({
    mutationFn: (id: string) => api.remove<ProviderAccount>('providerAccounts', id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Аккаунт удалён')
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка'),
  })
  const syncMut = useMutation({
    mutationFn: (id: string) => api.syncAccount(id),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      const synced = (data as { synced?: { vpsCount?: number; paymentsCount?: number; tariffsCount?: number } })
        ?.synced
      const parts: string[] = []
      if (synced?.vpsCount != null) parts.push(`VPS ${synced.vpsCount}`)
      if (synced?.paymentsCount) parts.push(`платежи ${synced.paymentsCount}`)
      if (synced?.tariffsCount) parts.push(`тарифы ${synced.tariffsCount}`)
      toast.success(parts.length ? `Обновлено · ${parts.join(', ')}` : 'Синхронизация завершена')
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка синхронизации'),
  })
  const syncAllMut = useMutation({
    mutationFn: async () => {
      if (!snapshot) return
      const accounts = billmanagerSyncableAccounts(snapshot.providerAccounts, snapshot.providers)
      for (const a of accounts) {
        await api.syncAccount(a.id)
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['snapshot'] })
      toast.success('Синхронизация всех аккаунтов завершена')
    },
    onError: (e: unknown) => toast.error(e instanceof ApiError ? e.message : 'Ошибка синхронизации'),
  })

  const openCreate = () => {
    setFormDefaults(providerAccountFormDefaults(null, snapshot?.providers[0]?.id ?? ''))
    setOpen(true)
  }
  const openEdit = (a: ProviderAccount) => {
    const ext = a as ProviderAccount & { balanceAlertBelow?: number | null }
    setFormDefaults(
      providerAccountFormDefaults({
        id: a.id,
        providerId: a.providerId,
        name: a.name,
        apiLogin: a.apiLogin ?? a.login ?? '',
        apiPassword: '',
        billingMode: a.billingMode ?? 'monthly',
        currency: a.currency ?? '',
        balanceAlertBelow: ext.balanceAlertBelow != null ? ext.balanceAlertBelow : '',
        notes: a.notes ?? '',
      }),
    )
    setOpen(true)
  }

  const providerById = snapshot ? providerByIdMap(snapshot.providers) : new Map()
  const syncableCount = snapshot
    ? billmanagerSyncableAccounts(snapshot.providerAccounts, snapshot.providers).length
    : 0

  const healthCtx = useMemo(
    () => accountHealthFlags(snapshot?.providerAccounts ?? [], snapshot?.providers ?? [], snapshot?.syncLog ?? [], snapshot?.balanceLedger ?? []),
    [snapshot],
  )

  const vpsCountByAccount = useMemo(() => {
    const map = new Map<string, number>()
    for (const v of snapshot?.vps ?? []) {
      if (!v.providerAccountId) continue
      map.set(v.providerAccountId, (map.get(v.providerAccountId) ?? 0) + 1)
    }
    return map
  }, [snapshot?.vps])

  const { filteredAccounts, counts } = useMemo(() => {
    const accounts = snapshot?.providerAccounts ?? []
    const scope = health === 'stale-sync' || health === 'balance-mismatch' || health === 'low-balance'
      ? accounts.filter((a) => healthCtx.get(a.id)?.includes(health))
      : accounts
    const matching = (changes: Partial<AccountFiltersState>) =>
      applyAccountFilters(scope, { ...filters, ...changes }, snapshot?.providers ?? [], healthCtx)
    return {
      filteredAccounts: matching({}),
      counts: {
        all: matching({ syncableOnly: false, issuesOnly: false, lowBalanceOnly: false }).length,
        syncableOnly: matching({ syncableOnly: true }).length,
        issuesOnly: matching({ issuesOnly: true }).length,
        lowBalanceOnly: matching({ lowBalanceOnly: true }).length,
      },
    }
  }, [snapshot, health, filters, healthCtx])

  const issues = filteredAccounts.filter(a => healthCtx.get(a.id)?.length).length
  const columns: DataGridColumn<ProviderAccount>[] = [
    {
      key: 'name',
      size: 184,
      header: 'Аккаунт',
      icon: UserRoundIcon,
      className: 'hosting-name',
      cell: (a) => (
        <div className="grid gap-0.5">
          <TruncatedText className="font-medium">{a.name}</TruncatedText>
          {visibility.login === false && (
            <TruncatedText className="text-xs text-muted-foreground">{a.apiLogin ?? a.login ?? '—'}</TruncatedText>
          )}
        </div>
      ),
    },
    {
      key: 'login',
      size: 170,
      header: 'Логин',
      icon: KeyRoundIcon,
      className: 'account-login',
      sortValue: (a) => a.apiLogin ?? a.login ?? '',
      cell: (a) => (
        <TruncatedText className="block text-xs text-muted-foreground">{a.apiLogin ?? a.login ?? '—'}</TruncatedText>
      ),
    },
    {
      key: 'creds',
      size: 154,
      header: 'Хостер · API',
      icon: PlugIcon,
      className: 'hosting-api',
      sortValue: (a) => Number(Boolean(a.apiCredentialsSet)),
      cell: (a) => {
        const Icon = a.apiCredentialsSet ? PlugIcon : UnplugIcon
        const label = a.apiCredentialsSet ? 'Данные для доступа к API сохранены' : 'Данные для доступа к API не заданы'
        return (
          <div className="grid gap-0.5">
            <div className="flex items-center gap-1">
              <TruncatedText>{providerById.get(a.providerId)?.name ?? '—'}</TruncatedText>
              <DataHint tip={label}>
                <span className="shrink-0 text-muted-foreground">
                  <Icon className="size-3.5" role="img" aria-label={label} />
                </span>
              </DataHint>
            </div>
            {visibility.sync === false && (
              <span className="text-xs text-muted-foreground">{formatRelativeTime(a.lastOkSyncAt)}</span>
            )}
          </div>
        )
      },
    },
    {
      key: 'sync',
      size: 116,
      header: 'Обновлено',
      icon: ClockIcon,
      className: 'account-sync',
      sortValue: (a) => a.lastOkSyncAt ? Date.parse(a.lastOkSyncAt) : 0,
      cell: (a) => <span className="text-xs text-muted-foreground">{formatRelativeTime(a.lastOkSyncAt)}</span>,
    },
    {
      key: 'health',
      size: 144,
      header: 'Статус',
      icon: ActivityIcon,
      sortable: false,
      className: 'account-health',
      cell: (a) => {
        const flags = healthCtx.get(a.id) ?? []
        if (!flags.length) {
          return <StatusBadge status="ok" label="В норме" />
        }
        return (
          <div className="flex flex-wrap gap-1">
            {flags.map((flag) => (
              <Badge key={flag} variant={HEALTH_BADGE_VARIANT[flag]}>
                {ACCOUNT_HEALTH_LABELS[flag]}
              </Badge>
            ))}
          </div>
        )
      },
    },
    {
      key: 'mode',
      size: 106,
      header: 'Биллинг',
      icon: ReceiptIcon,
      className: 'account-billing',
      sortValue: (a) => a.billingMode ?? 'monthly',
      cell: (a) => <span className="text-xs text-muted-foreground">{billingModeLabel(a.billingMode ?? 'monthly')}</span>,
    },
    {
      key: 'vps',
      size: 62,
      header: 'VPS',
      icon: ServerIcon,
      className: 'hosting-servers tabular-nums',
      sortValue: (a) => vpsCountByAccount.get(a.id) ?? 0,
      cell: (a) => vpsCountByAccount.get(a.id) ?? 0,
    },
    {
      key: 'balance',
      size: 136,
      header: 'Баланс API',
      icon: WalletIcon,
      headerClassName: 'hosting-money-title',
      className: 'hosting-money text-right tabular-nums',
      sortValue: (a) => accountBalanceApi(a) ?? 0,
      cell: (a) => {
        const provider = providerById.get(a.providerId)
        const balance = accountBalanceApi(a)
        if (balance == null) return <span className="text-muted-foreground">—</span>
        const cur = a.balance_currency?.trim() || a.balanceCurrency?.trim() || effectiveAccountBalanceCurrency(a, provider)
        return dataGridCellStack(
          formatCurrency(balance, cur),
          a.enoughmoneyto ? `до ${a.enoughmoneyto}` : a.balanceUpdatedAt ? formatRelativeTime(a.balanceUpdatedAt) : 'Нет даты',
          healthCtx.get(a.id)?.includes('low-balance') ? 'gap-0.5 text-destructive' : 'gap-0.5',
        )
      },
    },
    {
      key: 'estimate',
      header: 'Расчётный остаток',
      icon: ClockIcon,
      size: 170,
      headerClassName: 'hosting-money-title',
      className: 'hosting-money text-right tabular-nums',
      sortValue: a => estimates?.get(a.id)?.amount ?? -Infinity,
      cell: a => {
        const estimate = estimates?.get(a.id)
        if (!estimate) return balances.isError
          ? <Button type="button" variant="outline" size="sm" onClick={() => balances.refetch()}>Повторить</Button>
          : 'Расчёт…'
        if (estimate.amount == null || !estimate.currency) return dataGridCellStack('—', estimate.reason)
        const source = estimate.source === 'ledger'
          ? 'Журнал · ' + (calendarDate(estimate.asOf) ?? today).toLocaleDateString('ru-RU')
          : (estimate.assumedRate ? 'По текущей ставке · ' : 'На ') + today.toLocaleDateString('ru-RU')
        return dataGridCellStack(formatCurrency(estimate.amount, estimate.currency), source)
      },
    },
    {
      key: 'actions',
      header: '',
      sortable: false,
      size: 48,
      className: 'hosting-actions text-right',
      cell: (a) => {
        const provider = providerById.get(a.providerId)
        const canSync = accountBillmanagerUiReady(a, provider)
        return (
          <RowActions
            onEdit={() => openEdit(a)}
            onDelete={() => delMut.mutate(a.id)}
            deleteTitle="Удалить аккаунт?"
            deleteDescription={`«${a.name}» будет удалён.`}
            extra={
              canSync
                ? [
                    {
                      label: 'Синхронизировать',
                      icon: RefreshCwIcon,
                      disabled: syncMut.isPending && syncMut.variables === a.id,
                      onSelect: () => syncMut.mutate(a.id),
                    },
                  ]
                : undefined
            }
          />
        )
      },
    },
  ]

  return (
    <CrudListPage
      title="Аккаунты хостеров"
      description="Аккаунты провайдеров с API-доступом"
      heading={
        <SectionHeading kind="accounts" title="Аккаунты хостеров"
          meta={snapshot && <>
            <span data-health="up">В норме <b>{filteredAccounts.length - issues}</b></span>
            <span data-health={issues ? 'warning' : undefined}>С проблемами <b>{issues}</b></span>
          </>}
        />
      }
      actions={
        <div className="flex flex-wrap gap-2">
          {syncableCount > 0 ? (
            <Button variant="outline" disabled={syncAllMut.isPending} onClick={() => syncAllMut.mutate()}>
              <RefreshCwIcon data-icon="inline-start" />
              <span className="action-label">Синхронизировать все</span>
            </Button>
          ) : null}
          <Button onClick={openCreate}>
            <PlusIcon data-icon="inline-start" />
            <span className="max-[420px]:sr-only">Добавить</span>
          </Button>
        </div>
      }
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      empty={snapshot?.providerAccounts.length === 0}
      emptyTitle="Аккаунты не найдены"
      emptyDescription="Добавьте аккаунт хостера для синхронизации VPS и платежей"
      emptyAction={
        <Button onClick={openCreate}>
          <PlusIcon data-icon="inline-start" />
          Добавить аккаунт
        </Button>
      }
      sheet={
        snapshot ? (
          <ProviderAccountEditSheet
            account={selected}
            estimate={selected && estimates?.get(selected.id)}
            calculatedAt={balances.dataUpdatedAt ? new Date(balances.dataUpdatedAt) : today}
            open={open}
            onOpenChange={setOpen}
            defaultValues={formDefaults}
            providers={snapshot.providers}
            onSubmit={(values) => saveMut.mutate(values)}
            submitting={saveMut.isPending}
            onBalanceRefreshed={() => void queryClient.invalidateQueries({ queryKey: ['snapshot'] })}
          />
        ) : null
      }
    >
      {(data) => (
        <div className="flex min-w-0 flex-col gap-3">
          {health ? <HealthModeBanner health={health} exitTo="/accounts" /> : null}
          <ResourcePage
            toolbarExtra={
              <AccountFiltersToolbar
                filters={filters}
                onChange={setFilters}
                providers={data.providers}
                counts={counts}
                shownCount={filteredAccounts.length}
                totalCount={data.providerAccounts.length}
              />
            }
            className="hosting-list accounts-grid"
            columnVisibility={visibility}
            onColumnVisibilityChange={setVisibility}
            columns={columnDefFromDataGrid(columns)}
            data={filteredAccounts}
            getRowId={(a) => a.id}
            emptyTitle={health || hasActiveAccountFilters(filters) ? 'Нет аккаунтов с этими фильтрами' : 'Нет записей'}
            emptyDescription={
              health || hasActiveAccountFilters(filters)
                ? 'Измените фильтры или сбросьте их'
                : undefined
            }
            emptyAction={
              health || hasActiveAccountFilters(filters) ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    setFilters(buildDefaultAccountFilters())
                    if (health) {
                      void navigate({ to: '/accounts', search: {} })
                    }
                  }}
                >
                  {health ? 'Выйти из режима и сбросить фильтры' : 'Сбросить фильтры'}
                </Button>
              ) : undefined
            }
          />
        </div>
      )}
    </CrudListPage>
  )
}
