import type { FastifyPluginAsync } from 'fastify'
import { getCurrentSpaceId, listTariffHistory } from '@cfdm/db'
import { correctTariff } from '@cfdm/db/repositories/tariff-history'
import { tariffChangeSchema } from '@cfdm/shared/contracts/tariff-history'
import { auditUpdate } from '../services/audit.js'
import { actorFromRequest } from '../lib/audit-actor.js'

export const tariffHistoryRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Querystring: { vpsId?: string } }>('/api/tariff-history', async (req, reply) => {
    if (req.query.vpsId !== undefined && typeof req.query.vpsId !== 'string') {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Укажите один VPS' } })
    }
    return listTariffHistory(getCurrentSpaceId(), req.query.vpsId)
  })

  app.put<{ Params: { vpsId: string } }>('/api/tariff-history/:vpsId', async (req, reply) => {
    const parsed = tariffChangeSchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: parsed.error.message } })
    }
    const row = correctTariff(req.params.vpsId, parsed.data)
    if (!row) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'VPS не найден' } })
    auditUpdate('vps', row.vpsId, parsed.data, actorFromRequest(req))
    return row
  })
}
