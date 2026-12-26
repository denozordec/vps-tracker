import { createHash } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { financeQuery } from '@cfdm/shared/contracts/finance-report'
import { getCurrentSpaceId, getSqlite } from '@cfdm/db'
import { settingsRepository } from '@cfdm/db/repositories/settings'
import { calendarDate } from '@cfdm/shared/utils/paid-until'
import { financeSummary } from '../services/finance-summary.js'
import { readWithRates } from '../services/rates.js'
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
      const url = q.mode === 'current' ? settings?.ratesUrl?.trim() : undefined
      const detail = !year && (q.detail === 'current' ? 'current' : q.detail === '1')
      reply.header('Cache-Control', 'private, no-store')
      const { result, cacheable } = await readWithRates(url, (rates, onMissingRate) => {
        const key = JSON.stringify([getCurrentSpaceId(), req.spaceRole, req.authUser?.permissions, req.authUser?.isAdmin,
          dataRevision(req.authUser?.id, 'finance'), filter, currency, rates])
        const revision = detail ? createHash('sha256').update(key).digest('hex') : undefined
        if (revision && revision === q.revision) return { unchanged: true } as const
        const hit = !detail && cache.get(key)
        if (hit && hit.until > Date.now()) return { hit }
        const data = getSqlite().transaction(() => financeSummary(filter, currency, rates, detail, onMissingRate))()
        return { key, revision, data }
      })
      if (result.unchanged) return { unchanged: true }
      // Only a full detail covers both the comparison and its current-period CSV subset.
      if (detail === 'current') return result.data
      if (detail) return { ...result.data, revision: cacheable ? result.revision : undefined }
      reply.type('application/json; charset=utf-8')
      if (result.hit) {
        reply.header('X-Finance-Cache', 'hit')
        return reply.send(result.hit.json)
      }
      const { key } = result
      const json = JSON.stringify(result.data)
      if (cacheable && Buffer.byteLength(key) + Buffer.byteLength(json) <= 256 * 1024) {
        cache.set(key, { until: Date.now() + 300_000, json })
        if (cache.size > 64) cache.delete(cache.keys().next().value!)
      }
      reply.header('X-Finance-Cache', 'miss')
      return reply.send(json)
    })
  }
}
