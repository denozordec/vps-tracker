import { useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import {
  CalendarDaysIcon,
  ChevronRightIcon,
  HistoryIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  UserRoundIcon,
} from 'lucide-react'

import { Badge } from '@/components/reui/badge'
import { Frame, FrameHeader, FramePanel, FrameTitle } from '@/components/reui/frame'
import {
  Timeline,
  TimelineHeader,
  TimelineIndicator,
  TimelineItem,
  TimelineSeparator,
  TimelineTitle,
} from '@/components/reui/timeline'
import { AuditDiff } from '@/components/domain/audit-diff'
import {
  auditActionBadgeVariant,
  auditActionLabel,
  auditEntityLabel,
  auditEntityTitle,
  diffFieldEntries,
  type AuditEntityLookup,
} from '@/components/domain/audit-labels'
import { localDateKey } from '@/lib/format'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@cfdm/ui/components/collapsible'

export interface AuditRow {
  id: string
  entity: string
  entityId: string
  action: string
  diff: Record<string, unknown> | null
  actorUserId?: string | null
  createdAt: string
}

interface AuditTimelineProps {
  rows: AuditRow[]
  entityLookup?: AuditEntityLookup
}

function actionIcon(action: string) {
  if (action === 'create') return <PlusIcon aria-hidden />
  if (action === 'delete') return <Trash2Icon aria-hidden />
  if (action === 'update') return <PencilIcon aria-hidden />
  return <HistoryIcon aria-hidden />
}

function dayLabel(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString('ru-RU', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
}

function timeLabel(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function AuditObject({ row, lookup }: { row: AuditRow; lookup?: AuditEntityLookup }) {
  const title = auditEntityTitle(row.entity, row.entityId, row.diff, lookup)
  return row.entity === 'vps' && lookup?.vps?.has(row.entityId) ? (
    <Link to="/vps/$vpsId" params={{ vpsId: row.entityId }}
      className="block truncate font-semibold hover:underline" title={row.entityId}>
      {title}
    </Link>
  ) : (
    <span className="block truncate font-semibold" title={row.entityId}>{title}</span>
  )
}

function EventRow({ row, step, defaultOpen, entityLookup }: {
  row: AuditRow
  step: number
  defaultOpen: boolean
  entityLookup?: AuditEntityLookup
}) {
  const fieldCount = diffFieldEntries(row.diff).length
  const actor = row.actorUserId?.trim() || 'система'
  const action = auditActionLabel(row.action)
  const entity = auditEntityLabel(row.entity)

  return (
    <TimelineItem step={step}>
      <TimelineIndicator className="flex items-center justify-center bg-card text-muted-foreground [&_svg]:size-3">
        {actionIcon(row.action)}
      </TimelineIndicator>
      <TimelineSeparator />
      <Collapsible defaultOpen={defaultOpen} className="group/event">
        <TimelineHeader className="audit-event">
          <div className="min-w-0">
            <TimelineTitle className="text-[13px] leading-snug"><AuditObject row={row} lookup={entityLookup} /></TimelineTitle>
            <span className="text-xs text-muted-foreground">{entity}</span>
          </div>
          <Badge radius="full" variant={auditActionBadgeVariant(row.action)}>{action}</Badge>
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
            <UserRoundIcon className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate" title={actor}>{actor}</span>
          </span>
          <time className="tabular-nums text-muted-foreground" dateTime={row.createdAt}
            title={new Date(row.createdAt).toLocaleString('ru-RU')}>{timeLabel(row.createdAt)}</time>
          <CollapsibleTrigger type="button" className="flex items-center justify-end gap-2 rounded-md p-1.5 hover:bg-muted"
            aria-label={`Детали изменений · ${entity} · ${row.entityId} · Полей ${fieldCount}`}>
            <span className="text-xs text-muted-foreground"><span className="audit-field-label">Поля </span><b className="font-medium text-foreground">{fieldCount}</b></span>
            <ChevronRightIcon className="size-4 text-muted-foreground group-data-open/event:rotate-90" aria-hidden />
          </CollapsibleTrigger>
        </TimelineHeader>
        <CollapsibleContent>
          <div className="mt-2 flex flex-wrap gap-x-8 gap-y-2 rounded-lg bg-muted/50 px-3 py-2">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-xs text-muted-foreground">ID объекта</span>
              <span className="break-all font-mono text-xs">{row.entityId}</span>
            </div>
            <AuditDiff diff={row.diff} className="flex min-w-0 flex-wrap gap-x-8 gap-y-2" />
          </div>
        </CollapsibleContent>
      </Collapsible>
    </TimelineItem>
  )
}

/** Day-grouped audit timeline — DNA solution-users-6. */
export function AuditTimeline({ rows, entityLookup }: AuditTimelineProps) {
  const days = useMemo(() => {
    const map = new Map<string, { key: string; label: string; events: AuditRow[] }>()
    for (const row of rows) {
      const date = new Date(row.createdAt)
      const key = Number.isFinite(date.getTime()) ? localDateKey(date) : row.createdAt
      const existing = map.get(key)
      if (existing) {
        existing.events.push(row)
      } else {
        map.set(key, { key, label: dayLabel(row.createdAt), events: [row] })
      }
    }
    return Array.from(map.values())
  }, [rows])

  return (
    <div className="flex flex-col gap-4">
      {days.map((day, dayIndex) => (
        <Frame key={day.key} dense spacing="sm">
          <FrameHeader className="flex-row items-center gap-2">
            <CalendarDaysIcon aria-hidden className="size-4 text-muted-foreground" />
            <FrameTitle className="first-letter:uppercase">{day.label}</FrameTitle>
            <Badge variant="outline" radius="full">{day.events.length}</Badge>
          </FrameHeader>
          <FramePanel>
            <Timeline defaultValue={0} className="audit-stream">
              {day.events.map((row, i) => (
                <EventRow key={row.id} row={row} step={i + 1}
                  defaultOpen={dayIndex === 0 && i < 2} entityLookup={entityLookup} />
              ))}
            </Timeline>
          </FramePanel>
        </Frame>
      ))}
    </div>
  )
}
