import { api } from '@/lib/api-client'

import { getStoredSpaceId } from '@/lib/space'
import { snapshotKeys } from './snapshot'

export type { DashboardStats } from '@cfdm/shared/contracts/dashboard'

export const dashboardStatsQueryOptions = (spaceId = getStoredSpaceId()) => ({
  queryKey: [...snapshotKeys.space(spaceId), 'dashboard', 'stats'] as const,
  queryFn: () => api.fetchDashboardStats(spaceId),
  staleTime: 30_000,
})
