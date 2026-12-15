import type { ComponentProps } from 'react'

import { cn } from '@cfdm/ui/lib/utils'

import { Badge } from '@/components/reui/badge'

type BadgeVariant = NonNullable<ComponentProps<typeof Badge>['variant']>

const STATUS_VARIANT: Record<string, BadgeVariant> = {
  active: 'success-light',
  ok: 'success-light',
  up: 'success-light',
  paid: 'success-light',
  available: 'success-light',
  complete: 'success-light',
  paused: 'invert-light',
  archived: 'outline',
  error: 'destructive-light',
  denied: 'destructive-light',
  blocked: 'destructive-light',
  server_error: 'destructive-light',
  down: 'destructive-light',
  running: 'info-light',
  overdue: 'warning-light',
  stale: 'warning-light',
  timeout: 'warning-light',
  rate_limit: 'warning-light',
  redirected: 'warning-light',
  partial: 'warning-light',
}

export function StatusBadge({
  status,
  label,
  size = 'default',
  className,
}: {
  status: string
  label?: string
  size?: NonNullable<ComponentProps<typeof Badge>['size']>
  className?: string
}) {
  const variant = STATUS_VARIANT[status] ?? 'outline'
  if (variant === 'success-light' || variant === 'outline' || variant === 'invert-light') {
    const healthy = variant === 'success-light'
    return (
      <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium', healthy ? 'text-foreground' : 'text-muted-foreground', className)}>
        {healthy && <span className="size-1.5 shrink-0 rounded-full bg-success" aria-hidden />}
        {label ?? status}
      </span>
    )
  }
  return (
    <Badge variant={variant} size={size} className={className}>
      {label ?? status}
    </Badge>
  )
}
