import { DataHint } from '@/components/data-hint'
import { useMemo } from 'react'
import { ProbeIdentity, probeGroup, type ProbeGridProps } from '@/components/censorcheck/probe-layout'
import { ChartNoAxesColumnIcon, ServerIcon, ShieldAlertIcon } from 'lucide-react'

import type { DataGridColumn } from '@/components/data-grid-types'
import { dataGridCellStack } from '@/components/data-grid-cells'
import { columnDefFromDataGrid, FrameDataGrid } from '@/components/reui-kit'
import { Progress } from '@cfdm/ui/components/progress'
import {
  collectProbeColumns,
  collectServiceColumns,
  resultByService,
  type BlockingServiceRow,
} from './blocking-filters'
import { resolveServiceIcon, ServiceGlyph } from './service-icons'
import { StatusMatrixCell } from './status-matrix-cell'
import type { CensorcheckRunDto } from './types'

/** DNA data-grid-base-4: auto width + H-scroll + pin start. Preview: https://reui.io/preview/base/data-grid-base-4 */
export const BLOCKING_MATRIX_GRID = {
  tableWidth: 'auto' as const,
  horizontalScroll: true,
}

const MATRIX_CELL = 'probe-result w-16 min-w-16'

function vpsIdentityColumn(): DataGridColumn<CensorcheckRunDto> {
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

export function BlockingVpsGrid({
  runs,
  serviceKeys,
  onRowClick,
  ...gridProps
}: ProbeGridProps & {
  runs: CensorcheckRunDto[]
  serviceKeys: Set<string>
  onRowClick: (run: CensorcheckRunDto) => void
}) {
  const serviceCols = useMemo(() => collectServiceColumns(runs).filter(col => serviceKeys.has(col.key)), [runs, serviceKeys])
  const columns = useMemo((): DataGridColumn<CensorcheckRunDto>[] => {
    return [
      vpsIdentityColumn(),
      {
        key: 'availability',
        header: 'Доступно',
        icon: ChartNoAxesColumnIcon,
        className: 'probe-summary',
        size: 124,
        minSize: 90,
        sortValue: (row) => (row.summary.total ? row.summary.available / row.summary.total : 0),
        sortingFn: 'basic',
        cell: (row) => {
          const { available, total, blocked } = row.summary
          if (!total) return <span className="text-xs text-muted-foreground">Нет данных</span>
          const pct = Math.round((available / total) * 100)
          // Литералы целиком — Tailwind не видит классы, собранные шаблонной строкой.
          const bar =
            blocked > 0
              ? '**:data-[slot=progress-indicator]:bg-destructive'
              : pct < 100
                ? '**:data-[slot=progress-indicator]:bg-warning'
                : '**:data-[slot=progress-indicator]:bg-success'
          return (
            <DataHint tip={`Доступно ${available} из ${total} (${pct} %) · заблокировано ${blocked}`}>
              <div className="flex min-w-0 flex-col gap-1" tabIndex={0}>
                <span className="text-sm font-medium tabular-nums">
                  {available}
                  <span className="text-muted-foreground text-xs font-normal"> из {total}</span>
                </span>
                <Progress
                  value={pct}
                  aria-label={`Доступно ${available} из ${total}`}
                  className={bar}
                />
              </div>
            </DataHint>
          )
        },
      },
      ...serviceCols.map(
        (svc): DataGridColumn<CensorcheckRunDto> => ({
          key: `svc:${svc.key}`,
          header: svc.label,
          headerTitle: svc.label,
          icon: resolveServiceIcon(svc.key),
          className: MATRIX_CELL,
          headerClassName: MATRIX_CELL,
          size: 72,
          minSize: 64,
          sortable: true,
          sortValue: (row) => resultByService(row, svc.key)?.status ?? '',
          cell: (row) => {
            const item = resultByService(row, svc.key)
            return (
              <StatusMatrixCell
                status={item?.status}
                serviceLabel={svc.title}
                vpsLabel={row.vps?.dns || row.probePublicIp}
                httpStatus={item?.httpStatus}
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
      {...BLOCKING_MATRIX_GRID}
      onRowClick={onRowClick}
    />
  )
}

export function BlockingServiceGrid({
  groups,
  runs,
  onProbeClick,
  ...gridProps
}: ProbeGridProps & {
  groups: BlockingServiceRow[]
  runs: CensorcheckRunDto[]
  onProbeClick: (run: CensorcheckRunDto) => void
}) {
  const probeCols = useMemo(() => collectProbeColumns(runs), [runs])
  const runById = useMemo(() => new Map(runs.map((row) => [row.id, row])), [runs])

  const columns = useMemo((): DataGridColumn<BlockingServiceRow>[] => {
    return [
      {
        key: 'service',
        header: 'Сервис',
        headerTitle: 'Сервис',
        headerClassName: 'probe-identity',
        className: 'probe-identity',
        icon: ShieldAlertIcon,
        enableHiding: false,
        enablePinning: true,
        size: 180,
        minSize: 140,
        sortValue: (row) => row.serviceKey,
        cell: (row) => (
          <div className="probe-service flex items-center gap-2">
            <ServiceGlyph serviceKey={row.serviceKey} />
            {dataGridCellStack(row.serviceLabel, probeGroup(row.category), 'gap-0.5')}
          </div>
        ),
      },
      ...probeCols.map(
        (probe): DataGridColumn<BlockingServiceRow> => ({
          key: `probe:${probe.key}`,
          header: probe.label,
          icon: ServerIcon,
          className: MATRIX_CELL,
          headerClassName: MATRIX_CELL,
          size: 72,
          minSize: 64,
          sortable: true,
          sortValue: (row) =>
            row.probes.find((item) => item.runId === probe.key)?.status ?? '',
          cell: (row) => {
            const item = row.probes.find((probeRow) => probeRow.runId === probe.key)
            const run = runById.get(probe.key)
            return (
              <StatusMatrixCell
                status={item?.status}
                serviceLabel={row.serviceKey}
                vpsLabel={probe.title}
                httpStatus={item?.httpStatus}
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
      {...BLOCKING_MATRIX_GRID}
    />
  )
}
