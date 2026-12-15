import { createFileRoute, Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { ActivityIcon, HistoryIcon, UserRoundIcon, UsersIcon } from 'lucide-react'

import { snapshotQueryOptions } from '@/queries/snapshot'
import { CrudListPage } from '@/components/crud-list-page'
import { SectionHeading } from '@/components/section-heading'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import type { DataGridColumn } from '@/components/data-grid-types'
import { StatusBadge } from '@/components/status-badge'
import { dataGridCellStack, DataGridNameCell } from '@/components/data-grid-cells'
import { Button } from '@cfdm/ui/components/button'
import { formatSyncSummaryLine } from '@/lib/inventory-health'
import { formatRelativeSyncTime } from '@/lib/sync-format'

import type { SyncLogRow } from '@/types/entities'
import '@/styles/operations.css'

export const Route = createFileRoute('/_auth/sync-journal')({
  loader: ({ context: { queryClient } }) =>
    queryClient.ensureQueryData(snapshotQueryOptions()),
  component: SyncJournalPage,
})

const syncLabels = { ok: 'Успешно', error: 'Ошибка', running: 'Выполняется' }

function SyncJournalPage() {
  const { data: snapshot, isLoading, isError, error, refetch } = useQuery(snapshotQueryOptions())

  const runs = snapshot?.syncLog ?? []
  const accounts = new Map(snapshot?.providerAccounts.map(a => [a.id, a]))
  const providers = new Map(snapshot?.providers.map(p => [p.id, p.name]))
  const running = runs.filter(r => r.status === 'running').length
  const failed = runs.filter(r => r.status === 'error').length
  const accountName = (r: SyncLogRow) => accounts.get(r.accountId)?.name ?? r.accountId
  const hoster = (r: SyncLogRow) => {
    const account = accounts.get(r.accountId)
    return account && providers.get(account.providerId)
  }
  const summary = (r: SyncLogRow) => r.error || formatSyncSummaryLine(r.summary)
  const columns: DataGridColumn<SyncLogRow>[] = [
    {
      key: 'account', header: 'Аккаунт', size: 212, icon: UserRoundIcon,
      enableHiding: false,
      sortValue: accountName,
      cell: r => <DataGridNameCell icon={UserRoundIcon} title={accountName(r)} subtitle={hoster(r)} />,
    },
    {
      key: 'status', header: 'Статус', size: 133, icon: ActivityIcon,
      sortValue: r => syncLabels[r.status],
      cell: r => <StatusBadge status={r.status} label={syncLabels[r.status]} />,
    },
    {
      key: 'started', header: 'Запуск', size: 190, icon: HistoryIcon,
      sortValue: r => r.startedAt ?? '',
      cell: r => dataGridCellStack(
        r.startedAt ? new Date(r.startedAt).toLocaleString('ru-RU') : '—',
        r.finishedAt ? `Завершён ${formatRelativeSyncTime(r.finishedAt)}` : undefined,
        'gap-0.5 tabular-nums',
      ),
    },
    {
      key: 'summary', header: 'Итог', size: 270,
      cell: r => <span className={r.status === 'error' ? 'font-medium' : 'text-muted-foreground'}>
        {summary(r) || '—'}
      </span>,
    },
  ]

  return (
    <CrudListPage
      title="Синхронизация"
      description="История синхронизаций BILLmanager по аккаунтам"
      heading={
        <SectionHeading kind="sync-journal" title="Журнал синхронизации" meta={snapshot && <>
          <span>Запусков <b>{runs.length}</b></span>
          <span data-health="up">Успешно <b>{runs.filter(r => r.status === 'ok').length}</b></span>
          <span data-health={failed ? 'down' : undefined}>Ошибок <b>{failed}</b></span>
          {running > 0 && <span>В работе <b>{running}</b></span>}
        </>} />
      }
      actions={
        <Button variant="outline" size="sm" render={<Link to="/accounts" />}>
          <UsersIcon data-icon="inline-start" /><span className="action-label">Управление аккаунтами</span>
        </Button>
      }
      data={snapshot}
      isLoading={isLoading}
      isError={isError}
      error={error}
      onRetry={() => refetch()}
      empty={!snapshot?.syncLog?.length}
      emptyTitle="Запусков пока нет"
      emptyDescription="Запустите синхронизацию на странице аккаунтов"
      emptyAction={
        <Button variant="link" render={<Link to="/accounts" />}>
          Перейти к аккаунтам
        </Button>
      }
    >
      {(snap) => (
        <ResourcePage<SyncLogRow>
          className="ops-list"
          inventory={{
            placeholder: 'Аккаунт, хостер, итог…',
            search: r => [
              accountName(r), hoster(r), syncLabels[r.status], summary(r),
              r.startedAt && new Date(r.startedAt).toLocaleString('ru-RU'),
            ],
            segments: [
              { label: 'Ошибки', test: r => r.status === 'error' },
              { label: 'Успешные', test: r => r.status === 'ok' },
              { label: 'В работе', test: r => r.status === 'running' },
            ],
            facets: [
              { label: 'Хостер', value: r => hoster(r) ?? 'Неизвестный хостер' },
              { label: 'Аккаунт', value: accountName },
            ],
          }}
          columns={columnDefFromDataGrid(columns)}
          data={snap.syncLog ?? []}
          getRowId={(r) => r.id}
        />
      )}
    </CrudListPage>
  )
}
