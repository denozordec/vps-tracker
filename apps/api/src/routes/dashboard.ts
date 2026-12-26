import { getDashboardSnapshot } from '@cfdm/db/repositories/snapshot'
import { dashboardTotals, normalizeRatesPayload } from '@cfdm/shared/utils/billing'
import { fetchSavedRates } from '../services/rates.js'
import type { FastifyPluginAsync } from 'fastify'
import { computeDashboardStats } from '../services/dashboard-stats.js'

export const dashboardRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/dashboard/stats', async () => {
    const snap = getDashboardSnapshot()
    const totals = dashboardTotals(snap, null)
    const url = snap.settings[0]?.ratesUrl?.trim()
    const needsRates = (totals.pricedVpsCount > 0 && totals.monthlyBurnEstimate == null)
      || (totals.balanceAccountCount > 0 && totals.totalBalanceApi == null)
    if (url && needsRates) {
      const rates = normalizeRatesPayload(await fetchSavedRates(url).catch(() => null))
      if (rates) return computeDashboardStats(snap, rates)
    }
    return computeDashboardStats(snap, null, totals)
  })
}
