import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDb, getSqlite } from '@cfdm/db'
import { paymentsRepository } from '@cfdm/db/repositories/payments'
import { localDateKey } from '@cfdm/shared/utils/paid-until'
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
    for (const arg of ['limit=0', 'limit=101', 'offset=-1', 'sort=oops', 'from=2026-02-31', 'zone=Invalid', 'kind=credit', 'unknown=1']) {
      expect((await app.inject({ url: '/api/payments/journal?' + arg })).statusCode).toBe(400)
    }
  })

  it.each(['payments', 'balance-ledger'])('день в заданной зоне и границы перехода времени в %s', async path => {
    const table = path === 'payments' ? 'payments' : 'balance_ledger'
    const add = getSqlite().prepare(path === 'payments'
      ? "INSERT INTO payments(id,type,date,amount,currency) VALUES (?,'direct_vps_payment',?,?,'RUB')"
      : "INSERT INTO balance_ledger(id,type,date,amount,currency,direction) VALUES (?,'manual',?,?,'RUB','debit')")
    const moscow = '2026-12-25T22:30:00Z'
    add.run('msk', moscow, 90)
    add.run('plain', '2026-12-25', 1)
    add.run('ny', '2026-01-01T00:15:00Z', 200)
    add.run('dst1', '2026-11-01T01:30:00-04:00', 11)
    add.run('dst2', '2026-11-01T01:30:00-05:00', 12)
    add.run('east', '2026-03-01T23:15:00-12:00', 13)
    add.run('west', '2026-03-01T00:15:00+14:00', 14)
    const saved = getSqlite().prepare(`SELECT date,fxDate,fxRate FROM ${table} WHERE id='msk'`).get()
    const day = (date: string, zone?: string) =>
      path + '/journal?from=' + date + '&to=' + date + (zone ? '&zone=' + zone : '')
    const url = day('2026-12-26', 'Europe/Moscow')
    const result = await get(url)
    expect(result).toMatchObject({ matched: 1, total: path === 'payments' ? 90 : -90, rows: [{ id: 'msk', ...saved as object, currentRate: 1, currentBase: 'RUB' }] })
    expect((await get(url + '&export=1')).rows).toEqual(result.rows)
    expect((await get(day('2026-12-25', 'Europe/Moscow'))).rows).toMatchObject([{ id: 'plain' }])
    expect((await get(day('2026-12-25', 'UTC'))).matched).toBe(2)
    expect((await get(day('2025-12-31', 'America/New_York'))).rows).toMatchObject([{ id: 'ny', amount: 200 }])
    expect((await get(day('2026-11-01', 'America/New_York'))).matched).toBe(2)
    expect((await get(day('2026-03-03', 'Pacific/Kiritimati'))).rows).toMatchObject([{ id: 'east' }])
    expect((await get(day('2026-02-27', 'Etc/GMT%2B12'))).rows).toMatchObject([{ id: 'west' }])
    expect((await get(day(localDateKey(new Date(moscow))))).rows).toContainEqual(expect.objectContaining({ id: 'msk' }))
    expect(getSqlite().prepare(`SELECT date,fxDate,fxRate FROM ${table} WHERE id='msk'`).get()).toEqual(saved)
  })

  it.each(['payments', 'balance-ledger'])('подстроки, запятая, фильтры, страницы и весь CSV в %s', async path => {
    const ledger = path === 'balance-ledger'
    const kind = ledger ? 'debit' : 'direct'
    const otherKind = ledger ? 'credit' : 'topup'
    getSqlite().exec(`
      INSERT INTO balance_ledger(id,type,direction,spaceId,date,amount,note)
        VALUES ('hidden','manual','credit','other','2026-01-01',11.25,'ПРОВЕРКА');
      UPDATE payments SET note='ПРОВЕРКА' WHERE spaceId='other';
    `)
    const add = getSqlite().prepare(`INSERT INTO ${ledger ? 'balance_ledger' : 'payments'}
      (id,date,currency,amount,note,providerAccountId,vpsId,${ledger ? 'type,direction' : 'type'})
      VALUES (?, '2026-01-01', ?, 11.25, ?, 'acc-1', 'v', ${ledger ? "'manual'," : ''}?)`)
    for (const id of ['a','b','c','d','e']) add.run(id, id === 'e' ? 'EUR' : 'RUB', 'ПРОВЕРКА %_',
      ledger ? id === 'd' ? 'credit' : 'debit' : id === 'd' ? 'topup' : 'direct_vps_payment')
    add.run('extra', 'RUB', 'Другая запись', ledger ? 'debit' : 'direct_vps_payment')
    const url = path + '/journal?limit=2&account=acc-1&project=Alpha&kind=' + kind +
      '&q=' + encodeURIComponent('оВеР 11,25 test alPh 192.0.2.1 %_')
    const first = await get(url)
    expect(first).toMatchObject({
      counts: { all: 5, [kind]: 4, [otherKind]: 1 }, matched: 4, size: 6, missing: 1, total: null, sums: { [kind]: null },
      rows: [{ currentRate: null, currentBase: 'RUB' }, { currentRate: 1, currentBase: 'RUB' }],
    })
    const rows = [...first.rows, ...(await get(url + '&offset=2')).rows]
    expect(rows.map(row => row.id)).toEqual(['e','c','b','a'])
    expect((await get(url + '&export=1')).rows).toEqual(rows)
    const known = await get(url + '&currency=RUB')
    expect(known).toMatchObject({ matched: 3, total: ledger ? -33.75 : 33.75, sums: { [kind]: 33.75 } })
    expect(await get(path + '/journal?q=' + encodeURIComponent('проверка'))).toMatchObject({ matched: 5 })
    expect(await get(path + '/journal?q=' + encodeURIComponent(ledger ? 'спИСание RUB' : 'Оплата VPS RUB'))).toMatchObject({ matched: 4 })
    expect(await get(path + '/journal?q=' + encodeURIComponent('нет%_'))).toMatchObject({ matched: 0, total: 0, missing: 0, rows: [] })
  })

  it('считает сальдо исходных сумм без промежуточного округления, пропускает строки без направления', async () => {
    getSqlite().exec(`
      UPDATE providers SET usdRate='90.005',baseCurrency='RUB';
      INSERT INTO balance_ledger(id,type,date,providerAccountId,amount,currency,direction)
        VALUES ('legacy','manual','2026-03-01','acc-1',999,'RUB',NULL),
               ('a','manual','2026-03-02','acc-1',1,'USD','debit'),
               ('b','manual','2026-03-03','acc-1',0.006,'RUB','credit'),
               ('c','manual','2026-03-04','acc-1',0.006,'RUB','credit');
    `)
    for (const limit of [1, 50]) {
      expect(await get('balance-ledger/journal?limit=' + limit)).toMatchObject({
        matched: 4, missing: 0, counts: { credit: 2, debit: 1 }, sums: { credit: 0.01, debit: 90.01 }, total: -89.99,
      })
    }
    expect((await get('balance-ledger/journal?kind=debit&export=1')).rows).toMatchObject([
      { amount: 1, currentRate: 90.005, currentBase: 'RUB' },
    ])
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
