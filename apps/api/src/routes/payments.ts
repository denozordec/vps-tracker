import type { FastifyPluginAsync } from 'fastify'
import { paymentsRepository } from '@cfdm/db/repositories/payments'
import { paymentPatchSchema, paymentSchema } from '@cfdm/shared/contracts/payment'
import { periodError, validServicePeriod } from '@cfdm/shared/contracts/service-period'
import { journalHandler, journalReferencesValid } from '../services/finance-journal.js'
import { completePostingRate } from '../services/rates.js'

export const paymentsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/payments', async () => paymentsRepository.list())
  app.get('/api/payments/journal', journalHandler(false))

  app.post('/api/payments', async (req, reply) => {
    const parsed = paymentSchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: parsed.error.message } })
    }
    if (!journalReferencesValid(parsed.data)) {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Аккаунт или VPS недоступен' } })
    }
    const row = paymentsRepository.create(parsed.data)
    return reply.code(201).send(await completePostingRate(row, paymentsRepository.get))
  })

  app.put<{ Params: { id: string } }>('/api/payments/:id', async (req, reply) => {
    const parsed = paymentPatchSchema.safeParse(req.body)
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: parsed.error.message } })
    }
    if (!journalReferencesValid(parsed.data)) {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: 'Аккаунт или VPS недоступен' } })
    }
    if (!validServicePeriod({ ...paymentsRepository.get(req.params.id), ...parsed.data })) {
      return reply.code(400).send({ error: { code: 'VALIDATION', message: periodError.message } })
    }
    const updated = paymentsRepository.update(req.params.id, parsed.data)
    if (!updated) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } })
    }
    return updated
  })

  app.delete<{ Params: { id: string } }>('/api/payments/:id', async (req, reply) => {
    const ok = paymentsRepository.delete(req.params.id)
    if (!ok) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Not found' } })
    }
    return reply.code(204).send()
  })
}
