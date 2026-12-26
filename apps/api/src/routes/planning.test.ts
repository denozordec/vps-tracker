import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite, listTariffHistory, MAIN_SPACE_ID } from '@cfdm/db'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { balanceLedgerRepository, getSnapshot, paymentsRepository, settingsRepository, vpsRepository } from '@cfdm/db/repositories/snapshot'
import { spacesRepository } from '@cfdm/db/repositories/spaces'
import { estimatedBalances, type EstimatedBalance } from '@cfdm/shared/utils/estimated-balance'
import { paidUntilDates } from '@cfdm/shared/utils/paid-until'
import { reconcileCosts } from '@cfdm/shared/utils/reconciliation'
import { buildApp } from '../index.js'
import type { reconciliationInputs } from '../services/planning.js'

describe('Компактное планирование', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  const account = 'acc-1'
  const server = { providerAccountId: account, providerId: 'prov-1', status: 'active', currency: 'RUB', tariffType: 'daily', dailyRate: 10 }
  const credit = { providerAccountId: account, type: 'manual', amount: 300, currency: 'RUB', direction: 'credit' }
  const url = '/api/inventory/estimates'
  const range = '/api/finance/reconciliation?from=2026-12-01&to=2026-12-26'

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 10, 1, 12))
    vi.stubEnv('AUTH_AUDIT_INGEST_SECRET', '')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    resetTestDb()
    seedTestProvider()
    seedTestProviderAccount()
    settingsRepository.upsertForSpace(MAIN_SPACE_ID, { baseCurrency: 'RUB', ratesUrl: 'https://rates.test/planning' })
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

  function fullSnapshot() {
    const data = getSnapshot()
    const vps = data.vps.map(row => ({ ...row, providerId: row.providerId ?? '', providerAccountId: row.providerAccountId ?? '' }))
    return { ...data, vps }
  }

  async function balances() {
    const response = await app.inject({ url })
    expect(response.statusCode).toBe(200)
    const result = response.json()
    expect(Object.keys(result)).toEqual(['today', 'estimates'])
    const actual = new Map<string, EstimatedBalance>(result.estimates)
    const data = fullSnapshot()
    const expected = estimatedBalances(data, null, listTariffHistory(MAIN_SPACE_ID), new Date())
    expect(actual).toEqual(expected)
    expect(paidUntilDates({ ...data, estimates: actual })).toEqual(paidUntilDates({ ...data, estimates: expected }))
    return actual.get(account)
  }

  it('учитывает весь счёт, смену ставки, дату, движения и новый снимок без запроса лишних курсов', async () => {
    const vps = vpsRepository.create(server)
    vpsRepository.create({ ...server, dailyRate: 20 })
    getSqlite().exec("UPDATE provider_accounts SET balance_api=90, balance_currency='RUB', balance_updated_at='2026-12-24'")
    vi.setSystemTime(new Date(2026, 11, 25, 12))
    vpsRepository.update(vps.id, { dailyRate: 15 })
    balanceLedgerRepository.create({ ...credit, date: '2025-01-01' })
    balanceLedgerRepository.create({ ...credit, date: '2026-12-26T14:00:00' })
    vi.setSystemTime(new Date(2026, 11, 26, 12))
    expect(await balances()).toMatchObject({ amount: 25, currency: 'RUB', source: 'api', asOf: '2026-12-24' })
    expect(await balances()).toMatchObject({ amount: 25 })
    paymentsRepository.create({ ...credit, type: 'topup', date: '2026-12-26' })
    expect(await balances()).toMatchObject({ amount: 325 })
    vi.setSystemTime(new Date(2026, 11, 26, 14))
    expect(await balances()).toMatchObject({ amount: 625 })
    vi.setSystemTime(new Date(2026, 11, 27, 12))
    expect(await balances()).toMatchObject({ amount: 590 })
    getSqlite().exec("UPDATE provider_accounts SET balance_api=0, balance_updated_at='2026-12-27'")
    expect(await balances()).toMatchObject({ amount: 0, source: 'api' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('сохраняет подтверждённый журнал без снимка, изолирует пространство и учитывает будущие движения по времени', async () => {
    balanceLedgerRepository.create({ ...credit, date: '2025-01-01' })
    balanceLedgerRepository.create({ ...credit, date: '2026-11-01T14:00:00' })
    expect(await balances()).toMatchObject({ amount: 300, source: 'ledger', asOf: '2025-01-01' })
    vi.setSystemTime(new Date(2026, 10, 1, 14))
    expect(await balances()).toMatchObject({ amount: 600, source: 'ledger', asOf: '2026-11-01' })
    expect((await app.inject({ url, headers: { 'x-space-id': 'other' } })).json().estimates).toEqual([])
  })

  it('сохраняет ставку слева и предоплату через отражение, отсекает лишние периоды и будущие платежи', async () => {
    const vps = vpsRepository.create(server)
    vi.setSystemTime(new Date(2026, 10, 15, 12))
    vpsRepository.update(vps.id, { dailyRate: 15 })
    vi.setSystemTime(new Date(2026, 11, 10, 12))
    vpsRepository.update(vps.id, { dailyRate: 20 })
    const payment = { providerAccountId: account, amount: 310, type: 'monthly_debit', currency: 'RUB', date: '2026-11-28' }
    const { id } = paymentsRepository.create(payment)
    balanceLedgerRepository.create({ ...payment, vpsId: vps.id, direction: 'debit', serviceFrom: '2026-11-29', serviceUntil: '2026-12-29' }, id)
    paymentsRepository.create({ ...payment, vpsId: vps.id, date: '2025-01-01' })
    paymentsRepository.create({ ...payment, date: '2026-12-27', serviceFrom: '2026-12-01', serviceUntil: '2026-12-15' })
    vi.setSystemTime(new Date(2026, 11, 26, 12))
    const result = await app.inject({ url: range })
    expect(result.statusCode).toBe(200)
    const partial = result.json<ReturnType<typeof reconciliationInputs>>()
    expect(partial.payments.map(p => p.id)).toEqual([id])
    expect(partial.balanceLedger).toEqual([])
    expect(partial.history.map(h => h.effectiveFrom)).toEqual(['2026-11-15', '2026-12-10'])
    const data = fullSnapshot()
    const from = new Date(2026, 11, 1)
    for (const mode of ['current', 'historical'] as const) {
      const expected = reconcileCosts(data, null, listTariffHistory(MAIN_SPACE_ID), from, new Date(), new Date(), mode)
      const actual = reconcileCosts({ ...data, ...partial }, null, partial.history, from, new Date(), new Date(), mode)
      const sums = ({ rows }: typeof actual) => rows.map(({ expected, actual, difference }) => ({ expected, actual, difference }))
      expect(sums(actual)).toEqual(sums(expected))
      expect(actual.rows[0]).toMatchObject({ expected: 475, actual: 260 })
    }
    const other = await app.inject({ url: range, headers: { 'x-space-id': 'other' } })
    expect(other.json()).toEqual({ payments: [], balanceLedger: [], history: [] })
    expect((await app.inject({ url: range + '&zone=bad' })).statusCode).toBe(400)
    expect((await app.inject({ url: range.replace('12-01', '12-28') })).statusCode).toBe(400)
  })
})
