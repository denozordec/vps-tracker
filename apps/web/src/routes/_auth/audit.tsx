import { useMemo } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { ActivityIcon, HistoryIcon, UserRoundIcon, BoxIcon } from 'lucide-react'
import { z } from 'zod'

import { api } from '@/lib/api-client'
import { useSpaceId } from '@/lib/space'
import { inventoryQueryOptions } from '@/queries/snapshot'
import { PageShell } from '@/components/page-shell'
import { PageHeader } from '@/components/page-header'
import { SectionHeading } from '@/components/section-heading'
import { dataGridCellStack } from '@/components/data-grid-cells'
import { QueryState } from '@/components/query-state'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import type { DataGridColumn } from '@/components/data-grid-types'
import { AuditObject, AuditTimeline, type AuditRow } from '@/components/domain/audit-timeline'
import { AuditViewToggle, type AuditViewMode } from '@/components/domain/audit-view-toggle'
import {
  ACTION_LABELS,
  auditActionBadgeVariant,
  auditActionLabel,
  auditEntityLabel,
  auditEntityTitle,
  diffPreview,
  type AuditEntityLookup,
} from '@/components/domain/audit-labels'
import { Button } from '@cfdm/ui/components/button'
import { Badge } from '@/components/reui/badge'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { TableSkeleton } from '@/components/skeletons'
import '@/styles/operations.css'

const auditSearchSchema = z.object({
  view: z.enum(['timeline', 'table']).optional(),
  action: z.enum(['all', 'create', 'update', 'delete']).optional(),
})

type AuditActionFilter = 'all' | 'create' | 'update' | 'delete'

const ACTION_FILTERS: { value: AuditActionFilter; label: string }[] = [
  { value: 'all', label: 'Все' },
  { value: 'create', label: ACTION_LABELS.create },
  { value: 'update', label: ACTION_LABELS.update },
  { value: 'delete', label: ACTION_LABELS.delete },
]

export const Route = createFileRoute('/_auth/audit')({
  validateSearch: (search) => auditSearchSchema.parse(search),
  component: AuditPage,
})

function AuditPage() {
  const navigate = useNavigate({ from: Route.fullPath })
  const search = Route.useSearch()
  const view: AuditViewMode = search.view === 'table' ? 'table' : 'timeline'
  const actionFilter: AuditActionFilter = search.action ?? 'all'

  const { spaceId } = useSpaceId()
  const options = inventoryQueryOptions(spaceId)
  const inventory = useQuery(options)
  const audit = useQuery({
    queryKey: [...options.queryKey, 'audit'],
    queryFn: () => api.fetchAuditLog(200, spaceId),
    refetchInterval: 30_000,
  })
  const error = inventory.error ?? audit.error
  const snapshot = inventory.data
  const data = snapshot && !error ? audit.data : undefined

  const entityLookup = useMemo<AuditEntityLookup>(() => {
    const vps = new Map(
      (snapshot?.vps ?? []).map((v) => [v.id, { dns: v.dns, ip: v.ip }] as const),
    )
    const provider = new Map(
      (snapshot?.providers ?? []).map((p) => [p.id, { name: p.name }] as const),
    )
    const providerAccount = new Map(
      (snapshot?.providerAccounts ?? []).map((a) => [a.id, { name: a.name }] as const),
    )
    const serverProject = new Map(
      (snapshot?.serverProjects ?? []).map((p) => [p.id, { name: p.name }] as const),
    )
    return { vps, provider, providerAccount, serverProject }
  }, [snapshot])

  const filtered = useMemo(() => {
    const rows = data ?? []
    if (actionFilter === 'all') return rows
    return rows.filter((r) => r.action === actionFilter)
  }, [actionFilter, data])

  const actionCounts = useMemo(() => {
    const rows = data ?? []
    const counts: Record<AuditActionFilter, number> = {
      all: rows.length,
      create: 0,
      update: 0,
      delete: 0,
    }
    for (const r of rows) {
      if (r.action === 'create' || r.action === 'update' || r.action === 'delete') {
        counts[r.action] += 1
      }
    }
    return counts
  }, [data])

  const setView = (next: AuditViewMode) => {
    void navigate({
      search: (prev) => ({
        ...prev,
        view: next === 'timeline' ? undefined : next,
      }),
    })
  }

  const setActionFilter = (next: string) => {
    if (next !== 'all' && next !== 'create' && next !== 'update' && next !== 'delete') return
    void navigate({
      search: (prev) => ({
        ...prev,
        action: next === 'all' ? undefined : next,
      }),
    })
  }

  const objectTitle = (r: AuditRow) => auditEntityTitle(r.entity, r.entityId, r.diff, entityLookup)
  const actor = (r: AuditRow) => r.actorUserId?.trim() || 'система'
  const columns: DataGridColumn<AuditRow>[] = [
    {
      key: 'entityId', header: 'Объект', icon: BoxIcon, size: 193,
      enableHiding: false,
      sortValue: objectTitle,
      cell: r => (
        <div className="min-w-0">
          <AuditObject row={r} lookup={entityLookup} />
          <span className="text-xs text-muted-foreground">{auditEntityLabel(r.entity)}</span>
        </div>
      ),
    },
    {
      key: 'action', header: 'Действие', icon: ActivityIcon, size: 113,
      sortValue: r => auditActionLabel(r.action),
      cell: r => <Badge variant={auditActionBadgeVariant(r.action)} radius="full">
        {auditActionLabel(r.action)}
      </Badge>,
    },
    {
      key: 'createdAt', header: 'Время', icon: HistoryIcon, size: 124,
      sortValue: r => r.createdAt,
      cell: r => {
        const date = new Date(r.createdAt)
        return dataGridCellStack(date.toLocaleTimeString('ru-RU'), date.toLocaleDateString('ru-RU'), 'gap-0.5 tabular-nums')
      },
    },
    {
      key: 'actor', header: 'Автор', icon: UserRoundIcon, size: 121,
      sortValue: actor,
      cell: r => <span className="text-muted-foreground">{actor(r)}</span>,
    },
    {
      key: 'diff', header: 'Изменения', size: 260,
      cell: r => <span className="text-muted-foreground" title={diffPreview(r.diff, 8)}>{diffPreview(r.diff)}</span>,
    },
  ]

  const actionTabs = (
    <CountedLineTabs
      className="table-status"
      listClassName="list-status-tabs"
      tabs={ACTION_FILTERS.map((option) => ({
        id: option.value,
        label: option.label,
        count: actionCounts[option.value],
      }))}
      value={actionFilter}
      onValueChange={setActionFilter}
    />
  )

  return (
    <PageShell>
      <PageHeader
        title="Журнал изменений"
        description="История ручных правок через API"
        actions={<AuditViewToggle view={view} onViewChange={setView} />}
      />

      <SectionHeading kind="audit" title="Журнал изменений" meta={data && <>
        <span>Событий <b>{actionCounts.all}</b></span>
        {actionFilter !== 'all' && view === 'timeline' && <span>Показано <b>{filtered.length}</b></span>}
        <span>История ручных правок через API</span>
      </>} />

      {(view !== 'table' || !filtered.length) && actionTabs}

      <QueryState
        data={data}
        isLoading={inventory.isLoading || audit.isLoading}
        isError={Boolean(error)}
        error={error}
        onRetry={() => Promise.all([inventory.refetch(), audit.refetch()])}
        skeleton={<TableSkeleton />}
        empty={!data?.length}
        emptyTitle="Записей нет"
        emptyDescription="Здесь появится история создания, изменения и удаления записей"
      >
        {() => {
          if (filtered.length === 0) {
            return (
              <div className="text-muted-foreground flex flex-col items-center gap-2 py-12 text-center text-sm">
                <p>Нет записей для фильтра «{ACTION_LABELS[actionFilter] ?? actionFilter}»</p>
                <Button type="button" variant="outline" size="sm" onClick={() => setActionFilter('all')}>
                  Сбросить фильтр
                </Button>
              </div>
            )
          }

          if (view === 'table') {
            return (
              <ResourcePage<AuditRow>
                inventory={{
                  tabs: actionTabs,
                  placeholder: 'Объект, автор, изменения…',
                  search: r => [
                    objectTitle(r), r.entityId, auditEntityLabel(r.entity), auditActionLabel(r.action),
                    actor(r), diffPreview(r.diff, Infinity), new Date(r.createdAt).toLocaleString('ru-RU'),
                  ],
                  facets: [
                    { label: 'Тип объекта', value: r => auditEntityLabel(r.entity) },
                    { label: 'Автор', value: actor },
                  ],
                }}
                className="ops-list"
                columns={columnDefFromDataGrid(columns)}
                data={filtered}
                getRowId={(r) => r.id}
                pageSize={25}
              />
            )
          }

          return <AuditTimeline rows={filtered} entityLookup={entityLookup} />
        }}
      </QueryState>
    </PageShell>
  )
}
