import type { ReactNode } from 'react'

import { DataHint } from './data-hint'
import { cn } from '@cfdm/ui/lib/utils'

interface TruncatedTextProps {
  children: ReactNode
  className?: string
  as?: 'span' | 'p' | 'div'
  /** Явный текст подсказки, если children — не строка. */
  tooltip?: string
}

export function TruncatedText({ children, className, as: Tag = 'span', tooltip }: TruncatedTextProps) {
  const tip =
    tooltip ??
    (typeof children === 'string' || typeof children === 'number' ? String(children) : null)

  return <DataHint tip={tip}><Tag className={cn('truncate', className)}>{children}</Tag></DataHint>
}
