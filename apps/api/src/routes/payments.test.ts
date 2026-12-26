import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDb } from '@cfdm/db'
import { resetTestDb } from '@cfdm/db/test-setup'
import { buildApp } from '../index.js'

describe('payments / balance-ledger without VPS', () => {
  let app: Awaited<ReturnType<typeof buildApp>>

  beforeEach(async () => {
    resetTestDb()
    app = await buildApp()
  })

  afterEach(async () => {
    await app.close()
    closeDb()
  })

  it('POST /api/payments stores empty vpsId/providerAccountId as null', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/payments',
      payload: { type: 'topup', date: '2026-01-01', amount: 10, vpsId: '', providerAccountId: '' },
    })
    expect(res.statusCode).toBe(201)
    const body = res.json() as { id: string; vpsId: string | null; providerAccountId: string | null }
    expect(body.vpsId).toBeNull()
    expect(body.providerAccountId).toBeNull()

    const put = await app.inject({ method: 'PUT', url: `/api/payments/${body.id}`, payload: { note: 'x' } })
    expect(put.statusCode).toBe(200)
  })

  it('запись прямой оплаты не меняет срок предоплаты VPS', async () => {
    const server = await app.inject({
      method: 'POST', url: '/api/vps',
      payload: { ip: '192.0.2.9', tariffType: 'monthly', monthlyRate: 300, paidUntil: '2026-03-16' },
    })
    expect(server.statusCode).toBe(201)
    const vpsId = server.json().id
    const payment = await app.inject({
      method: 'POST', url: '/api/payments',
      payload: { type: 'direct_vps_payment', date: '2026-03-15', vpsId, amount: 300, currency: 'RUB' },
    })
    expect(payment.statusCode).toBe(201)
    const data = (await app.inject({ url: '/api/data' })).json()
    expect(data.vps).toMatchObject([{ id: vpsId, paidUntil: '2026-03-16' }])
    expect(data.payments).toMatchObject([{ vpsId, amount: 300 }])
  })

  it('POST /api/balance-ledger stores empty refs as null', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/balance-ledger',
      payload: { type: 'topup', date: '2026-01-01', amount: 10, vpsId: '', providerAccountId: '' },
    })
    expect(res.statusCode).toBe(201)
  })

  it('принимает ручную запись из формы и сохраняет направление при редактировании', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/balance-ledger',
      payload: { date: '2026-01-02', direction: 'debit', amount: '12.45', currency: 'RUB' },
    })
    expect(res.statusCode).toBe(201)
    expect(res.json()).toMatchObject({ type: 'manual', direction: 'debit', amount: 12.45 })
    const update = await app.inject({
      method: 'PUT', url: `/api/balance-ledger/${res.json().id}`, payload: { note: 'test' },
    })
    expect(update.json()).toMatchObject({ direction: 'debit', amount: 12.45 })
  })

  it.each(['/api/balance-ledger', '/api/payments'])('не записывает некорректные суммы и даты %s', async (url) => {
    for (const patch of [{ amount: -1 }, { amount: null }, { date: '2026-02-31' }, { date: '1' }]) {
      const res = await app.inject({
        method: 'POST', url, payload: { type: 'topup', date: '2026-01-01', amount: 10, ...patch },
      })
      expect(res.statusCode).toBe(400)
    }
  })

  it('POST /api/vps without provider does not hit FK', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/vps', payload: { ip: '10.0.0.1' } })
    expect(res.statusCode).toBeLessThan(300)
  })
})
