import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite, withFinanceSource } from '@cfdm/db'
import { resetTestDb } from '@cfdm/db/test-setup'
import { spacesRepository } from '@cfdm/db/repositories/spaces'
import { buildApp } from '../index.js'

describe('finance report boundaries and exports', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  const report = '/api/finance/report?period=3m&today=2026-12-26'
  const charts = '/api/finance/charts?today=2026-12-26&year='
  const get = async (url: string, space = 'space-main') => {
    const res = await app.inject({ url, headers: { 'x-space-id': space } })
    expect(res.statusCode, res.body).toBe(200)
    return res.json()
  }
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 26, 12) })
    resetTestDb()
    app = await buildApp()
    getSqlite().exec(`
      UPDATE settings SET baseCurrency='RUB',ratesUrl='';
      INSERT INTO providers(id,name,baseCurrency,usdRate) VALUES ('p','P','RUB','90.005');
      INSERT INTO provider_accounts(id,providerId,name,currency) VALUES ('a','p','A','USD'),('b','p','B','USD');
      INSERT INTO server_projects(id,name) VALUES ('s','Site');
      INSERT INTO vps(id,providerAccountId,providerId,projectId,ip) VALUES ('v','a','p','s','192.0.2.1');`)
  })
  afterEach(async () => { await app.close(); closeDb(); vi.useRealTimers() })

  it('resolves mirrors in either order before filtering years, months, projects and service dates', async () => {
    getSqlite().exec(`
      INSERT INTO payments(id,type,date,amount,currency,providerAccountId) VALUES
        ('mirror','daily_debit','2025-12-31',120,'RUB','a'),
        ('reverse','daily_debit','2026-10-01',50,'RUB','a'),
        ('future','daily_debit','2027-01-05',13,'RUB','a');
      INSERT INTO balance_ledger(id,type,date,amount,currency,providerAccountId,vpsId,direction,serviceFrom,serviceUntil) VALUES
        ('mirror','manual','2026-01-01',120,'RUB','a','v','debit','2025-12-01','2026-01-01'),
        ('reverse','manual','2025-09-30',50,'RUB','a','v','debit','2026-10-01','2026-11-01'),
        ('future','manual','2026-11-01',13,'RUB','a','v','debit',NULL,NULL);`)
    const y25 = await get(charts + '2025')
    const y26 = await get(charts + '2026')
    expect(y25.expenses[11]).toBe(120)
    expect(y25.expenseCount).toBe(1)
    expect(y26.expenses[0]).toBe(0)
    expect(y26.expenses.slice(9)).toEqual([50,13,0])
    expect(y26.expenseCount).toBe(2)
    expect((await get(report.replace('3m','all') + '&project=s')).current).toMatchObject({ total: 183, count: 3 })
    const short = report + '&project=s'
    expect((await get(short)).current).toMatchObject({ total: 63, count: 2 })
    for (const detail of ['1','current']) {
      expect(await get(short + '&detail=' + detail)).toMatchObject({
        payments: [{ id:'reverse', date:'2026-10-01', vpsId:'v', serviceFrom:'2026-10-01', serviceUntil:'2026-11-01' }],
        balanceLedger: [{ id:'future', date:'2026-11-01' }],
      })
    }
    expect((await get('/api/payments/journal')).size).toBe(3)
    expect((await get('/api/balance-ledger/journal')).size).toBe(3)
  })

  it('does not suppress an unmatched debit across account, direction, ID or space boundaries', async () => {
    spacesRepository.create({ id:'other', name:'other', slug:'other' })
    getSqlite().exec(`
      INSERT INTO payments(id,type,date,amount,currency,providerAccountId,spaceId) VALUES
        ('other','daily_debit','2024-12-31',120,'RUB','a','space-main'),
        ('account','daily_debit','2024-12-31',120,'RUB','b','space-main'),
        ('direction','topup','2024-12-31',120,'RUB','a','space-main'),
        ('space','daily_debit','2024-12-31',120,'RUB',NULL,'other');
      INSERT INTO balance_ledger(id,type,date,amount,currency,providerAccountId,direction) VALUES
        ('one','manual','2026-12-01',1,'RUB','a','debit'),
        ('account','manual','2026-12-01',2,'RUB','a','debit'),
        ('direction','manual','2026-12-01',3,'RUB','a','debit'),
        ('space','manual','2026-12-01',4,'RUB',NULL,'debit');`)
    expect((await get(report)).current).toMatchObject({ count:4, total:10 })
    expect((await get(charts + '2026')).expenses[11]).toBe(10)
  })

  it.each(['payments','balance_ledger'])('normalizes %s days and year options without changing the historical quote', async table => {
    const extra = table === 'payments' ? '' : ',direction'
    const debit = table === 'payments' ? '' : ",'debit'"
    const write = getSqlite().prepare(`INSERT INTO ${table}(id,type,date,amount,currency,fxRate,fxBase,fxDate,fxSource${extra})
      VALUES (?, 'daily_debit', ?, ?, 'USD', 2, 'RUB', ?, 'provider'${debit})`)
    withFinanceSource('restore', () => write.run('ny','2026-01-01T00:15:00Z',100,'2026-01-01'))
    const ny = await get(charts + '2025&zone=America/New_York&mode=historical')
    expect(ny.years).toEqual([2025])
    expect(ny.expenses[11]).toBe(200)
    withFinanceSource('restore', () => {
      write.run('moscow','2026-12-25T22:30:00Z',45,'2026-12-25')
      write.run('plain','2026-12-25',1,'2026-12-25')
      write.run('dst','2026-03-08T03:30:00+01:00',3,'2026-03-08')
      write.run('east','2025-12-31T23:15:00-03:00',4,'2025-12-31')
    })
    const rows = async (zone: string) => {
      const data = await get(report.replace('3m','all') + '&mode=historical&detail=current&zone=' + zone)
      return Object.fromEntries([...data.payments,...data.balanceLedger].map(row => [row.id, row]))
    }
    expect(await rows('Europe/Moscow')).toMatchObject({
      moscow: { date:'2026-12-26', fxDate:'2026-12-25', fxRate:2 }, plain: { date:'2026-12-25' }, east: { date:'2026-01-01' },
    })
    expect((await rows('UTC')).moscow.date).toBe('2026-12-25')
    expect(await rows('America/New_York')).toMatchObject({ ny:{date:'2025-12-31'}, dst:{date:'2026-03-07'}, plain:{date:'2026-12-25'} })
    expect((await get(charts + '2026&mode=historical&zone=Europe/Moscow')).expenses[11]).toBe(92)
  })

  it.each([100,107,109])('rounds %i exact decimal products only after grouping', async n => {
    const write = getSqlite().prepare(`INSERT INTO payments(id,type,date,amount,currency,providerAccountId)
      VALUES (?, 'daily_debit','2026-12-26',1,'USD','a')`)
    for (let i=0; i<n; i++) write.run(String(i))
    const expected = Number((BigInt(n) * 90005n + 5n) / 10n) / 100
    for (const mode of ['current','historical']) {
      const res = await get(report + '&mode=' + mode)
      expect(res.current.total).toBe(expected)
      expect(res.trend[2].amount).toBe(expected)
      expect(res.providers[0].expense).toBe(expected)
      expect((await get(charts + '2026&mode=' + mode)).expenses[11]).toBe(expected)
    }
    for (const limit of [1,50]) expect((await get('/api/payments/journal?limit=' + limit)).total).toBe(expected)
  })

  it('keeps the overall total independent from rounded types, signs and input order', async () => {
    const db = getSqlite()
    db.exec(`UPDATE providers SET eurRate='10';
      INSERT INTO payments(id,type,date,amount,currency,providerAccountId) VALUES
        ('usd','daily_debit','2026-12-26',1,'USD','a'),
        ('usd2','monthly_debit','2026-12-26',1,'USD','a'),
        ('eur','daily_debit','2026-12-26',-0.5,'EUR','a'),
        ('rub','daily_debit','2026-12-26',0.1,'RUB','a'),
        ('rub2','daily_debit','2026-12-26',0.2,'RUB','a');`)
    for (const mode of ['current','historical']) {
      const summary = await get(report + '&mode=' + mode)
      expect(summary.current.total).toBe(175.31)
      expect(summary.paymentTotal).toBe(175.31)
      expect(summary.paymentTypes.map((row: { amount: number }) => row.amount).sort()).toEqual([85.31,90.01])
      expect((await get(charts + '2026&mode=' + mode)).expenses[11]).toBe(175.31)
      expect((await get('/api/payments/journal?limit=1')).total).toBe(175.31)
      db.exec('UPDATE payments SET rowid=-rowid')
    }
  })

  it('protects current-only export by revision, filters and space', async () => {
    getSqlite().exec(`INSERT INTO payments(id,type,date,amount,currency,providerAccountId,vpsId) VALUES
      ('before','daily_debit','2026-09-10',10,'RUB','a','v'),
      ('selected','daily_debit','2026-10-10',5,'RUB','a','v'),
      ('outside','daily_debit','2026-11-10',15,'RUB','b',NULL)`)
    const url = report + '&project=s'
    const full = await get(url + '&detail=1')
    expect(full.payments).toHaveLength(2)
    const current = url + '&detail=current'
    const subset = await get(current)
    expect(subset.payments).toMatchObject([{ id:'selected', amount:5 }])
    expect(subset).not.toHaveProperty('revision')
    const check = current + '&revision=' + full.revision
    expect(await get(check)).toEqual({ unchanged:true })
    expect(await get(url + '&detail=1&revision=' + full.revision)).toEqual({ unchanged:true })
    expect((await get(check + '&mode=historical')).payments).toHaveLength(1)
    expect((await get(check.replace('project=s','project=missing'))).payments).toEqual([])
    spacesRepository.create({ id:'other', name:'other', slug:'other' })
    expect((await get(check, 'other')).payments).toEqual([])
    getSqlite().exec("UPDATE payments SET amount=7 WHERE id='selected'")
    expect((await get(check)).payments).toMatchObject([{ id:'selected', amount:7 }])
  })
})
