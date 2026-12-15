import type { ReactElement, ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@cfdm/ui/components/tooltip'

export function DataHint({ tip, children }: { tip?: ReactNode; children: ReactElement }) {
  if (!tip) return children
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side="top" sideOffset={7}>{tip}</TooltipContent>
    </Tooltip>
  )
}
