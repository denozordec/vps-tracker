import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { closeDb, getSqlite, MAIN_SPACE_ID } from '@cfdm/db'
import { settingsRepository } from '@cfdm/db/repositories/settings'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { getFullBackupSnapshot, importFullBackup } from '../services/backup-full.js'
import { localDateKey } from '@cfdm/shared/utils/paid-until'
import fixture from '../../../../packages/shared/test/runway.json' with { type: 'json' }
import { buildApp } from '../index.js'
import { buildPaymentExpiryNotification, paymentExpirySnapshot } from '../services/notifications/rules.js'
import { planningEstimates } from '../services/planning.js'

const now = new Date(fixture.now)
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now })
  resetTestDb()
  seedTestProvider()
  seedTestProviderAccount()
  settingsRepository.upsertForSpace(MAIN_SPACE_ID, { baseCurrency: 'RUB', ratesUrl: '' })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  closeDb()
})

it.each(fixture.cases)('срок оплаты в API и уведомлениях — $name', async test => {
  const db = getSqlite()
  const app = await buildApp()
  try {
    const balance = test.amount === 0 ? 0 : 90
    const updated = test.amount === 0 ? fixture.now : fixture.snapshot
    db.prepare("UPDATE provider_accounts SET currency='RUB',balance_api=?,balance_updated_at=?").run(balance, updated)
    const add = db.prepare(`INSERT INTO vps (id,providerId,providerAccountId,status,currency,tariffType,dailyRate,monthlyRate,createdAt)
      VALUES (?, 'prov-1','acc-1','active','RUB','daily',?,300,'2026-12-01')`)
    add.run('free', 0)
    for (let i = 0; i < test.servers; i++) add.run('v' + i, 30)
    db.exec("UPDATE vps SET createdAt=NULL WHERE id='free'")
    if (test.amount !== null) db.exec("UPDATE vps_tariff_history SET effectiveFrom='2026-12-01' WHERE vpsId <> 'free'")
    for (const row of fixture.rows.slice(0, test.rows)) {
      db.prepare(`INSERT INTO balance_ledger (id,providerAccountId,type,direction,date,amount,currency)
        VALUES (@id,'acc-1','manual',@direction,@date,@amount,'RUB')`).run(row)
    }
    db.exec(`INSERT INTO payments (id,providerAccountId,type,date,amount,currency)
      VALUES ('income','acc-1','provider_balance_topup','2026-12-26T09:00:00',300,'RUB');
      INSERT INTO financial_plans (id,spaceId,providerAccountId,kind,type,date,amount,currency)
      VALUES ('plan','space-main','acc-1','payment','provider_balance_topup','2026-12-26',999,'RUB')`)
    const due = test.days != null && test.days <= 7
    const reply = await app.inject({ url: '/api/dashboard/stats' })
    expect(reply.statusCode).toBe(200)
    expect(reply.json()).toMatchObject({ minRunwayDays: test.days, expiringWithin7Days: due ? test.servers : 0,
      totalBalanceApi: balance, monthlyBurnEstimate: 900 * test.servers })
    const snapshot = paymentExpirySnapshot(now)
    expect(snapshot.providerAccounts[0]).toMatchObject({ balanceApi: balance, balanceUpdatedAt: updated })
    expect(planningEstimates(snapshot, null, now).get('acc-1')?.amount).toBe(test.amount)
    expect(snapshot.dates.has('free')).toBe(false)
    const date = snapshot.dates.get('v0')
    expect(date ? localDateKey(date) : null).toBe(test.expiry)
    const notice = buildPaymentExpiryNotification(now)
    expect(notice?.data?.count ?? 0).toBe(due ? test.servers : 0)
    if (due) expect(notice?.fingerprint).toContain('v0:' + test.expiry)
  } finally { await app.close() }
})

it('после пополнения нулевого снимка запрашивает курс даже при известных итогах дашборда', async () => {
  settingsRepository.upsertForSpace(MAIN_SPACE_ID, { ratesUrl: 'https://rates.test/runway' })
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ base: 'USD', rates: { RUB: 90 } })))
  const app = await buildApp()
  try {
    getSqlite().exec(`UPDATE provider_accounts SET currency='USD', balance_currency='USD', balance_api=0, balance_updated_at='2026-12-26';
      INSERT INTO vps (id,providerId,providerAccountId,status,currency,tariffType,dailyRate)
      VALUES ('v','prov-1','acc-1','active','RUB','daily',30);
      INSERT INTO balance_ledger (id,providerAccountId,type,direction,date,amount,currency)
      VALUES ('credit','acc-1','manual','credit','2026-12-26T09:00:00',1,'USD')`)
    const reply = await app.inject({ url: '/api/dashboard/stats' })
    expect(reply.json()).toMatchObject({ minRunwayDays: 3, totalBalanceApi: 0 })
    expect(buildPaymentExpiryNotification(now, { base: 'USD', rates: { RUB: 90 } })?.fingerprint).toBe('v:2026-12-29')
  } finally { await app.close() }
})

it('фиксирует состояние при смене статуса и сохраняет условия паузы при смене цены и восстановлении', async () => {
  const db = getSqlite()
  const app = await buildApp()
  const history = async () => (await app.inject({ url: '/api/tariff-history?vpsId=v' })).json()
  try {
    db.exec(`UPDATE provider_accounts SET currency='RUB',balance_api=200,balance_updated_at='2026-12-26';
      INSERT INTO vps (id,providerId,providerAccountId,status,currency,tariffType,dailyRate,createdAt)
      VALUES ('v','prov-1','acc-1','active','RUB','daily',30,'2026-12-26')`)
    vi.setSystemTime(new Date(2026, 11, 27, 12))
    db.exec("UPDATE vps SET status='paused'")
    expect(await history()).toMatchObject([{ billingState: 'paid' }, { billingState: 'unknown' }])
    const url = '/api/tariff-history/v'
    const payload = { effectiveFrom: '2026-12-27', currency: 'RUB', tariffType: 'daily', dailyRate: 30, billingState: 'free' }
    expect((await app.inject({ url, method: 'PUT', payload: { ...payload, billingState: 'invalid' } })).statusCode).toBe(400)
    expect((await app.inject({ url, method: 'PUT', payload })).statusCode).toBe(200)
    vi.setSystemTime(new Date(2026, 11, 28, 12))
    db.exec("UPDATE vps SET dailyRate=50")
    vi.setSystemTime(new Date(2026, 11, 29, 12))
    db.exec("UPDATE vps SET status='active'")
    const rows = await history()
    expect(rows).toMatchObject([
      { billingState: 'paid', dailyRate: 30 }, { billingState: 'free', dailyRate: 30 },
      { billingState: 'free', dailyRate: 50 }, { billingState: 'paid', dailyRate: 50 },
    ])
    vi.setSystemTime(new Date(2026, 11, 30, 12))
    const estimates = await app.inject({ url: '/api/inventory/estimates' })
    expect(estimates.json().estimates[0][1].amount).toBe(120)
    const { tables } = getFullBackupSnapshot()
    importFullBackup(tables)
    expect(await history()).toEqual(rows)
    for (const row of tables.vps_tariff_history) delete row.billingState
    importFullBackup(tables)
    expect((await history())[0].billingState).toBeNull()
  } finally { await app.close() }
})
