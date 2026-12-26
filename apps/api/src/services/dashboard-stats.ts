import type { DashboardStats } from '@cfdm/shared/contracts/dashboard'
import { notificationRepository } from '@cfdm/db/repositories/notifications'
import { getDashboardSnapshot } from '@cfdm/db/repositories/snapshot'
import { computeInventoryHealth, expiryStats } from '@cfdm/shared/utils/inventory-health'
import { dashboardTotals, type RatesData } from '@cfdm/shared/utils/billing'
import { vpsCoverage } from '@cfdm/shared/utils/coverage'
import { localDateKey, type PaidUntilContext, type PaidUntilVps } from '@cfdm/shared/utils/paid-until'
import { planningEstimates } from './planning.js'
import { snapshotCache } from './snapshot-cache.js'

// Кешируем только входные данные. Сроки и оповещения считаем на время запроса.
const snapshots = snapshotCache<ReturnType<typeof getDashboardSnapshot>>(16, 20_000)

export function dashboardSnapshot(now: Date, revision: string) {
  const key = revision + localDateKey(now)
  const hit = snapshots.get(key)
  if (hit) return hit
  const snapshot = getDashboardSnapshot(now)
  snapshots.set(key, snapshot, Object.values(snapshot).reduce((sum, rows) => sum + rows.length, 0))
  return snapshot
}

export function computeMinRunwayDays(
  vps: PaidUntilVps[],
  ctx: Omit<PaidUntilContext, 'vps' | 'now'>,
  now = new Date(),
): number | null {
  return expiryStats({ ...ctx, vps, now }).minRunwayDays
}

export function computeDashboardStats(
  snap = getDashboardSnapshot(), rates: RatesData | null = null, totals = dashboardTotals(snap, rates),
  now = new Date(), expiry = expiryStats({ ...snap, rates, now, estimates: planningEstimates(snap, rates, now) }),
): DashboardStats {
  const input = { ...snap, rates, now }
  const issues = computeInventoryHealth(input, expiry)
  const monitored = snap.vps.filter((v) => v.status === 'active' && v.monitoringEnabled)
  let lastGlobalSyncAt: string | null = null
  for (const { lastOkSyncAt } of snap.providerAccounts) {
    if (lastOkSyncAt && (!lastGlobalSyncAt || lastOkSyncAt > lastGlobalSyncAt)) lastGlobalSyncAt = lastOkSyncAt
  }

  return {
    totalVpsCount: snap.vps.length,
    providerCount: snap.providers.length,
    accountCount: snap.providerAccounts.length,
    ...totals,
    coverage: vpsCoverage(snap, rates),
    monitoredVpsCount: monitored.length,
    downVpsCount: monitored.filter((v) => v.lastHealthStatus === 'down').length,
    failedNotificationCount: notificationRepository.countFailedSince(new Date(input.now.getTime() - 86_400_000), input.now),
    failedSyncAccountCount: snap.providerAccounts.filter((a) => a.lastSyncStatus === 'error' || a.lastSyncStatus === 'failed').length,
    minRunwayDays: expiry.minRunwayDays,
    expiringWithin7Days: expiry.expiringWithin7Days,
    issuesCount: issues.length,
    lastGlobalSyncAt,
    staleSyncAccountCount: issues.find((i) => i.key === 'stale-sync')?.count ?? 0,
    lowBalanceAccountCount: issues.find((i) => i.key === 'low-balance')?.count ?? 0,
  }
}
