import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite, MAIN_SPACE_ID } from '@cfdm/db'
import { balanceLedgerRepository } from '@cfdm/db/repositories/balance-ledger'
import { settingsRepository } from '@cfdm/db/repositories/settings'
import { spacesRepository } from '@cfdm/db/repositories/spaces'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { ledgerBalances, localDateKey, paidUntilDates } from '@cfdm/shared/utils/paid-until'
import cases from '../../../../packages/shared/test/finance-parity.json' with { type: 'json' }
import { buildApp } from '../index.js'
import * as engine from '../services/notifications/engine.js'
import { buildPaymentExpiryNotification } from '../services/notifications/rules.js'
import { resetSchedulerState, runNotificationTick } from '../services/scheduler.js'

const { server, expected, fleet } = cases
const today = new Date(cases.today + 'T23:59:59')

describe('Финансовые показатели на общих примерах API и веб-клиента', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: today })
    resetTestDb()
    resetSchedulerState()
    seedTestProvider()
    getSqlite().exec("UPDATE providers SET baseCurrency='RUB'")
    seedTestProviderAccount()
    settingsRepository.upsertForSpace(MAIN_SPACE_ID, { baseCurrency: 'RUB', ratesUrl: '', notifyPaymentExpiryEnabled: true })
    getSqlite().prepare(`INSERT INTO vps (id,providerId,providerAccountId,status,currency,tariffType,dailyRate)
      VALUES (@id,@providerId,@providerAccountId,'active',@currency,'daily',@dailyRate)`).run(server)
    app = await buildApp()
  })
  afterEach(async () => {
    await app.close()
    resetSchedulerState()
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    closeDb()
  })

  async function get(url: string) {
    const reply = await app.inject({ url })
    expect(reply.statusCode, reply.body).toBe(200)
    return reply.json()
  }

  it('сохраняет журнал полностью, сверяет SQL с расчётом по строкам, графиком, отчётом и уведомлением', async () => {
    for (const payload of [...cases.payments, ...cases.ledger]) {
      const url = 'direction' in payload ? '/api/balance-ledger' : '/api/payments'
      const res = await app.inject({ method: 'POST', url, payload })
      expect(res.statusCode, res.body).toBe(201)
    }
    const data = await get('/api/data')
    expect(data.payments).toHaveLength(2)
    expect(data.balanceLedger).toHaveLength(4)
    const totals = balanceLedgerRepository.totalsByAccount(today)
    for (const rows of [totals, data.balanceLedger]) {
      const amount = ledgerBalances(data.providerAccounts, rows, today).get(server.providerAccountId)
      expect(amount, rows === totals ? 'Остаток SQL' : 'Остаток клиента').toBe(expected.ledger)
      const date = paidUntilDates({ ...data, balanceLedger: rows, now: today }).get(server.id)
      expect(date && localDateKey(date), 'Дата оплаты VPS').toBe(expected.expiry)
    }
    expect(await get('/api/dashboard/stats')).toMatchObject({ minRunwayDays: expected.days, expiringWithin7Days: 1 })
    const notice = buildPaymentExpiryNotification(today)
    expect(notice?.data?.vpsIds).toEqual(expected.ids)
    expect(notice?.fingerprint).toBe(server.id + ':' + expected.expiry)
    for (const [day, amount] of [[cases.today, expected.december], ['2026-12-31', expected.december31]]) {
      const report = await get('/api/finance/report?period=3m&today=' + day)
      const chart = await get('/api/finance/charts?year=2026&today=' + day)
      expect(report.current.total, 'Расход в отчёте на ' + day).toBe(amount)
      expect(chart.expenses[11], 'Расход на графике на ' + day).toBe(amount)
    }
    getSqlite().exec('UPDATE provider_accounts SET balance_api=0')
    expect(await get('/api/dashboard/stats')).toMatchObject({ minRunwayDays: 0 })
  })

  it.each([['America/Los_Angeles', 480], ['Asia/Novosibirsk', -420]] as const)('переход суток в %s в SQL и на клиенте', (zone, offset) => {
    vi.stubEnv('TZ', zone)
    const midnight = new Date(2026, 11, 27)
    expect(midnight.getTimezoneOffset()).toBe(offset)
    const before = new Date(midnight.getTime() - 1)
    const accounts = [{ id: server.providerAccountId, currency: 'RUB' }]
    for (const [i, date] of ['2026-12-25', before.toISOString(), midnight.toISOString(), '2026-12-27'].entries()) {
      balanceLedgerRepository.create({
        date, type: 'manual', direction: i === 3 ? 'debit' : 'credit', amount: (i + 1) * 30,
        providerAccountId: server.providerAccountId, currency: 'RUB',
      })
    }
    for (const [now, expectedAmount] of [[before, 90], [midnight, 60]] as const) {
      const rows = balanceLedgerRepository.list()
      const totals = balanceLedgerRepository.totalsByAccount(now)
      expect(ledgerBalances(accounts, rows, now).get(server.providerAccountId), 'Срез строк').toBe(expectedAmount)
      expect(ledgerBalances(accounts, totals, now).get(server.providerAccountId), 'Срез SQL').toBe(expectedAmount)
    }
  })

  it('за один запрос получает курс всех VPS пространства, при тайм-ауте другого сохраняет только явный срок', async () => {
    settingsRepository.upsertForSpace(MAIN_SPACE_ID, { ratesUrl: 'https://rates.test/parity' })
    spacesRepository.create({ id: 'other', name: 'Other', slug: 'other' })
    settingsRepository.upsertForSpace('other', {
      ratesUrl: 'https://rates.test/timeout', baseCurrency: 'RUB', notifyPaymentExpiryEnabled: true,
    })
    getSqlite().prepare("UPDATE provider_accounts SET currency='RUB',balance_api=?,balance_currency='USD'").run(cases.balanceUsd)
    getSqlite().exec(`
      INSERT INTO providers (id,spaceId,name) VALUES ('p-x','other','X');
      INSERT INTO provider_accounts (id,spaceId,name,providerId,balance_currency,balance_api)
        VALUES ('a-x','other','X','p-x','USD',1);
      INSERT INTO vps (id,spaceId,providerId,providerAccountId,status,currency,tariffType,dailyRate,paidUntil)
        VALUES ('known','other','p-x','a-x','active','RUB','daily',20,'2026-12-28'),
               ('unknown','other','p-x','a-x','active','RUB','daily',10,NULL);
    `)
    const fetchMock = vi.fn<typeof fetch>(async url => {
      if (String(url).endsWith('/timeout')) throw new DOMException('Timed out', 'TimeoutError')
      return Response.json(cases.rates)
    })
    vi.stubGlobal('fetch', fetchMock)
    const publish = vi.spyOn(engine, 'publishNotification').mockResolvedValue('sent')
    await runNotificationTick()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls.every(([, options]) => options?.signal instanceof AbortSignal)).toBe(true)
    expect(publish.mock.calls.map(([, p]) => p.fingerprint).sort()).toEqual(['known:2026-12-28', server.id + ':' + expected.expiry])
    expect(publish.mock.calls.flatMap(([, p]) => p.data?.vpsIds).sort()).toEqual(['known', ...expected.ids])
    expect(await get('/api/dashboard/stats')).toMatchObject({ minRunwayDays: expected.days, expiringWithin7Days: 1 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    getSqlite().exec("UPDATE providers SET usdRate='60' WHERE id='prov-1'")
    expect(buildPaymentExpiryNotification(today, cases.rates)?.fingerprint).toBe(server.id + ':2026-12-28')
    expect(await get('/api/dashboard/stats')).toMatchObject({ minRunwayDays: 2 })
  })

  it('суммирует 100 расчётных стоимостей с точностью исходного курса', async () => {
    getSqlite().prepare('UPDATE providers SET usdRate=?').run(String(fleet.usdRate))
    getSqlite().exec("UPDATE vps SET status='paused'")
    const insert = getSqlite().prepare(`INSERT INTO vps (id,providerId,providerAccountId,status,currency,tariffType,monthlyRate,paidUntil)
      VALUES (?, 'prov-1','acc-1','active','USD','monthly',?,?)`)
    for (let i = 0; i < fleet.count; i++) insert.run(String(i), fleet.monthlyRate, expected.expiry)
    expect(await get('/api/dashboard/stats')).toMatchObject({
      activeVpsCount: fleet.count, monthlyBurnEstimate: expected.fleetTotal, expiringWithin7Days: fleet.count,
    })
  })

  it('фиксирует дату до загрузки курсов, пропускает испорченный курс и сохраняет явную дату', async () => {
    settingsRepository.upsertForSpace(MAIN_SPACE_ID, { ratesUrl: 'https://rates.test/midnight' })
    getSqlite().exec(`
      UPDATE provider_accounts SET currency='RUB',balance_api=1,balance_currency='USD';
      UPDATE providers SET usdRate='invalid';
      UPDATE vps SET paidUntil='2026-12-29';
    `)
    vi.stubGlobal('fetch', vi.fn(async () => {
      vi.setSystemTime(new Date(2026, 11, 27, 0, 0, 1))
      return Response.json({ base: 'USD', rates: { RUB: -1 } })
    }))
    const stats = await get('/api/dashboard/stats')
    expect(stats).toMatchObject({ minRunwayDays: 3, totalBalanceApi: null, expiringWithin7Days: 1 })
    expect(await get('/api/dashboard/stats')).toMatchObject({ minRunwayDays: 2 })
  })
})
