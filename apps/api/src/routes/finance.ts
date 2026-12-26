import type { FastifyPluginAsync } from 'fastify'
import { financeQuery } from '@cfdm/shared/contracts/finance-report'
import { getCurrentSpaceId } from '@cfdm/db'
import { settingsRepository } from '@cfdm/db/repositories/settings'
import { normalizeRatesPayload } from '@cfdm/shared/utils/billing'
import { calendarDate } from '@cfdm/shared/utils/paid-until'
import { financeSummary } from '../services/finance-summary.js'
import { fetchSavedRates } from '../services/rates.js'
import { dataRevision } from '../services/revisions.js'

export const financeRoutes: FastifyPluginAsync = async app => {
  // Cache only small summaries, never operation lists. No asynchronous gap between lookup and calculation.
  const cache = new Map<string, { until: number; json: string }>()
  for (const route of ['report','charts']) {
    app.get('/api/finance/' + route, async (req, reply) => {
      const parsed = financeQuery.safeParse(req.query)
      if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Неверные параметры отчёта' } })
      const q = parsed.data
      const zone = q.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
      const today = calendarDate(q.today ?? new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date()))!
      const year = route === 'charts' ? (q.year ?? today.getFullYear()) : undefined
      if (year && year > today.getFullYear()) {
        return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Год позже даты отчёта' } })
      }
      const projects = [...new Set([q.project ?? []].flat())].sort()
      const filter = { today, year, zone, projects, mode:q.mode, period:q.period }
      const settings = settingsRepository.getBySpace()
      const currency = settings?.baseCurrency?.trim().toUpperCase() || 'RUB'
      const url = q.mode === 'current' && settings?.ratesUrl?.trim()
      const rates = url ? normalizeRatesPayload(await fetchSavedRates(url).catch(() => null)) : null
      reply.header('Cache-Control', 'private, no-store')
      if (q.detail === '1' && !year) return financeSummary(filter, currency, rates, true)
      const key = JSON.stringify([getCurrentSpaceId(), req.spaceRole, req.authUser?.permissions, req.authUser?.isAdmin,
        dataRevision(req.authUser?.id, 'finance'), filter, currency, rates])
      const hit = cache.get(key)
      reply.type('application/json; charset=utf-8')
      if (hit && hit.until > Date.now()) {
        reply.header('X-Finance-Cache', 'hit')
        return reply.send(hit.json)
      }
      const json = JSON.stringify(financeSummary(filter, currency, rates))
      if ((!url || rates) && Buffer.byteLength(key) + Buffer.byteLength(json) <= 256 * 1024) {
        cache.set(key, { until: Date.now() + 300_000, json })
        if (cache.size > 64) cache.delete(cache.keys().next().value!)
      }
      reply.header('X-Finance-Cache', 'miss')
      return reply.send(json)
    })
  }
}
