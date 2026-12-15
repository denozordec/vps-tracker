import { AUDIT_FIELD_LABELS, formatDiffValue, diffFieldEntries } from '@/components/domain/audit-labels'

interface AuditDiffProps {
  diff: Record<string, unknown> | null | undefined
  className?: string
}

/** Поля diff как список ключ → значение (не raw JSON). */
export function AuditDiff({ diff, className }: AuditDiffProps) {
  const entries = diffFieldEntries(diff)
  if (entries.length === 0) {
    return <p className="text-muted-foreground text-xs">Нет деталей изменений</p>
  }

  return (
    <dl className={className ?? 'grid grid-cols-1 gap-2.5 sm:grid-cols-2'}>
      {entries.map(([key, value]) => (
        <div key={key} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground [overflow-wrap:anywhere]" title={key}>
            {AUDIT_FIELD_LABELS[key] ?? key}
          </dt>
          <dd className="min-w-0 text-[13px] font-medium text-foreground [overflow-wrap:anywhere]">
            {formatDiffValue(value)}
          </dd>
        </div>
      ))}
    </dl>
  )
}
