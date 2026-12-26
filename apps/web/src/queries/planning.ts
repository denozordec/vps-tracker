import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { FinancialPlan } from '@cfdm/shared/contracts/financial-plan'
import type { EstimatedBalance } from '@cfdm/shared/utils/estimated-balance'
import type { FinanceOperation } from '@cfdm/shared/utils/finance'
import { calendarDate, localDateKey } from '@cfdm/shared/utils/paid-until'
import type { TariffChange } from '@cfdm/shared/utils/planning'
import { fetchApi } from '@/lib/api-client'
import { getClaims } from '@/lib/auth'
import { getStoredSpaceId } from '@/lib/space'
import { ratesQueryOptions, snapshotKeys } from '@/queries/snapshot'

function planningQuery<T>(path: string, enabled = true) {
  const space = getStoredSpaceId()
  const claims = getClaims()
  return {
    queryKey: [...snapshotKeys.space(space), path, claims?.sub, claims?.permissions, claims?.is_admin],
    queryFn: ({ signal }: { signal: AbortSignal }) => fetchApi<T>('/api/' + path, { signal }, space),
    enabled,
    staleTime: 30_000,
    refetchInterval: 30_000,
  }
}

type AccountEstimates = { today: string; estimates: [string, EstimatedBalance][] }

export function useEstimates() {
  const balances = useQuery(planningQuery<AccountEstimates>('inventory/estimates'))
  const entries = balances.isError ? undefined : balances.data?.estimates
  const estimates = useMemo(() => entries && new Map(entries), [entries])
  const day = balances.data?.today ?? localDateKey()
  const today = useMemo(() => calendarDate(day)!, [day])
  return { balances, estimates, today }
}

export function usePlanning(ratesUrl: string | undefined, withPlans: boolean) {
  const { data: rates = null, isLoading: loadingRates } = useQuery(ratesQueryOptions(ratesUrl))
  const balances = useEstimates()
  const plans = useQuery(planningQuery<FinancialPlan[]>('financial-plans?status=planned', withPlans))
  return { ...balances, plans, rates, loadingRates }
}

type Reconciliation = { payments: FinanceOperation[]; balanceLedger: FinanceOperation[]; history: TariffChange[] }

export function reconciliationQueryOptions(from: string, to: string) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  const path = 'finance/reconciliation?' + new URLSearchParams({ from, to, zone })
  const valid = !!calendarDate(from) && !!calendarDate(to) && from <= to && to <= localDateKey()
  return planningQuery<Reconciliation>(path, valid)
}
