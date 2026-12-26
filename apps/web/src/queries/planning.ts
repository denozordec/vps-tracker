import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { FinancialPlan } from '@cfdm/shared/contracts/financial-plan'
import { estimatedBalances } from '@cfdm/shared/utils/estimated-balance'
import type { TariffChange } from '@cfdm/shared/utils/planning'
import { api } from '@/lib/api-client'
import { getClaims } from '@/lib/auth'
import { getStoredSpaceId } from '@/lib/space'
import { ratesQueryOptions, snapshotKeys } from '@/queries/snapshot'
import type { DataSnapshot } from '@/types/entities'

function planningQuery<T>(path: string, enabled: boolean) {
  const space = getStoredSpaceId()
  return {
    queryKey: [...snapshotKeys.space(space), path, getClaims()?.sub],
    queryFn: () => api.get<T[]>(path, space),
    enabled,
    staleTime: 30_000,
    refetchInterval: 30_000,
  }
}

export function usePlanning(snapshot: DataSnapshot | undefined, updatedAt: number, withPlans = false) {
  const history = useQuery(planningQuery<TariffChange>('tariff-history', !!snapshot))
  const plans = useQuery(planningQuery<FinancialPlan>('financial-plans?status=planned', !!snapshot && withPlans))
  const { data: rates = null, isLoading } = useQuery(ratesQueryOptions(snapshot?.settings[0]?.ratesUrl))
  const today = useMemo(() => new Date(updatedAt), [updatedAt])
  const estimates = useMemo(() => snapshot && history.data && !history.isError && !isLoading
    ? estimatedBalances(snapshot, rates, history.data, today) : undefined,
  [snapshot, rates, history.data, history.isError, isLoading, today])
  return { history, plans, rates, estimates, today }
}
