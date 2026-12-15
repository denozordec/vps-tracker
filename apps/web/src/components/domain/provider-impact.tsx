import { Link } from '@tanstack/react-router'
import { ActivityIcon, ChevronDownIcon, GlobeIcon, NetworkIcon, ServerIcon, UnplugIcon } from 'lucide-react'
import { Button } from '@cfdm/ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '@cfdm/ui/components/popover'
import { ToggleGroup, ToggleGroupItem } from '@cfdm/ui/components/toggle-group'
import { DataHint } from '@/components/data-hint'
import { dataGridCellStack } from '@/components/data-grid-cells'
import type { DataGridColumn } from '@/components/data-grid-types'
import { ResourcePage, columnDefFromDataGrid } from '@/components/reui-kit'
import { StatusBadge } from '@/components/status-badge'
import { vpsHealth } from '@/lib/vps-details'
import { outageImpact, type AffectedService, type ProviderSummary } from '@/lib/provider-impact'
import type { DataSnapshot, Vps } from '@/types/entities'

const health = { up: 'Доступен', down: 'Недоступен', unknown: 'Нет данных', disabled: 'Без мониторинга' }
const outcomes = { none: 'Нет доступных', unknown: 'Нужна проверка', up: 'Есть доступные' }
const modes = { round_robin: 'По очереди', weighted: 'По весу', failover: 'Резервирование' }

export function ProviderHealth({ provider: p }: { provider: ProviderSummary }) {
  if (!p.active.length) return <span className="text-muted-foreground">Нет активных</span>
  const summary = ['Доступны ' + p.up, 'Недоступны ' + p.down, 'Нет данных ' + p.unverified].join(' · ')
  return (
    <DataHint tip={summary}>
      <div className="provider-health" tabIndex={0} aria-label={summary}>
        <span className="text-xs tabular-nums">Доступно {p.up} из {p.active.length}</span>
        <span className="provider-meter" aria-hidden>
          {p.up > 0 && <span className="bg-success" style={{ flex: p.up }} />}
          {p.down > 0 && <span className="bg-destructive" style={{ flex: p.down }} />}
          {p.unverified > 0 && <span className="bg-muted-foreground/60" style={{ flex: p.unverified }} />}
        </span>
      </div>
    </DataHint>
  )
}

function NodeLink({ v, data }: { v: Vps; data: DataSnapshot }) {
  const name = data.providers.find(p => p.id === v.providerId)?.name
  const state = vpsHealth(v)
  return (
    <DataHint tip={[v.ip, v.purpose, v.city, health[state]].filter(Boolean).join(' · ')}>
      <Link to="/vps/$vpsId" params={{ vpsId: v.id }} className="group grid min-w-0 gap-0.5 rounded-sm">
        <span className="truncate font-medium group-hover:underline">{v.dns || v.ip || v.id}</span>
        <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
          <span className={'size-1.5 shrink-0 rounded-full ' +
            (state === 'down' ? 'bg-destructive' : state === 'up' ? 'bg-success' : 'bg-muted-foreground/60')} />
          <span className="sr-only">{health[state]}</span>{name || 'Без хостера'}
        </span>
      </Link>
    </DataHint>
  )
}

function Nodes({ nodes, data, label }: { nodes: Vps[]; data: DataSnapshot; label?: string }) {
  if (!nodes.length) return <span className="text-muted-foreground">—</span>
  if (!label && nodes.length === 1) return <NodeLink v={nodes[0]} data={data} />
  return (
    <Popover>
      <PopoverTrigger render={<Button type="button" size="sm" variant="outline" />}>
        {label || 'Серверы'} · {nodes.length} <ChevronDownIcon data-icon="inline-end" />
      </PopoverTrigger>
      <PopoverContent className="grid max-h-72 w-64 gap-3 overflow-y-auto p-3 text-[13px]">
        {nodes.map(v => <NodeLink key={v.id} v={v} data={data} />)}
      </PopoverContent>
    </Popover>
  )
}

const stateLabel = (r: AffectedService) => outcomes[r.state]
const modeLabel = (r: AffectedService) => r.lbMode ? modes[r.lbMode] : 'Не указан'
const columns = (data: DataSnapshot): DataGridColumn<AffectedService>[] => [
  {
    key: 'fqdn', header: 'Домен', size: 188, icon: GlobeIcon, enableHiding: false,
    cell: r => dataGridCellStack(r.fqdn, r.serviceName, 'gap-0.5'),
  },
  {
    key: 'state', header: 'После сбоя', size: 161, icon: ActivityIcon,
    sortValue: stateLabel,
    cell: r => (
      <DataHint tip={r.up ? 'Доступных VPS вне сценария · ' + r.up :
        r.unresolved ? 'Непроверенных привязок · ' + r.unresolved :
        r.state === 'unknown' ? 'Нет результатов мониторинга оставшихся VPS' :
        r.remaining.length ? 'Остальные VPS уже недоступны' : 'Все активные VPS домена у выбранных хостеров'}>
        <span tabIndex={0}>
          <StatusBadge status={r.state === 'none' ? 'down' : r.state === 'unknown' ? 'partial' : 'up'} label={stateLabel(r)} />
        </span>
      </DataHint>
    ),
  },
  { key: 'affected', header: 'Исключены', size: 170, icon: UnplugIcon,
    sortValue: r => r.affected.length, cell: r => <Nodes data={data} nodes={r.affected} /> },
  { key: 'remaining', header: 'Остаются', size: 170, icon: ServerIcon,
    sortValue: r => r.up, cell: r => <Nodes data={data} nodes={r.remaining} /> },
  { key: 'mode', header: 'Балансировка', size: 144, icon: NetworkIcon, sortValue: modeLabel, cell: modeLabel },
]

export function ProviderImpact({ data, providers, ids, onChange }: {
  data: DataSnapshot
  providers: ProviderSummary[]
  ids: string[]
  onChange: (next: string[]) => void
}) {
  const { rows, affected, unbound } = outageImpact(data, ids)
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-label="Сценарий сбоя">
      <div className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Какие хостеры недоступны?</h3>
          <span className="text-xs text-muted-foreground">Моделирование по привязкам CFDM и последним проверкам VPS</span>
        </div>
        <ToggleGroup multiple spacing={2} variant="outline" size="sm" value={ids} onValueChange={onChange}
          className="flex w-full flex-wrap justify-start" aria-label="Недоступные хостеры">
          {providers.map(p => (
            <ToggleGroupItem key={p.id} value={p.id} disabled={!p.active.length}
              className="gap-2 data-pressed:border-primary/50 data-pressed:bg-accent">
              <span className={'size-1.5 rounded-full ' + (ids.includes(p.id) ? 'bg-destructive' : 'bg-muted-foreground/50')} />
              {p.name} <span className="font-mono text-xs text-muted-foreground">{p.active.length}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="flex min-h-7 flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground" aria-live="polite">
          <span>Исключено VPS <b className="text-foreground">{affected.length}</b></span>
          <span>Затронуто доменов <b className="text-foreground">{rows.length}</b></span>
          {unbound.length > 0 && <Nodes nodes={unbound} data={data} label="Без привязки к домену" />}
        </div>
      </div>
      <ResourcePage<AffectedService>
        key={JSON.stringify(ids)}
        columns={columnDefFromDataGrid(columns(data))}
        data={rows}
        getRowId={r => r.id}
        inventory={{
          placeholder: 'Домен, сервис, IP или сервер…',
          search: r => [r.fqdn, r.serviceName, ...[...r.remaining, ...r.affected].flatMap(v => [v.dns, v.ip, v.project])],
          segments: [
            { label: 'Нет связи', test: r => r.state === 'none' },
            { label: 'Проверить', test: r => r.state === 'unknown' },
            { label: 'Доступны', test: r => r.state === 'up' },
          ],
          facets: [
            { label: 'Сервис', value: r => r.serviceName },
            { label: 'Балансировка', value: modeLabel },
          ],
        }}
        emptyTitle={ids.length ? 'Нет связанных доменов' : 'Выберите хотя бы одного хостера'}
        emptyDescription="В расчёте участвуют только активные VPS с подтверждённой привязкой к домену."
      />
      <p className="text-xs leading-relaxed text-muted-foreground">
        Расчёт не меняет DNS и не отключает серверы. Доступность VPS не гарантирует, что приложение выдержит сбой.
      </p>
    </section>
  )
}
