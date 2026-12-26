import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite, listTariffHistory, MAIN_SPACE_ID, runWithSpace } from '@cfdm/db'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { balanceLedgerRepository, getSnapshot, paymentsRepository, providerAccountsRepository,
  settingsRepository, vpsRepository } from '@cfdm/db/repositories/snapshot'
import { spacesRepository } from '@cfdm/db/repositories/spaces'
import { transactionAmounts } from '@cfdm/shared/utils/finance'
import { calendarCost, tariffIntervals } from '@cfdm/shared/utils/planning'
import { buildApp } from '../index.js'
import { billmanagerAdapter } from '../services/providers/billmanager-adapter.js'
import { runAccountSync } from '../services/providers/sync-job.js'

vi.mock(import('../services/billmanager/operations.js'), async (original) => ({
  ...await original(),
  fetchVds: async () => [{
    id: '101', ip: '192.0.2.2', domain: 'test.example', item_status: 'Активен',
    item_status_orig: '2', cost: '300 RUB / Месяц',
  }],
  fetchPayments: async () => [],
  fetchDashboardInfo: async () => ({ balance: 0, currency: 'RUB', enoughmoneyto: '', realbalance: '0' }),
}))

describe('Финансовая история', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  const date = '2026-04-01'
  const payment = { type: 'daily_debit', providerAccountId: 'acc-1', amount: 10, currency: 'USD', date }

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 3, 1, 12))
    vi.stubEnv('AUTH_AUDIT_INGEST_SECRET', '')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    resetTestDb()
    seedTestProvider()
    getSqlite().exec("UPDATE providers SET baseCurrency='RUB'")
    seedTestProviderAccount()
    settingsRepository.upsertForSpace(MAIN_SPACE_ID, { baseCurrency: 'RUB', ratesUrl: 'https://rates.test/history' })
    spacesRepository.create({ id: 'other', name: 'Other', slug: 'other' })
    app = await buildApp()
  })

  afterEach(async () => {
    await app.close()
    closeDb()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('фиксирует курс хостера на дату операции и сбрасывает его только при смене условий', async () => {
    getSqlite().exec("UPDATE providers SET usdRate = '90,00'")
    const row = (await app.inject({ method: 'POST', url: '/api/payments', payload: payment })).json()
    expect(row).toMatchObject({ fxRate: 90, fxSource: 'provider', fxDate: date, fxBase: 'RUB' })
    paymentsRepository.addSynced('bm', [{ ...payment, externalId: '1', note: null, vpsId: null }])
    expect(paymentsRepository.get('pay-bm-acc-1-1')?.fxRate).toBe(90)
    getSqlite().exec("UPDATE providers SET usdRate = '100'")
    const saved = paymentsRepository.update(row.id, { note: 'Оплачено' })!
    const snapshot = getSnapshot()
    expect(transactionAmounts(snapshot, null, 'historical').transactionValue(saved)).toBe(900)
    expect(transactionAmounts(snapshot, null, 'current').transactionValue(saved)).toBe(1000)
    settingsRepository.upsertForSpace(MAIN_SPACE_ID, { baseCurrency: 'EUR' })
    expect(transactionAmounts(getSnapshot(), null, 'historical').transactionValue(saved)).toBeNaN()
    const corrected = paymentsRepository.update(row.id, { date: '2026-03-31' })
    expect(corrected).toMatchObject({ fxRate: null, fxSource: null, fxDate: '2026-03-31' })
  })

  it('закрывает пробел общим курсом только за известную дату и в своём пространстве', async () => {
    const ledger = balanceLedgerRepository.create({ ...payment, type: 'manual', direction: 'debit' })
    expect(ledger.fxRate).toBeNull()
    const other = runWithSpace('other', () => {
      settingsRepository.upsertForSpace('other', { baseCurrency: 'RUB' })
      return paymentsRepository.create({ ...payment, providerAccountId: null })
    })
    const fetch = vi.fn(async () => Response.json({ base: 'USD', date, rates: { RUB: 90 } }))
    vi.stubGlobal('fetch', fetch)
    expect((await app.inject({ url: '/api/rates-proxy' })).statusCode).toBe(200)
    expect(balanceLedgerRepository.get(ledger.id)).toMatchObject({ fxRate: 90, fxSource: 'global' })
    expect(runWithSpace('other', () => paymentsRepository.get(other.id))?.fxRate).toBeNull()
    vi.setSystemTime(new Date(2026, 3, 2, 12))
    getSqlite().exec("UPDATE providers SET usdRate = '100'")
    expect(paymentsRepository.create(payment)).toMatchObject({ fxRate: 90, fxDate: date, fxSource: 'global' })
    expect(paymentsRepository.create({ ...payment, date: '2026-03-31' }).fxRate).toBeNull()
    fetch.mockResolvedValueOnce(Response.json({ base: 'USD', date, rates: { RUB: 95 } }))
    await app.inject({ url: '/api/rates-proxy' })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(balanceLedgerRepository.get(ledger.id)?.fxRate).toBe(90)
  })

  it('хранит полуинтервалы по VPS, ограничивает исправление следующей ценой и проверяет пространство', async () => {
    const server = vpsRepository.create({ tariffType: 'daily', currency: 'RUB', dailyRate: 10 })
    const paid = paymentsRepository.create({ ...payment, vpsId: server.id })
    vi.setSystemTime(new Date(2026, 3, 11))
    vpsRepository.update(server.id, { dailyRate: 15 })
    vi.setSystemTime(new Date(2026, 4, 1))
    vpsRepository.update(server.id, { dailyRate: 20 })
    const url = '/api/tariff-history/' + server.id
    const payload = { effectiveFrom: '2026-04-11', tariffType: 'daily', dailyRate: 15, currency: 'RUB' }
    const put = (dailyRate: number) => app.inject({ method: 'PUT', url, payload: { ...payload, dailyRate } })
    expect((await put(17)).json()).toMatchObject({ dailyRate: 17 })
    expect((await put(15)).statusCode).toBe(200)
    const headers = { 'x-space-id': 'other' }
    expect((await app.inject({ method: 'PUT', url, payload, headers })).statusCode).toBe(404)
    expect((await app.inject({ url: '/api/tariff-history', headers })).json()).toEqual([])
    const history = (await app.inject({ url: '/api/tariff-history?vpsId=' + server.id })).json()
    expect(history).toHaveLength(3)
    const intervals = tariffIntervals(history, new Date(2026, 3, 1), new Date(2026, 4, 1))
    expect(intervals.map(i => calendarCost(i.change, i.start, i.end))).toEqual([100, 300])
    expect(vpsRepository.get(server.id)?.dailyRate).toBe(20)
    expect(paymentsRepository.get(paid.id)).toEqual(paid)
    const future = { ...payload, effectiveFrom: '2026-05-02' }
    expect((await app.inject({ method: 'PUT', url, payload: future })).statusCode).toBe(400)
    const current = { ...payload, effectiveFrom: '2026-05-01', dailyRate: 25 }
    expect((await app.inject({ method: 'PUT', url, payload: current })).statusCode).toBe(200)
    expect(vpsRepository.get(server.id)?.dailyRate).toBe(25)
  })

  it('повторный синк BILLmanager сохраняет ручную ставку и не добавляет интервал с той же ценой', async () => {
    const account = providerAccountsRepository.getWithCredentials('acc-1')!
    const sync = () => runAccountSync(billmanagerAdapter, {
      ...account, apiBaseUrl: 'https://test.example', apiCredentials: 'a:b', apiType: 'billmanager',
    }, { skipTariffs: true })
    await sync()
    const [server] = vpsRepository.list()
    expect(listTariffHistory(MAIN_SPACE_ID)).toMatchObject([{ source: 'sync', monthlyRate: 300 }])
    vi.setSystemTime(new Date(2026, 3, 2))
    await sync()
    vpsRepository.update(server.id, { monthlyRate: 450 })
    vi.setSystemTime(new Date(2026, 3, 3))
    await sync()
    expect(listTariffHistory(MAIN_SPACE_ID)).toMatchObject([
      { source: 'sync', monthlyRate: 300, effectiveFrom: date },
      { source: 'manual', monthlyRate: 450, effectiveFrom: '2026-04-02' },
    ])
  })

  it('импорт прежнего клиента сохраняет историю, курс и связь с планом, конфликт пространства откатывает импорт', async () => {
    const vps = { id: 'legacy', tariffType: 'daily', currency: 'RUB', dailyRate: 10 }
    vpsRepository.create(vps, vps.id)
    getSqlite().exec(`
      UPDATE providers SET usdRate = '90';
      INSERT INTO financial_plans (id,spaceId,providerAccountId,vpsId,kind,type,date,amount,currency)
        VALUES ('f','space-main','acc-1','legacy','payment','daily_debit','2026-05-01',10,'USD');
    `)
    paymentsRepository.create({ ...payment, vpsId: vps.id }, 'old')
    vi.setSystemTime(new Date(2026, 3, 2))
    const payload = {
      vps: [{ ...vps, dailyRate: 15 }],
      payments: [{ ...payment, id: 'old', vpsId: vps.id }, { ...payment, id: 'import' }],
    }
    const url = '/api/migrate'
    expect((await app.inject({ method: 'POST', url, payload })).statusCode).toBe(200)
    expect(listTariffHistory(MAIN_SPACE_ID)).toMatchObject([{ dailyRate: 10 }, { dailyRate: 15, source: 'migration' }])
    expect(getSqlite().prepare('SELECT vpsId FROM financial_plans').pluck().get()).toBe(vps.id)
    expect(paymentsRepository.get('old')?.fxRate).toBe(90)
    expect(paymentsRepository.get('import')?.fxRate).toBeNull()
    runWithSpace('other', () => vpsRepository.create({}, 'foreign'))
    const conflict = { vps: [vps, { id: 'foreign' }] }
    expect((await app.inject({ method: 'POST', url, payload: conflict })).statusCode).toBe(409)
    const invalidLink = { payments: [{ ...payment, id: 'old', vpsId: 'foreign' }] }
    expect((await app.inject({ method: 'POST', url, payload: invalidLink })).statusCode).toBe(409)
    expect(paymentsRepository.get('old')?.vpsId).toBe(vps.id)
    expect(vpsRepository.get(vps.id)?.dailyRate).toBe(15)
  })
})
