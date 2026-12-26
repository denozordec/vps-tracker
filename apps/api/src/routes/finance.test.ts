import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite } from '@cfdm/db'
import { resetTestDb } from '@cfdm/db/test-setup'
import { spacesRepository } from '@cfdm/db/repositories/spaces'
import { buildApp } from '../index.js'

describe('Finance summaries', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  const report = '/api/finance/report?period=3m&today=2026-03-15'
  const charts = '/api/finance/charts?today=2026-03-15&year=2026'
  const get = async (url: string, space = 'space-main') => {
    const res = await app.inject({ url, headers: { 'x-space-id': space } })
    expect(res.statusCode, res.body).toBe(200)
    return res.json()
  }
  beforeEach(async () => {
    resetTestDb()
    app = await buildApp()
    getSqlite().exec(`
      UPDATE settings SET baseCurrency='RUB',ratesUrl='';
      INSERT INTO providers(id,name,baseCurrency,usdRate) VALUES ('p','P','RUB','90');
      INSERT INTO provider_accounts(id,providerId,name,currency) VALUES ('a','p','A','RUB');
      INSERT INTO server_projects(id,name) VALUES ('s','Site');
      INSERT INTO vps(id,providerAccountId,providerId,projectId,ip) VALUES ('v','a','p','s','192.0.2.1');
      INSERT INTO payments(id,type,date,amount,currency,providerAccountId) VALUES
        ('old','direct_vps_payment','2024-01-02',77,'RUB','a'),
        ('before','direct_vps_payment','2025-09-30',100,'RUB','a'),
        ('prev','direct_vps_payment','2025-10-01',10,'RUB','a'),
        ('late','direct_vps_payment','2025-12-16',900,'RUB','a'),
        ('charge','daily_debit','2026-03-15',120,'RUB','a'),
        ('top','topup','2026-03-01',800,'RUB','a'),
        ('future','daily_debit','2026-03-16',30,'RUB','a');
      INSERT INTO balance_ledger(id,type,date,amount,currency,providerAccountId,vpsId,direction) VALUES
        ('charge','manual','2026-03-15',120,'RUB','a','v','debit'),
        ('unlinked','manual','2026-01-01',1,'USD','a',NULL,'debit');
    `)
  })
  afterEach(async () => { vi.unstubAllGlobals(); await app.close(); closeDb() })

  it('limits both periods, deduplicates debit, scopes by VPS and exposes detail only explicitly', async () => {
    const summary = await get(report)
    expect(summary).toMatchObject({ current: { total: 210, count: 2 }, previous: { total: 10 }, selectedRows: 6, operationCount: 3 })
    expect(summary).not.toHaveProperty('payments')
    expect(summary.types).toHaveLength(2)
    expect((await get(report + '&project=s')).current.total).toBe(120)
    expect((await get(report + '&project=unrelated')).operationCount).toBe(0)
    const details = await get(report + '&project=s&detail=1')
    expect(details.payments).toMatchObject([{ id: 'charge', vpsId: 'v' }])
    expect(details.balanceLedger).toEqual([])
    for (const [period, expected] of [['6m',1120],['12m',1220],['all',1297]]) {
      expect((await get(report.replace('3m',String(period)))).current.total).toBe(expected)
    }
    const graph = await get(charts)
    expect(graph.payments[2]).toBe(920)
    expect(graph.expenses.slice(0, 3)).toEqual([90, 0, 120])
    expect(graph.expenseCount).toBe(2)
    const past = await get(charts.replace('year=2026', 'year=2024'))
    expect(past.years).toEqual([2024, 2025, 2026])
    expect(past.expenses[0]).toBe(77)
  })

  it('keeps the recorded base for a legacy identity rate and reports partial tariff coverage', async () => {
    getSqlite().exec(`
      UPDATE payments SET currency=NULL,fxBase='RUB',fxRate=1,fxDate=date,fxSource='identity' WHERE id='charge';
      UPDATE vps SET status='active',currency='RUB',tariffType='monthly',monthlyRate=300 WHERE id='v';
      INSERT INTO vps(id,ip,status,tariffType,monthlyRate,currency) VALUES ('unknown','192.0.2.2','active','monthly',NULL,'RUB');
    `)
    const detail = await get(report + '&mode=historical&project=s&detail=1')
    expect(detail.payments[0]).toMatchObject({ fxSource: 'identity', fxBase: 'RUB', fxRate: 1 })
    expect((await get(report + '&mode=historical&project=s')).current.total).toBe(120)
    const stats = await get('/api/dashboard/stats')
    expect(stats.coverage).toMatchObject({ total: 2, included: 1, percent: 50, partialAmount: 300, missing: { rate: ['unknown'] } })
  })

  it('respects calendar boundaries for ISO timestamps, month end and date-only values', async () => {
    getSqlite().exec("INSERT INTO payments(id,type,date,amount,currency) VALUES ('iso','daily_debit','2026-03-15T21:30:00Z',42,'RUB')")
    expect((await get(report + '&zone=Asia/Tokyo')).current.total).toBe(210)
    expect((await get(report + '&zone=America/New_York')).current.total).toBe(252)
    expect((await get(report.replace('2026-03-15','2024-05-31'))).previous.end).toBe('2024-02-29')
    for (const url of [report + '&zone=bad',report.replace('3m','300m'),report.replace('03-15','02-31')]) {
      expect((await app.inject({ url })).statusCode).toBe(400)
    }
  })

  it('separates cache by space and inputs, evicts old and changed results', async () => {
    const first = await app.inject({ url: report })
    expect(first.headers['x-finance-cache']).toBe('miss')
    const next = await app.inject({ url: report })
    expect(next.headers['x-finance-cache']).toBe('hit')
    expect(next.json()).toEqual(first.json())
    spacesRepository.create({ id:'other', name:'other', slug:'other' })
    expect((await get(report, 'other')).current.count).toBe(0)
    getSqlite().exec("UPDATE providers SET usdRate='100' WHERE id='p'")
    expect((await get(report)).current.total).toBe(220)
    getSqlite().exec("UPDATE balance_ledger SET amount=2 WHERE id='unlinked'")
    expect((await get(report)).current.total).toBe(320)
    expect((await get(report.replace('03-15','03-16'))).current.total).toBe(350)
    for (let i=0; i<65; i++) await get(report + '&project=p' + i)
    expect((await app.inject({ url: report })).headers['x-finance-cache']).toBe('miss')
  })

  it('retries failed rates, distinguishes missing FX and stored historical values', async () => {
    const db = getSqlite()
    db.exec("UPDATE settings SET ratesUrl='https://fx.example.test/rates'; UPDATE providers SET usdRate=''")
    const fx = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(new Response(JSON.stringify({base:'USD', rates:{RUB:95}})))
    vi.stubGlobal('fetch',fx)
    expect((await get(report)).current).toMatchObject({total:null,missing:['USD']})
    const replies = await Promise.all([get(report),get(report)])
    expect(replies[0].current.total).toBe(215)
    expect(replies[1]).toEqual(replies[0])
    expect(fx).toHaveBeenCalledTimes(2)
    db.exec("UPDATE balance_ledger SET fxBase='RUB',fxRate=90 WHERE id='unlinked'")
    expect((await get(report + '&mode=historical')).current.total).toBe(210)
  })
})
