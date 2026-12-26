import { randomUUID } from 'node:crypto'
import { getCurrentSpaceId, getSqlite, type schema } from '@cfdm/db'
import { balanceLedgerRepository, paymentsRepository } from '@cfdm/db/repositories/snapshot'
import { confirmPlan, planFilters, planInput, planPatch, type ConfirmPlan } from '@cfdm/shared/contracts/financial-plan'
import { toIsoCurrency } from '@cfdm/shared/utils/currency'
import { canonicalPaymentType, type FinanceOperation } from '@cfdm/shared/utils/finance'
import { calendarDate, localDateKey } from '@cfdm/shared/utils/paid-until'
import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import { journalReferencesValid } from '../services/finance-journal.js'

type Plan = typeof schema.financialPlans.$inferSelect
type ById = { Params: { id: string } }

function fail(reply: FastifyReply, status: number, message: string) {
  const code = status === 409 ? 'CONFLICT' : status === 404 ? 'NOT_FOUND' : 'VALIDATION'
  return reply.code(status).send({ error: { code, message } })
}

function find(id: string) {
  return getSqlite().prepare('SELECT * FROM financial_plans WHERE spaceId=? AND id=?')
    .get(getCurrentSpaceId(), id) as Plan | undefined
}

function save(input: unknown, reply: FastifyReply, existing?: Plan) {
  const parsed = planInput.safeParse(input)
  if (!parsed.success) return fail(reply, 400, parsed.error.issues[0].message)
  const row = parsed.data
  if (!journalReferencesValid(row)) return fail(reply, 400, 'Аккаунт или VPS недоступен')
  const params = {
    ...row, spaceId: getCurrentSpaceId(), id: existing?.id ?? randomUUID(),
    vpsId: row.vpsId || null, note: row.note ?? null, direction: row.direction ?? null,
    serviceFrom: row.serviceFrom || null, serviceUntil: row.serviceUntil || null,
  }
  const db = getSqlite()
  if (existing) {
    if (row.kind !== existing.kind || existing.status !== 'planned') return fail(reply, 409, 'План нельзя изменить')
    db.prepare(`UPDATE financial_plans SET date=@date, amount=@amount, type=@type, currency=@currency,
      direction=@direction, providerAccountId=@providerAccountId, vpsId=@vpsId, note=@note,
      serviceFrom=@serviceFrom, serviceUntil=@serviceUntil WHERE spaceId=@spaceId AND id=@id AND status='planned'`).run(params)
  } else {
    db.prepare(`INSERT INTO financial_plans
      (id,spaceId,kind,date,amount,type,currency,direction,providerAccountId,vpsId,note,serviceFrom,serviceUntil)
      VALUES (@id,@spaceId,@kind,@date,@amount,@type,@currency,@direction,@providerAccountId,@vpsId,@note,@serviceFrom,@serviceUntil)`).run(params)
    reply.code(201)
  }
  return find(params.id)
}

function matches(plan: Plan, fact: FinanceOperation | undefined, actual: ConfirmPlan) {
  const date = calendarDate(fact?.date)
  return fact && date && localDateKey(date) === actual.date && fact.amount === actual.amount
    && fact.providerAccountId === plan.providerAccountId && fact.currency && toIsoCurrency(fact.currency) === plan.currency
    && (!plan.vpsId || !fact.vpsId || plan.vpsId === fact.vpsId)
    && (plan.kind === 'ledger' ? fact.direction === plan.direction : canonicalPaymentType(fact.type) === plan.type)
}

function post(plan: Plan, actual: ConfirmPlan) {
  const { date, amount, postedId } = actual
  if (plan.status === 'cancelled') return
  const manualId = 'posted-' + plan.id
  if (plan.status === 'posted') {
    if (!postedId || postedId === plan.postedId) return plan
    if (plan.postedId !== manualId) return
  }
  const db = getSqlite()
  const repository = plan.kind === 'ledger' ? balanceLedgerRepository : paymentsRepository
  if (postedId) {
    const candidate = repository.get(postedId)
    if (!candidate || !matches(plan, candidate, actual)) return
    if (db.prepare('SELECT 1 FROM financial_plans WHERE spaceId=? AND kind=? AND postedId=?')
      .get(plan.spaceId, plan.kind, postedId)) return
    // A provider record may arrive later. Only replace this plan's own matching manual posting.
    if (plan.status === 'posted' && !matches(plan, repository.get(manualId), actual)) return
    if (plan.serviceFrom && candidate.serviceFrom &&
      (plan.serviceFrom !== candidate.serviceFrom || plan.serviceUntil !== candidate.serviceUntil)) return
    if ((!candidate.serviceFrom && plan.serviceFrom) || (!candidate.vpsId && plan.vpsId)) {
      repository.update(postedId, {
        serviceFrom: candidate.serviceFrom ?? plan.serviceFrom,
        serviceUntil: candidate.serviceUntil ?? plan.serviceUntil, vpsId: candidate.vpsId ?? plan.vpsId,
      })
    }
    if (plan.status === 'posted') repository.delete(manualId)
  } else {
    repository.create({ ...plan, date, amount }, manualId)
  }
  db.prepare("UPDATE financial_plans SET status='posted',postedId=? WHERE spaceId=? AND id=?")
    .run(postedId ?? manualId, plan.spaceId, plan.id)
  return find(plan.id)
}

export const financialPlansRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/financial-plans', async (req, reply) => {
    const parsed = planFilters.safeParse(req.query)
    if (!parsed.success) return fail(reply, 400, 'Проверьте фильтры планов')
    return getSqlite().prepare(`SELECT * FROM financial_plans WHERE spaceId=@space
      AND (@status IS NULL OR status=@status) AND (@kind IS NULL OR kind=@kind) ORDER BY date,id`)
      .all({ space: getCurrentSpaceId(), status: parsed.data.status ?? null, kind: parsed.data.kind ?? null })
  })
  app.post('/api/financial-plans', async (req, reply) => save(req.body, reply))
  app.put<ById>('/api/financial-plans/:id', async (req, reply) => {
    const existing = find(req.params.id)
    if (!existing) return fail(reply, 404, 'План не найден')
    const patch = planPatch.safeParse(req.body)
    if (!patch.success) return fail(reply, 400, 'Проверьте поля плана')
    const { type, kind, date, amount, currency, direction, providerAccountId, vpsId, note, serviceFrom, serviceUntil } = existing
    return save({ type, kind, date, amount, currency, direction, providerAccountId, vpsId, note, serviceFrom, serviceUntil,
      ...patch.data }, reply, existing)
  })
  app.post<ById>('/api/financial-plans/:id/cancel', async (req, reply) => {
    const plan = find(req.params.id)
    if (!plan) return fail(reply, 404, 'План не найден')
    if (plan.status === 'posted') return fail(reply, 409, 'Операция уже проведена')
    getSqlite().prepare("UPDATE financial_plans SET status='cancelled' WHERE spaceId=? AND id=? AND status='planned'")
      .run(plan.spaceId, plan.id)
    return find(plan.id)
  })
  app.post<ById>('/api/financial-plans/:id/confirm', async (req, reply) => {
    const parsed = confirmPlan.safeParse(req.body)
    if (!parsed.success || parsed.data.date > localDateKey(new Date())) return fail(reply, 400, 'Укажите фактические сумму и дату не позже сегодняшней')
    const result = getSqlite().transaction(() => {
      const plan = find(req.params.id)
      return plan ? post(plan, parsed.data) : null
    }).immediate()
    if (result === null) return fail(reply, 404, 'План не найден')
    if (!result) return fail(reply, 409, 'План отменён или операция не соответствует плану либо уже связана')
    return result
  })
}
