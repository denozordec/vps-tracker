import { getDashboardSnapshot } from '@cfdm/db/repositories/snapshot'
import { dashboardTotals, normalizeRatesPayload } from '@cfdm/shared/utils/billing'
import { fetchSavedRates } from '../services/rates.js'
import type { FastifyPluginAsync } from 'fastify'
import { computeDashboardStats } from '../services/dashboard-stats.js'

export const dashboardRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/dashboard/stats', async () => {
    const snap = getDashboardSnapshot()
    const stats = computeDashboardStats(snap)
    const url = snap.settings[0]?.ratesUrl?.trim()
    const needsRates = (stats.pricedVpsCount > 0 && stats.monthlyBurnEstimate == null)
      || (stats.balanceAccountCount > 0 && stats.totalBalanceApi == null)
    if (url && needsRates) {
      const rates = normalizeRatesPayload(await fetchSavedRates(url).catch(() => null))
      if (rates) return { ...stats, ...dashboardTotals(snap, rates) }
    }
    return stats
  })
}
