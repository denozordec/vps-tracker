import { memo } from 'react'
import { type NodeProps } from '@xyflow/react'
import { NetworkIcon } from 'lucide-react'
import { cn } from '@cfdm/ui/lib/utils'
import { Badge } from '@/components/reui/badge'
import { IconTile } from '@/components/reui/icon-tile'
import { lbModeBadgeVariant, lbModeLabel, type ServiceNodeData } from '../types'
import { NodeSideHandles } from './node-side-handles'

function ServiceNodeComponent({ data, selected }: NodeProps & { data: ServiceNodeData }) {
  return (
    <div
      className={cn(
        'relative w-[228px] rounded-xl border bg-card p-2.5 shadow-sm',
        selected ? 'border-primary ring-2 ring-primary/20' : 'border-border',
      )}
    >
      <NodeSideHandles />
      <div className="flex items-center gap-2" title="Нажмите, чтобы выделить серверы. Двойной щелчок открывает сервис.">
        <IconTile variant="soft" size="sm" className="text-info">
          <NetworkIcon />
        </IconTile>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold" title={data.label}>{data.label || 'Сервис'}</span>
            {data.lbMode ? (
              <Badge variant={lbModeBadgeVariant(data.lbMode)} size="xs">
                {lbModeLabel(data.lbMode)}
              </Badge>
            ) : null}
          </div>
          {data.fqdn ? (
            <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
              {data.fqdn}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}

export const ServiceNode = memo(ServiceNodeComponent)
