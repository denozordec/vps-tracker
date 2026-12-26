import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite, MAIN_SPACE_ID } from '@cfdm/db'
import { balanceLedgerRepository, paymentsRepository, settingsRepository } from '@cfdm/db/repositories/snapshot'
import { spacesRepository } from '@cfdm/db/repositories/spaces'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { buildApp } from '../index.js'
import { clearRatesCache } from '../services/rates.js'

vi.mock('../services/scheduler.js', () => ({ restartScheduler: vi.fn() }))

describe('Курсы финансовых операций', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  const date = '2026-03-15'
  const ratesUrl = 'https://rates.test/finance'
  const quote = { base: 'USD', rates: { RUB: 90, EUR: 0.9 }, date }
  const fx = vi.fn(async () => Response.json(quote))
  const charge = { type: 'daily_debit', providerAccountId: 'acc-1', amount: 1, currency: 'USD', date }
  const report = '/api/finance/report?period=3m&today=' + date
  const charts = '/api/finance/charts?today=' + date
  const payments = '/api/payments/journal?limit=1'
  const ledger = '/api/balance-ledger/journal?limit=1'

  async function get(url: string, space = MAIN_SPACE_ID) {
    const reply = await app.inject({ url, headers: { 'x-space-id': space } })
    expect(reply.statusCode, reply.body).toBe(200)
    return reply.json()
  }
  async function post(url: string, payload: object) {
    const reply = await app.inject({ method: 'POST', url, payload })
    expect(reply.statusCode, reply.body).toBe(201)
    return reply.json()
  }
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 2, 15, 12) })
    vi.stubGlobal('fetch', fx.mockReset())
    clearRatesCache()
    resetTestDb()
    seedTestProvider()
    seedTestProviderAccount()
    getSqlite().exec("UPDATE providers SET baseCurrency='RUB',usdRate='90'")
    settingsRepository.upsertForSpace(MAIN_SPACE_ID, { baseCurrency: 'RUB', ratesUrl })
    app = await buildApp()
  })
  afterEach(async () => {
    await app.close()
    closeDb()
    clearRatesCache()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('при смене базы сохраняет исходную пару, дату и источник каждой операции', async () => {
    const original = await post('/api/balance-ledger', { ...charge, direction: 'credit' })
    expect(original).toMatchObject({ fxRate: 90, fxBase: 'RUB', fxSource: 'provider', fxDate: date })
    await post('/api/settings', { baseCurrency: 'EUR' })
    expect(fx).not.toHaveBeenCalled()
    const row = await post('/api/payments', charge)
    expect(row).toMatchObject({ amount: 1, currency: 'USD', fxRate: 0.9, fxBase: 'EUR', fxSource: 'global', fxDate: date })
    for (const mode of ['current', 'historical']) {
      expect(await get(report + '&mode=' + mode)).toMatchObject({ currency: 'EUR', current: { total: 0.9 } })
      expect((await get(charts + '&mode=' + mode)).expenses[2]).toBe(0.9)
    }
    await post('/api/settings', { baseCurrency: 'RUB' })
    expect(balanceLedgerRepository.get(original.id)).toEqual(original)
    expect(paymentsRepository.get(row.id)).toEqual(row)
    expect((await get(report)).current.total).toBe(90)
    expect((await get(report + '&mode=historical')).current).toMatchObject({ total: null, missing: ['USD'] })
    expect(fx).toHaveBeenCalledTimes(1)
  })

  it.each(['RUB', 'USD'])('не ждёт источник для %s с подтверждённой парой, включая график и сортировку', async currency => {
    fx.mockImplementation(async () => {
      await new Promise(resolve => setTimeout(resolve, 200))
      return Response.json(quote)
    })
    await post('/api/payments', { ...charge, currency })
    await post('/api/balance-ledger', { ...charge, currency, direction: 'debit' })
    const value = currency === 'USD' ? 90 : 1
    for (let i = 0; i < 2; i++) {
      expect((await get(report)).current.total).toBe(value * 2)
      expect((await get(charts)).expenses[2]).toBe(value * 2)
      expect((await get(payments + '&sort=amount')).total).toBe(value)
      expect((await get(ledger + '&sort=amount')).total).toBe(-value)
    }
    expect(fx).not.toHaveBeenCalled()
  })

  it('учитывает строки за пределами страницы и разделяет общий запрос только внутри пространства', async () => {
    getSqlite().exec("UPDATE providers SET baseCurrency=NULL")
    for (const row of [charge, { ...charge, amount: 5, currency: 'RUB' }]) {
      paymentsRepository.create(row, row.currency === 'USD' ? 'a' : 'b')
      balanceLedgerRepository.create({ ...row, direction: 'debit' }, row.currency === 'USD' ? 'c' : 'd')
    }
    expect((await get(report + '&mode=historical')).current.total).toBeNull()
    expect((await get(report + '&project=none')).current.count).toBe(0)
    expect(fx).not.toHaveBeenCalled()
    fx.mockImplementationOnce(async () => {
      await new Promise(resolve => setTimeout(resolve, 20))
      return Response.json(quote)
    })
    const [page, movements, summary, annual] = await Promise.all([get(payments), get(ledger), get(report), get(charts)])
    expect(page).toMatchObject({ rows: [{ id: 'b' }], total: 95, missing: 0, recent: { total: 95 } })
    expect(movements).toMatchObject({ rows: [{ id: 'd' }], total: -95, missing: 0 })
    expect(summary.current.total).toBe(190)
    expect(annual.expenses[2]).toBe(190)
    expect(fx).toHaveBeenCalledTimes(1)
    spacesRepository.create({ id: 'other', name: 'Other', slug: 'other' })
    settingsRepository.upsertForSpace('other', { baseCurrency: 'RUB', ratesUrl })
    getSqlite().exec("INSERT INTO payments(id,spaceId,type,date,amount,currency) VALUES ('x','other','daily_debit','2026-03-15',1,'USD')")
    fx.mockResolvedValueOnce(Response.json({ ...quote, rates: { RUB: 70 } }))
    expect((await get(report, 'other')).current.total).toBe(70)
    expect((await get(report)).current.total).toBe(190)
    expect(fx).toHaveBeenCalledTimes(2)
    clearRatesCache()
    expect((await get(payments + '&sort=amount&export=1')).rows[0].id).toBe('a')
    expect(fx).toHaveBeenCalledTimes(3)
  })

  it('показывает пропуск при отказе и исчезновении котировки, сохраняя известную историю', async () => {
    await post('/api/settings', { baseCurrency: 'EUR' })
    fx.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
    const row = await post('/api/payments', charge)
    expect(row).toMatchObject({ fxRate: null, fxBase: 'EUR', fxSource: null, fxDate: date })
    expect((await get(report)).current).toMatchObject({ total: null, missing: ['USD'] })
    expect((await get(report)).current.total).toBe(0.9)
    expect(paymentsRepository.get(row.id)?.fxRate).toBe(0.9)
    vi.setSystemTime(Date.now() + 61_000)
    fx.mockResolvedValueOnce(Response.json({ ...quote, rates: { RUB: 90 } }))
    expect((await get(report)).current).toMatchObject({ total: null, missing: ['USD'] })
    expect(await get(payments)).toMatchObject({ total: null, missing: 1 })
    clearRatesCache()
    expect((await get(report + '&mode=historical')).current.total).toBe(0.9)
    expect(fx).toHaveBeenCalledTimes(4)
  })
})
