import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDb, getSqlite } from '@cfdm/db'
import { paymentsRepository } from '@cfdm/db/repositories/payments'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { buildApp } from '../index.js'

describe('Журналы и финансовые планы', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  beforeEach(async () => {
    resetTestDb()
    seedTestProvider()
    seedTestProviderAccount()
    getSqlite().exec(`
      UPDATE settings SET baseCurrency='RUB';
      INSERT INTO vps (id,providerAccountId,ip,project) VALUES ('v','acc-1','192.0.2.1','Alpha');
      INSERT INTO spaces(id,name,slug,createdAt) VALUES ('other','Other','other','2026-01-01');
      INSERT INTO payments(id,spaceId,date,type,currency,amount) VALUES ('hidden','other','2026-01-01','topup','EUR',1000);
    `)
    app = await buildApp()
  })
  afterEach(async () => { await app.close(); closeDb() })

  const payment = { providerAccountId: 'acc-1', amount: 10, currency: 'RUB', date: '2026-01-01', type: 'topup' }
  const get = async (url: string) => {
    const res = await app.inject({ url: '/api/' + url })
    expect(res.statusCode, res.body).toBe(200)
    return res.json()
  }
  it('обходит одинаковые даты без повторов и обновляет итоги после изменения и удаления', async () => {
    for (let n = 0; n < 7; ++n) paymentsRepository.create({ ...payment, id: 'p' + n, note: 'Оплата', vpsId: 'v' })
    paymentsRepository.create({ ...payment, id: 'p7', type: 'daily_debit', vpsId: 'v', note: 'Оплата' })
    const filter = 'payments/journal?limit=3&kind=topup&from=2026-01-01&to=2026-01-01&currency=RUB' +
      '&account=acc-1&provider=prov-1&vps=v&project=Alpha&q=' + encodeURIComponent('опЛАТа 192.0.2.1 test')
    const ids: string[] = []
    for (const offset of [0, 3, 6]) {
      const page = await get(filter + '&offset=' + offset)
      expect(page).toMatchObject({ counts: { all: 8, charges: 1, topup: 7 }, size: 8, total: 70, matched: 7 })
      ids.push(...page.rows.map((r: { id: string }) => r.id))
    }
    expect(ids).toEqual(['p6','p5','p4','p3','p2','p1','p0'])
    expect((await get(filter + '&export=1')).rows).toHaveLength(7)
    expect(await get('payments')).toHaveLength(8)
    expect((await app.inject({ method: 'PUT', url: '/api/payments/p1', payload: { amount: 5 } })).statusCode).toBe(200)
    expect((await app.inject({ method: 'DELETE', url: '/api/payments/p3' })).statusCode).toBe(204)
    expect(await get(filter)).toMatchObject({ total: 55, matched: 6 })
    paymentsRepository.create({ ...payment, id: 'eur', currency: 'EUR' })
    expect(await get('payments/journal?limit=1&sort=amount')).toMatchObject({ total: null, missing: 1 })
    for (const arg of ['limit=0', 'limit=101', 'offset=-1', 'sort=oops', 'from=2026-02-31', 'kind=credit', 'unknown=1']) {
      expect((await app.inject({ url: '/api/payments/journal?' + arg })).statusCode).toBe(400)
    }
  })

  it('не учитывает просроченный план пополнения и проводит его ровно один раз', async () => {
    const url = '/api/financial-plans'
    const payload = { kind: 'ledger', date: '2030-01-01', providerAccountId: 'acc-1', amount: 3000, currency: 'RUB', direction: 'credit' }
    const create = async () => {
      const res = await app.inject({ method: 'POST', url, payload })
      expect(res.statusCode, res.body).toBe(201)
      return url + '/' + res.json().id
    }
    const first = await create()
    const res = await app.inject({ method: 'PUT', url: first, payload: { date: '2020-03-01' } })
    expect(res.json()).toMatchObject({ status: 'planned', amount: 3000, date: '2020-03-01' })
    expect(await get('balance-ledger/journal?status=planned')).toMatchObject({ total: 3000 })
    expect(await get('balance-ledger')).toEqual([])
    expect((await app.inject({ method: 'POST', url: first + '/cancel' })).json().status).toBe('cancelled')
    expect(await get('financial-plans?status=planned')).toEqual([])
    expect(await get('balance-ledger/journal?status=cancelled')).toMatchObject({ total: 3000 })
    const actual = { amount: 2999, date: '2020-03-02' }
    const confirm = (id: string) => app.inject({ method: 'POST', url: id + '/confirm', payload: actual })
    expect((await confirm(first)).statusCode).toBe(409)
    const second = await create()
    const results = await Promise.all([confirm(second), confirm(second)])
    expect(results[0].json().postedId).toBe(results[1].json().postedId)
    expect(await get('balance-ledger')).toMatchObject([actual])
    expect(await get('balance-ledger/journal?kind=credit')).toMatchObject({ total: 2999, matched: 1 })
  })

  it('связывает факт хостера по явному ID до или после ручного проведения', async () => {
    const payload = { ...payment, type: 'provider_balance_topup', kind: 'payment' }
    const url = '/api/financial-plans'
    const create = async () => (await app.inject({ method: 'POST', url, payload })).json().id
    const confirm = (id: string, postedId?: string) => app.inject({ method: 'POST', url: url + '/' + id + '/confirm',
      payload: { date: payment.date, amount: 10, postedId } })
    const id = await create()
    expect((await confirm(id)).statusCode).toBe(200)
    paymentsRepository.addSynced('bm', [{ ...payment, vpsId: null, note: '', externalId: '238' }])
    const postedId = 'pay-bm-acc-1-238'
    expect((await confirm(id, 'hidden')).statusCode).toBe(409)
    expect((await confirm(id, postedId)).json().postedId).toBe(postedId)
    expect((await confirm(id, postedId)).statusCode).toBe(200)
    expect(await get('payments')).toMatchObject([{ id: postedId }])
    const next = await create()
    expect((await confirm(next, postedId)).statusCode).toBe(409)
    const another = paymentsRepository.create(payment)
    expect((await confirm(next, another.id)).json().postedId).toBe(another.id)
    expect(await get('payments')).toHaveLength(2)
  })

  it.each(['payments', 'balance-ledger'])('валидирует полный и частично изменённый период услуги в %s', async path => {
    const payload = { ...payment, serviceFrom: '2026-01-01', serviceUntil: '2026-02-28' }
    const url = '/api/' + path
    const row = (await app.inject({ method: 'POST', url, payload })).json()
    expect(row).toMatchObject({ serviceFrom: payload.serviceFrom, serviceUntil: payload.serviceUntil })
    expect((await app.inject({ method: 'PUT', url: url + '/' + row.id, payload: { serviceFrom: '2026-03-01' } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'POST', url, payload: { ...payment, serviceUntil: '2026-01-31' } })).statusCode).toBe(400)
    expect((await app.inject({ method: 'POST', url, payload: { ...payment, status: 'planned' } })).statusCode).toBe(400)
  })
})
