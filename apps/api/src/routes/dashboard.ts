import { dashboardTotals, normalizeRatesPayload } from '@cfdm/shared/utils/billing'
import { expiryStats } from '@cfdm/shared/utils/inventory-health'
import { fetchSavedRates } from '../services/rates.js'
import type { FastifyPluginAsync } from 'fastify'
import { computeDashboardStats, dashboardSnapshot } from '../services/dashboard-stats.js'
import { dataRevision } from '../services/revisions.js'
import { planningEstimates } from '../services/planning.js'

export const dashboardRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/dashboard/stats', async request => {
    const now = new Date()
    const snap = dashboardSnapshot(now, dataRevision(request.authUser?.id, 'inventory'))
    const totals = dashboardTotals(snap, null)
    const url = snap.settings[0]?.ratesUrl?.trim()
    const needsRates = (totals.pricedVpsCount > 0 && totals.monthlyBurnEstimate == null)
      || (totals.balanceAccountCount > 0 && totals.totalBalanceApi == null)
    const expiry = url && needsRates ? undefined : expiryStats({ ...snap, now, estimates: planningEstimates(snap, null, now) })
    if (url && (!expiry || expiry.needsRates)) {
      const rates = normalizeRatesPayload(await fetchSavedRates(url).catch(() => null))
      if (rates) return computeDashboardStats(snap, rates, undefined, now)
    }
    return computeDashboardStats(snap, null, totals, now, expiry)
  })
}
