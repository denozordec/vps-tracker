import type { ReactNode } from 'react'
import { cn } from '@cfdm/ui/lib/utils'

interface InlineStat {
  label: string
  value: ReactNode
  tone?: 'warning' | 'destructive' | 'success'
}

export function InlineStats({ items, className }: { items: InlineStat[]; className?: string }) {
  return (
    <dl className={cn('inline-stats flex min-w-0 flex-wrap items-baseline gap-x-5 gap-y-1.5 text-[13px]', className)}>
      {items.map(({ label, value, tone }) => (
        <div key={label} className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className={cn(
            'font-medium text-foreground tabular-nums',
            tone === 'warning' && 'text-warning-foreground dark:text-warning',
            tone === 'destructive' && 'text-destructive',
            tone === 'success' && 'text-success-foreground dark:text-success',
          )}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  )
}
