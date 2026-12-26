import type { FastifyPluginAsync } from 'fastify'
import { financeQuery } from '@cfdm/shared/contracts/finance-report'
import { financeDay } from '@cfdm/shared/utils/finance'
import { localDateKey } from '@cfdm/shared/utils/paid-until'
import { requirePermission } from '../plugins/auth.js'
import { dashboardSnapshot } from '../services/dashboard-stats.js'
import { planningEstimates, reconciliationInputs } from '../services/planning.js'
import { readWithRates } from '../services/rates.js'
import { dataRevision } from '../services/revisions.js'

const day = financeQuery.shape.today.unwrap()
const range = financeQuery.pick({ zone: true }).extend({ from: day, to: day })

export const planningRoutes: FastifyPluginAsync = async app => {
  app.get('/api/inventory/estimates', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const snapshot = dashboardSnapshot(new Date(), dataRevision(request.authUser?.id, 'inventory'))
    const url = snapshot.settings[0]?.ratesUrl?.trim()
    const { result } = await readWithRates(url, (rates, missing) => {
      const now = new Date()
      const current = rates ? dashboardSnapshot(now, dataRevision(request.authUser?.id, 'inventory')) : snapshot
      const estimates = [...planningEstimates(current, rates, now)]
      if (estimates.some(([, estimate]) => estimate.reason === 'Нет курса')) missing?.()
      return { today: localDateKey(now), estimates }
    })
    return result
  })

  app.get('/api/finance/reconciliation', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    if (request.authUser) {
      await requirePermission(request, reply, 'vps:vps:read')
      if (reply.sent) return
    }
    const parsed = range.safeParse(request.query)
    const now = new Date()
    const zone = parsed.data?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    if (!parsed.success || parsed.data.from > parsed.data.to || parsed.data.to > financeDay(zone)(now.toISOString())!) {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Проверьте период сверки' } })
    }
    return reconciliationInputs(parsed.data.from, parsed.data.to, zone, now)
  })
}
