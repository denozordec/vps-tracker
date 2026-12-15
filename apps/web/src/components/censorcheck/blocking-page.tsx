import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { SectionHeading } from '@/components/section-heading'
import { historyPeriod, ProbeCommands, ProbeIdentity, useProbeTable } from '@/components/censorcheck/probe-layout'

import { PageShell } from '@/components/page-shell'
import { PageHeader } from '@/components/page-header'
import { ChartNoAxesColumnIcon, ClockIcon, ListFilterIcon, ServerIcon } from 'lucide-react'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { QueryState } from '@/components/query-state'
import { TableSkeleton } from '@/components/skeletons'
import { useSpaceId } from '@/lib/space'
import {
  censorcheckCurrentQueryOptions,
  censorcheckHistoryQueryOptions,
} from '@/queries/censorcheck'
import { StatusBadge } from '@/components/status-badge'
import { Badge } from '@/components/reui/badge'
import type { DataGridColumn } from '@/components/data-grid-types'
import { BlockingServiceGrid, BlockingVpsGrid } from './blocking-grid'
import { BlockingSnapshotScrubber } from './blocking-snapshot-scrubber'
import {
  collectSnapshotTicks,
  latestRunsAsOf,
  mergeCensorcheckRuns,
  resolveSnapshotIndex,
} from './blocking-snapshots'
import { CheckRunSheet } from './check-run-sheet'
import { filterCensorcheckRuns, serviceMatrixRows } from './blocking-filters'
import {
  CENSORCHECK_STATUS_LABELS,
  formatCheckedAt,
  runHosterLabel,
  runSearchText,
  type CensorcheckRunDto,
} from './types'

type TabId = 'current' | 'history'

const historyColumns: DataGridColumn<CensorcheckRunDto>[] = [
  {
    key: 'vps',
    header: 'VPS / IP',
    icon: ServerIcon,
    enableHiding: false,
    headerClassName: 'probe-identity',
    className: 'probe-identity',
    sortValue: row => row.vps?.dns || row.probePublicIp,
    size: 240,
    enablePinning: true,
    cell: row => <ProbeIdentity run={row} />,
  },
  {
    key: 'status',
    header: 'Статус',
    icon: ListFilterIcon,
    sortValue: row => CENSORCHECK_STATUS_LABELS[row.status] ?? row.status,
    cell: (row) => (
      <StatusBadge status={row.status} label={CENSORCHECK_STATUS_LABELS[row.status] ?? row.status} />
    ),
  },
  {
    key: 'summary',
    icon: ChartNoAxesColumnIcon,
    header: 'Блокировок / всего',
    sortValue: (row) => row.summary.blocked,
    sortingFn: 'basic',
    cell: ({ summary: { blocked, total } }) => blocked > 0
      ? <Badge variant="destructive-light" radius="full">{blocked} / {total}</Badge>
      : <span className="text-muted-foreground">{total ? `0 / ${total}` : '—'}</span>,
  },
  {
    key: 'createdAt',
    header: 'Проверено',
    icon: ClockIcon,
    className: 'text-muted-foreground whitespace-nowrap',
    sortValue: (row) => row.createdAt,
    cell: (row) => formatCheckedAt(row.createdAt),
  },
]

export function BlockingPage() {
  const { spaceId } = useSpaceId()
  const [tab, setTab] = useState<TabId>('current')
  const [selected, setSelected] = useState<CensorcheckRunDto | null>(null)
  const [snapshotIndex, setSnapshotIndex] = useState<number | null>(null)

  const currentQuery = useQuery(censorcheckCurrentQueryOptions(spaceId))
  const historyQuery = useQuery(censorcheckHistoryQueryOptions({ limit: 200 }, spaceId))

  const allRuns = useMemo(
    () => mergeCensorcheckRuns(currentQuery.data?.items ?? [], historyQuery.data?.items ?? []),
    [currentQuery.data?.items, historyQuery.data?.items],
  )
  const ticks = useMemo(
    () =>
      collectSnapshotTicks(allRuns, (run) => {
        const s = run.summary
        if (s.blocked > 0) return 'er'
        return s.denied + s.timeout + s.error > 0 ? 'wn' : 'ok'
      }),
    [allRuns],
  )
  const resolvedIndex = resolveSnapshotIndex(ticks.length, snapshotIndex)
  const snapshotRuns = useMemo(() => {
    const asOf = ticks[resolvedIndex]?.asOf
    if (!asOf) return currentQuery.data?.items ?? []
    return latestRunsAsOf(allRuns, asOf)
  }, [allRuns, currentQuery.data?.items, resolvedIndex, ticks])
  const copyLauncher = <ProbeCommands kind="censorcheck" />
  const { group, filtered, serviceGroups, serviceKeys, gridProps } = useProbeTable(
    snapshotRuns, filterCensorcheckRuns, serviceMatrixRows, CENSORCHECK_STATUS_LABELS, 'IP, DNS, хостер, сервис…', copyLauncher,
  )

  const matched = filtered.filter((row) => row.matchedVpsId).length
  const blocked = filtered.reduce((sum, row) => sum + row.summary.blocked, 0)

  return (
    <PageShell className="probe-page">
      <PageHeader
        title="Статус блокировок"
        description="Проверки DPI и геоблокировок с VPS или MikroTik 7.22+."
        actions={copyLauncher}
      />
      <SectionHeading
        kind="blocking"
        title="Доступность сервисов"
        meta={tab === 'history' ? historyPeriod(historyQuery.data?.items) : (
          currentQuery.isSuccess && (
            <>
              <span>Пробы <b>{filtered.length}</b></span>
              <span>Известные VPS <b>{matched}</b></span>
              <span>Неизвестные VPS <b>{filtered.length - matched}</b></span>
              <span data-health={blocked ? 'down' : undefined}>Блокировки <b>{blocked}</b></span>
            </>
          )
        )}
      />
      <CountedLineTabs
        tabs={[
          { id: 'current', label: 'Текущие', count: currentQuery.data?.items.length },
          { id: 'history', label: 'История', count: historyQuery.data?.items.length },
        ]}
        value={tab}
        onValueChange={(value) => setTab(value as TabId)}
      />

      {tab === 'current' ? (
        <div className="flex min-w-0 w-full flex-col gap-4">
          <BlockingSnapshotScrubber
            ticks={ticks}
            index={resolvedIndex}
            onIndexChange={setSnapshotIndex}
            issueLabel="с ограничениями"
          />
          <QueryState
            data={filtered}
            isLoading={currentQuery.isLoading}
            isError={currentQuery.isError}
            error={currentQuery.error}
            onRetry={() => void currentQuery.refetch()}
            skeleton={<TableSkeleton />}
          >
            {(rows) => group === 'vps' ? (
              <BlockingVpsGrid
                runs={rows}
                serviceKeys={serviceKeys}
                onRowClick={setSelected}
                {...gridProps}
              />
            ) : (
              <BlockingServiceGrid
                groups={serviceGroups}
                runs={rows}
                onProbeClick={setSelected}
                {...gridProps}
              />
            )}
          </QueryState>
        </div>
      ) : (
        <ResourcePage
          title="История проверок"
          description="Все сохранённые прогоны censorcheck."
          hideHeader
          className="probe-history"
          inventory={{
            placeholder: 'IP, DNS, хостер, дата…',
            search: row => [runSearchText(row), formatCheckedAt(row.createdAt), CENSORCHECK_STATUS_LABELS[row.status]],
            segments: [
              { label: 'С блокировками', test: row => row.summary.blocked > 0 },
              { label: 'Частичные', test: row => row.status === 'partial' },
            ],
            facets: [
              { label: 'Хостер', value: row => runHosterLabel(row) || 'Неизвестный хостер' },
              { label: 'Страна VPS', value: row => row.vps?.country || 'Не указана' },
              { label: 'Статус', value: row => CENSORCHECK_STATUS_LABELS[row.status] ?? row.status },
              { label: 'Привязка', value: row => row.matchedVpsId ? 'Известный VPS' : 'Неизвестный VPS' },
            ],
          }}
          initialSorting={[{ id: 'createdAt', desc: true }]}
          tableWidth="auto"
          pinLeftColumnIds={['vps']}
          horizontalScroll
          columns={columnDefFromDataGrid(historyColumns)}
          data={historyQuery.data?.items ?? []}
          getRowId={(row) => row.id}
          isLoading={historyQuery.isLoading}
          isError={historyQuery.isError}
          error={historyQuery.error instanceof Error ? historyQuery.error : null}
          onRetry={() => void historyQuery.refetch()}
          onRowClick={setSelected}
          emptyState={{
            title: 'История пуста',
            description: 'Сохранённых проверок нет',
            action: copyLauncher,
          }}
        />
      )}

      <CheckRunSheet
        run={selected}
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
      />
    </PageShell>
  )
}
