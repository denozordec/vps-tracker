import { useMemo, useState, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { CalendarClockIcon, ChevronDownIcon, CopyIcon, RouterIcon, TerminalIcon } from 'lucide-react'
import { FilterButton } from '@/components/inventory-filters'
import { COUNTRY_BY_CODE } from '@cfdm/shared/geo'
import { Button } from '@cfdm/ui/components/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@cfdm/ui/components/dropdown-menu'
import { CountedLineTabs } from '@/components/counted-line-tabs'
import { CountryFlag } from '@/components/country-flag'
import { ListFiltersBar } from '@/components/list-filters-bar'
import { Filters, type Filter, type FilterFieldConfig } from '@/components/reui/filters'
import { getActiveFilters } from '@/components/reui-kit/filter-utils'
import { copyText } from '@/lib/clipboard'
import { RU_FILTER_I18N } from '@/lib/filter-i18n'
import * as ipregion from '@/components/ipregion/types'
import * as censorcheck from './types'
import './probes.css'

export function ProbeCommands({ kind }: { kind: 'censorcheck' | 'ipregion' }) {
  const commands = kind === 'ipregion' ? ipregion : censorcheck
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" variant="outline" />}>
        <TerminalIcon /> <span className="action-label">Команды запуска</span> <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => void copyText(commands.LAUNCHER_CMD, 'Команда скопирована')}>
          <CopyIcon /> Linux · разовая проверка
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void copyText(commands.LAUNCHER_CMD_DAILY, 'Команда для ежедневного запуска скопирована')}>
          <CalendarClockIcon /> Linux · ежедневно
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => void copyText(commands.LAUNCHER_CMD_ROS, 'Команда MikroTik скопирована')}>
          <RouterIcon /> MikroTik · разовая проверка
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => void copyText(commands.LAUNCHER_CMD_ROS_DAILY, 'Команда MikroTik для ежедневного запуска скопирована')}>
          <CalendarClockIcon /> MikroTik · ежедневно
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const groupNames: Record<string, string> = {
  primary: 'База GeoIP', custom: 'Сервис', cdn: 'CDN', dpi: 'DPI', geoblock: 'Геоблокировка',
}

export function probeGroup(key: string) {
  return groupNames[key] ?? key
}

export type ProbeGridProps = {
  toolbar: ReactNode
  emptyTitle: string
  emptyAction: ReactNode
}

type Service = { serviceKey: string; serviceLabel: string; probes: { runId: string; status: string }[] }

export function useProbeTable<Run extends { id: string }, Row extends Service>(
  runs: Run[],
  filterRuns: (runs: Run[], filters: Filter[]) => Run[],
  serviceRows: (runs: Run[]) => Row[],
  statuses: Record<string, string>,
  placeholder: string,
  emptyAction?: ReactNode,
) {
  const [group, setGroup] = useState('vps')
  const [filters, setFilters] = useState<Filter[]>([])
  const [search, setSearch] = useState('')
  const terms = useMemo(() => search.toLowerCase().split(/\s+/).filter(Boolean), [search])
  const candidates = useMemo(() => filterRuns(runs, [
    ...filters, ...terms.map((token, i) => ({ id: 'q' + i, field: 'q', operator: 'contains', values: [token] })),
  ]), [runs, filterRuns, filters, terms])
  const { filtered, serviceGroups } = useMemo(() => {
    if (!candidates.length) return { filtered: candidates, serviceGroups: [] }
    const groups = serviceRows(candidates)
    const active = getActiveFilters(filters)
    const status = active.find(f => f.field === 'status')
    const service = String(active.find(f => f.field === 'service')?.values[0] ?? '').trim().toLowerCase()
    const name = (row: Row) => `${row.serviceKey} ${row.serviceLabel}`.toLowerCase()
    const names = terms.filter(token => !COUNTRY_BY_CODE[token.toUpperCase()] && groups.some(row => name(row).includes(token)))
    if (service) names.push(service)
    if (!status && !names.length) return { filtered: candidates, serviceGroups: groups }
    const matchingIds = new Set<string>()
    const serviceGroups = groups.filter(row => {
      if (!names.every(token => name(row).includes(token))) return false
      const matches = row.probes.filter(probe => !status || status.values.includes(probe.status) !== (status.operator === 'is_not_any_of'))
      matches.forEach(probe => matchingIds.add(probe.runId))
      return matches.length > 0
    })
    return { filtered: candidates.filter(run => matchingIds.has(run.id)), serviceGroups }
  }, [candidates, filters, terms, serviceRows])
  const serviceKeys = useMemo(() => new Set(serviceGroups.map(row => row.serviceKey)), [serviceGroups])

  const fields: FilterFieldConfig[] = [
    {
      key: 'status', label: 'Статус', type: 'multiselect', defaultOperator: 'is_any_of',
      operators: [
        { value: 'is_any_of', label: 'любое из' }, { value: 'is_not_any_of', label: 'кроме' },
      ],
      options: Object.entries(statuses).filter(([id]) => id !== 'complete' && id !== 'partial')
        .map(([value, label]) => ({ value, label })),
    },
    ...Object.entries({ service: 'Сервис', hoster: 'Хостер', country: 'Страна' }).map(([key, label]) => ({
      key, label, type: 'text' as const, defaultOperator: 'contains',
      operators: [{ value: 'contains', label: 'содержит' }],
    })),
    {
      key: 'matched', label: 'Привязка', type: 'select', defaultOperator: 'is',
      operators: [{ value: 'is', label: '=' }],
      options: [{ value: 'matched', label: 'Известный VPS' }, { value: 'unmatched', label: 'Неизвестный VPS' }],
    },
  ]
  const reset = () => {
    setSearch('')
    setFilters([])
  }
  const hasFilters = Boolean(terms.length || filters.length)
  const toolbar = (
    <ListFiltersBar
      tabs={
        <CountedLineTabs
          className="table-status"
          listClassName="list-status-tabs"
          value={group}
          onValueChange={setGroup}
          tabs={[
            { id: 'vps', label: 'По VPS', count: filtered.length },
            { id: 'service', label: 'По сервисам', count: serviceGroups.length },
          ]}
        />
      }
      search={{ value: search, onChange: setSearch, placeholder }}
      controls={
        <Filters
          className="contents"
          i18n={RU_FILTER_I18N}
          fields={fields}
          filters={filters}
          onChange={setFilters}
          allowMultiple={false}
          size="sm"
          trigger={<FilterButton />}
        />
      }
      showReset={filters.length > 0}
      onReset={reset}
    />
  )
  const gridProps: ProbeGridProps = {
    toolbar,
    emptyTitle: hasFilters ? 'Ничего не найдено' : 'Пока нет проверок',
    emptyAction: hasFilters ? <Button variant="outline" onClick={reset}>Сбросить фильтры</Button> : emptyAction,
  }
  return { group, filtered, serviceGroups, serviceKeys, gridProps }
}

const period = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeStyle: 'short' })

export function historyPeriod(runs?: { createdAt: string }[]) {
  if (!runs?.length) return null
  const times = runs.map(run => Date.parse(run.createdAt)).filter(Number.isFinite)
  return times.length ? period.formatRange(Math.min(...times), Math.max(...times)) : null
}

type Probe = Pick<censorcheck.CensorcheckRunDto, 'probePublicIp' | 'matchedVpsId' | 'vps' | 'detectedHoster'>

export function ProbeDetails({ run }: { run: Probe }) {
  const { vps, matchedVpsId, probePublicIp } = run
  const location = [vps?.country, vps?.city].filter(Boolean).join(' · ')
  return (
    <div className="flex flex-col gap-2 rounded-xl border p-3 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 font-mono">
          <CountryFlag country={vps?.country} /> {probePublicIp}
        </span>
        {matchedVpsId ? (
          <Link to="/vps/$vpsId" params={{ vpsId: matchedVpsId }} className="font-medium underline underline-offset-4">
            Карточка VPS
          </Link>
        ) : <span>Неизвестный VPS</span>}
      </div>
      <p className="text-muted-foreground">{[vps?.providerName || run.detectedHoster, location].filter(Boolean).join(' · ') || 'Нет данных о размещении'}</p>
    </div>
  )
}

export function ProbeIdentity({ run }: { run: Probe }) {
  const server = run.vps?.dns || run.probePublicIp
  const provider = run.vps?.providerName || run.detectedHoster
  return (
    <div className="probe-host" title={[server, run.probePublicIp, provider, run.vps?.country].filter(Boolean).join(' · ')}>
      <CountryFlag country={run.vps?.country} />
      <div className="flex min-w-0 flex-col gap-0.5">
        {run.matchedVpsId ? (
          <Link to="/vps/$vpsId" params={{ vpsId: run.matchedVpsId }}
            className="truncate font-semibold hover:underline" onClick={event => event.stopPropagation()}>
            {server}
          </Link>
        ) : <span className="font-medium">Неизвестный VPS</span>}
        <span className="truncate text-xs text-muted-foreground">
          <span className="font-mono">{run.probePublicIp}</span>
          {provider && <span className="probe-provider"> · {provider}</span>}
        </span>
      </div>
    </div>
  )
}
