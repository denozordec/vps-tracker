import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { calendarDate } from '@cfdm/shared/utils/paid-until'
import { reportPeriod, type ReportPeriod } from '@cfdm/shared/utils/report-period'
import type { FxMode } from '@cfdm/shared/utils/finance'
import { transactionAmounts } from '@/lib/chart-analytics'
import { financeReport, reportEntries, downloadReportCsv } from '@/lib/finance-reports'
import type { DataSnapshot, RatesData, Vps } from '@/types/entities'
import { financeOptions } from './finance'
import { inventoryQueryOptions } from './snapshot'

type Detail = Pick<DataSnapshot, 'payments' | 'balanceLedger'> & { rates: RatesData | null; revision?: string }
type Inputs = {
  snapshot?: DataSnapshot; spaceId: string | null; enabled: boolean; filteredVps: Vps[]
  projectOnly: boolean; today: string; mode: FxMode; period: ReportPeriod; params: URLSearchParams
}

export function useReportDetail({ snapshot, spaceId, enabled, filteredVps, projectOnly, today, mode, period, params }: Inputs) {
  const client = useQueryClient()
  const query = new URLSearchParams(params)
  query.set('detail', '1')
  const options = financeOptions<Detail>(spaceId, 'report', query)

  async function load(currentOnly: boolean, cached?: Detail, signal?: AbortSignal) {
    const request = new URLSearchParams(query)
    if (currentOnly) request.set('detail', 'current')
    if (cached?.revision) request.set('revision', cached.revision)
    const result = await financeOptions<Detail | { unchanged: true }>(spaceId, 'report', request).queryFn({ signal })
    if (!('unchanged' in result)) return result
    if (!cached) throw new Error('Нет локальной детализации отчёта')
    return cached
  }

  const details = useQuery({
    ...options, enabled: !!snapshot && enabled,
    queryFn: ({ signal }) => load(false, client.getQueryData<Detail>(options.queryKey), signal),
  })
  const data = details.data
  const detail = useMemo(() => enabled && data && snapshot
    ? financeReport({ ...snapshot, ...data }, transactionAmounts(snapshot, data.rates, mode),
      filteredVps, projectOnly, period, calendarDate(today)!)
    : null, [enabled, data, snapshot, mode, filteredVps, projectOnly, period, today])

  const download = useMutation({
    mutationFn: async () => {
      const current = await load(true, data)
      const fresh = current === data && snapshot ? snapshot
        : await client.fetchQuery({ ...inventoryQueryOptions(spaceId), staleTime: 0 })
      const end = calendarDate(today)!
      const from = period === 'all' ? undefined : reportPeriod(period, end).start
      // The server already applied the project filter. Use fresh metadata even if a VPS moved.
      const operations = current === data && detail ? detail.operations
        : reportEntries({ ...fresh, ...current }, transactionAmounts(fresh, current.rates, mode), fresh.vps, false, end, from)
      if (!operations.length) {
        toast.info('Нет операций за выбранный период')
        return
      }
      downloadReportCsv('operations-' + period + '-' + mode + '.csv', operations, (fresh.settings[0]?.baseCurrency || 'RUB').toUpperCase())
    },
    onError: () => toast.error('Не удалось получить операции для экспорта'),
  })
  return { details, detail, download }
}
