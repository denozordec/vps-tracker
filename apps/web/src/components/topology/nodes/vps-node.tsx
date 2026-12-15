import { memo, useMemo } from 'react'
import { type NodeProps } from '@xyflow/react'
import { ServerIcon } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { cn } from '@cfdm/ui/lib/utils'
import { Badge } from '@/components/reui/badge'
import { CountryFlag } from '@/components/country-flag'
import { StatusBadge } from '@/components/status-badge'
import { snapshotQueryOptions } from '@/queries/snapshot'
import { vpsStatusLabel } from '@/lib/format'
import { vpsHealth } from '@/lib/vps-details'
import { IconTile } from '@/components/reui/icon-tile'
import type { Vps } from '@/types/entities'
import { aggregateCfdmServices, servicesForVps } from '../cfdm-services'
import { type VpsNodeData, vpsSpecsLine } from '../types'
import { NodeSideHandles } from './node-side-handles'

function formatRate(vps: Vps): string | null {
  if (vps.tariffType === 'monthly' && vps.monthlyRate != null) {
    return `${vps.monthlyRate} ${vps.currency}/мес`
  }
  if (vps.dailyRate != null) {
    return `${vps.dailyRate} ${vps.currency}/сут`
  }
  if (vps.monthlyRate != null) {
    return `${vps.monthlyRate} ${vps.currency}/мес`
  }
  return null
}

function VpsNodeComponent({ data, selected }: NodeProps & { data: VpsNodeData }) {
  const { data: snapshot } = useQuery(snapshotQueryOptions())
  const vps = snapshot?.vps?.find((v) => v.id === data.vpsId) as Vps | undefined
  const orphan = !vps
  const name = vps?.dns || vps?.ip || data.label || 'VPS'
  const rate = vps ? formatRate(vps) : null
  const health = vps ? vpsHealth(vps) : 'unknown'
  const location = [vps?.country, vps?.city, vps?.datacenter].filter(Boolean).join(' · ')
  const serviceChips = useMemo(
    () => servicesForVps(aggregateCfdmServices(snapshot?.vpsDomains ?? []), data.vpsId),
    [snapshot?.vpsDomains, data.vpsId],
  )

  return (
    <div
      className={cn(
        'relative flex w-[228px] flex-col gap-2 rounded-xl border bg-card p-2.5 shadow-sm',
        selected ? 'border-primary ring-2 ring-primary/20' : 'border-border',
        orphan && 'border-warning/60',
      )}
    >
      <NodeSideHandles />
      <div className="flex items-center gap-2">
        <IconTile size="sm" variant="frame">
          <ServerIcon className={health === 'down' ? 'text-destructive' : 'text-muted-foreground'} />
        </IconTile>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] font-semibold" title={name}>{name}</span>
            {vps ? (
              <span
                className={cn(
                  'size-1.5 shrink-0 rounded-full bg-muted-foreground',
                  vps.status === 'active' && health === 'up' && 'bg-success',
                  health === 'down' && 'bg-destructive',
                )}
                title={health === 'down' ? 'Недоступен' : vpsStatusLabel(vps.status)}
              />
            ) : <StatusBadge status="stale" label="Удалён" />}
          </div>
          <div className="truncate font-mono text-[11px] text-muted-foreground">
            {vps?.ip || 'VPS не найден в каталоге'}
          </div>
        </div>
        <CountryFlag country={vps?.country} />
      </div>
      {vps && (
        <div className="space-y-0.5 text-[11px]">
          <div>{vpsSpecsLine(vps)}</div>
          {location && <div className="truncate text-muted-foreground" title={location}>{location}</div>}
        </div>
      )}
      {(serviceChips.length > 0 || rate) && (
        <div className="flex flex-wrap items-center gap-1 border-t pt-1.5">
          {serviceChips.map(s => (
            <Badge key={s.serviceId} variant="secondary" size="xs">{s.name}</Badge>
          ))}
          {rate && <span className="ml-auto text-[11px] font-medium tabular-nums">{rate}</span>}
        </div>
      )}
    </div>
  )
}

export const VpsNode = memo(VpsNodeComponent)
