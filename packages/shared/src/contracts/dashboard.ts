export interface DashboardStats {
  coverage?: import('../utils/coverage.js').VpsCoverage
  activeVpsCount: number
  pricedVpsCount: number
  balanceAccountCount: number
  totalVpsCount: number
  providerCount: number
  accountCount: number
  baseCurrency: string
  monthlyBurnEstimate: number | null
  totalBalanceApi: number | null
  monitoredVpsCount: number
  downVpsCount: number
  failedSyncAccountCount: number
  failedNotificationCount: number
  minRunwayDays: number | null
  expiringWithin7Days: number
  issuesCount: number
  lastGlobalSyncAt: string | null
  staleSyncAccountCount: number
  lowBalanceAccountCount: number
}
