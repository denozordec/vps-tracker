import { DataHint } from '@/components/data-hint'
import { useMemo } from 'react'
import { ProbeIdentity, probeGroup, type ProbeGridProps } from '@/components/censorcheck/probe-layout'
import { ChartNoAxesColumnIcon, GlobeIcon, ServerIcon } from 'lucide-react'

import type { DataGridColumn } from '@/components/data-grid-types'
import { dataGridCellStack } from '@/components/data-grid-cells'
import { columnDefFromDataGrid, FrameDataGrid } from '@/components/reui-kit'
import { CountryFlag } from '@/components/country-flag'
import { Progress } from '@cfdm/ui/components/progress'
import {
  collectProbeColumns,
  collectServiceColumns,
  countryAgreement,
  majorityCountry,
  resultByService,
  type GeoServiceRow,
} from './geo-filters'
import { CountryMatrixCell } from './country-matrix-cell'
import { resolveServiceIcon, ServiceGlyph } from './service-icons'
import type { IpregionRunDto } from './types'

/** DNA data-grid-base-4: auto width + H-scroll + pin start. Preview: https://reui.io/preview/base/data-grid-base-4 */
export const GEO_MATRIX_GRID = {
  tableWidth: 'auto' as const,
  horizontalScroll: true,
}

const MATRIX_CELL = 'probe-result w-16 min-w-16'

function vpsIdentityColumn(): DataGridColumn<IpregionRunDto> {
  return {
    key: 'vps',
    header: 'VPS / IP',
    headerTitle: 'VPS / IP',
    headerClassName: 'probe-identity',
    className: 'probe-identity',
    icon: ServerIcon,
    enableHiding: false,
    enablePinning: true,
    size: 240,
    minSize: 200,
    sortValue: (row) => row.vps?.dns || row.probePublicIp,
    cell: (row) => <ProbeIdentity run={row} />,
  }
}

export function GeoVpsGrid({
  runs,
  serviceKeys,
  onRowClick,
  ...gridProps
}: ProbeGridProps & {
  runs: IpregionRunDto[]
  serviceKeys: Set<string>
  onRowClick: (run: IpregionRunDto) => void
}) {
  const serviceCols = useMemo(() => collectServiceColumns(runs).filter(col => serviceKeys.has(col.key)), [runs, serviceKeys])
  const columns = useMemo((): DataGridColumn<IpregionRunDto>[] => {
    return [
      vpsIdentityColumn(),
      {
        key: 'consensus',
        header: 'Совпадение',
        icon: ChartNoAxesColumnIcon,
        className: 'probe-summary',
        size: 128,
        minSize: 90,
        sortValue: (row) => majorityCountry(row) ?? '',
        cell: (row) => {
          const { iso, same, total } = countryAgreement(row)
          if (!total) return <span className="text-xs text-muted-foreground">Нет данных</span>
          const pct = Math.round((same / total) * 100)
          return (
            <DataHint tip={`${iso || "—"} · ${same} из ${total} сервисов согласны (${pct} %)`}>
              <div className="flex min-w-0 flex-col gap-1" tabIndex={0}>
                <span className="flex items-center gap-1.5 text-sm font-medium tabular-nums">
                  {iso ? <CountryFlag code={iso} /> : null}
                  {iso ?? '—'}
                  <span className="text-muted-foreground text-xs font-normal">
                    {same}/{total}
                  </span>
                </span>
                <Progress
                  value={pct}
                  aria-label={`Совпадает ${same} из ${total}`}
                  className={pct < 100 ? '**:data-[slot=progress-indicator]:bg-warning' : '**:data-[slot=progress-indicator]:bg-success'}
                />
              </div>
            </DataHint>
          )
        },
      },
      ...serviceCols.map(
        (svc): DataGridColumn<IpregionRunDto> => ({
          key: `svc:${svc.key}`,
          header: svc.label,
          headerTitle: svc.label,
          icon: resolveServiceIcon(svc.key),
          className: MATRIX_CELL,
          headerClassName: MATRIX_CELL,
          size: 72,
          minSize: 64,
          sortable: true,
          sortValue: (row) => resultByService(row, svc.key)?.countryIpv4 ?? resultByService(row, svc.key)?.status ?? '',
          cell: (row) => {
            const item = resultByService(row, svc.key)
            return (
              <CountryMatrixCell
                expected={majorityCountry(row)}
                status={item?.status}
                countryIpv4={item?.countryIpv4}
                countryIpv6={item?.countryIpv6}
                serviceLabel={svc.title}
                vpsLabel={row.vps?.dns || row.probePublicIp}
                checkedAt={row.createdAt}
                onSelect={() => onRowClick(row)}
              />
            )
          },
        }),
      ),
    ]
  }, [serviceCols, onRowClick])

  return (
    <FrameDataGrid
      {...gridProps}
      className="probe-matrix"
      columns={columnDefFromDataGrid(columns)}
      data={runs}
      rowId={(row) => row.id}
      dense
      pinLeftColumnIds={['vps']}
      {...GEO_MATRIX_GRID}
      onRowClick={onRowClick}
    />
  )
}

export function GeoServiceGrid({
  groups,
  runs,
  onProbeClick,
  ...gridProps
}: ProbeGridProps & {
  groups: GeoServiceRow[]
  runs: IpregionRunDto[]
  onProbeClick: (run: IpregionRunDto) => void
}) {
  const probeCols = useMemo(() => collectProbeColumns(runs), [runs])
  const runById = useMemo(() => new Map(runs.map((row) => [row.id, row])), [runs])

  const columns = useMemo((): DataGridColumn<GeoServiceRow>[] => {
    return [
      {
        key: 'service',
        header: 'Сервис',
        headerTitle: 'Сервис',
        headerClassName: 'probe-identity',
        className: 'probe-identity',
        icon: GlobeIcon,
        enableHiding: false,
        enablePinning: true,
        size: 180,
        minSize: 140,
        sortValue: (row) => row.serviceKey,
        cell: (row) => (
          <div className="probe-service flex items-center gap-2">
            <ServiceGlyph serviceKey={row.serviceKey} />
            {dataGridCellStack(row.serviceLabel, probeGroup(row.group), 'gap-0.5')}
          </div>
        ),
      },
      ...probeCols.map(
        (probe): DataGridColumn<GeoServiceRow> => ({
          key: `probe:${probe.key}`,
          header: probe.label,
          icon: ServerIcon,
          className: MATRIX_CELL,
          headerClassName: MATRIX_CELL,
          size: 72,
          minSize: 64,
          sortable: true,
          sortValue: (row) =>
            row.probes.find((item) => item.runId === probe.key)?.countryIpv4 ??
            row.probes.find((item) => item.runId === probe.key)?.status ??
            '',
          cell: (row) => {
            const item = row.probes.find((probeRow) => probeRow.runId === probe.key)
            const run = runById.get(probe.key)
            return (
              <CountryMatrixCell
                expected={run ? majorityCountry(run) : undefined}
                status={item?.status}
                countryIpv4={item?.countryIpv4}
                countryIpv6={item?.countryIpv6}
                serviceLabel={row.serviceKey}
                vpsLabel={probe.title}
                checkedAt={item?.createdAt}
                onSelect={run ? () => onProbeClick(run) : undefined}
              />
            )
          },
        }),
      ),
    ]
  }, [onProbeClick, probeCols, runById])

  return (
    <FrameDataGrid
      {...gridProps}
      className="probe-matrix"
      columns={columnDefFromDataGrid(columns)}
      data={groups}
      rowId={(row) => row.id}
      dense
      pinLeftColumnIds={['service']}
      {...GEO_MATRIX_GRID}
    />
  )
}
