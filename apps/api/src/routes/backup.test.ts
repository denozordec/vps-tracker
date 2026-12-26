import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite, MAIN_SPACE_ID, saveGlobalRates } from '@cfdm/db'
import { resetTestDb, seedTestProvider, seedTestProviderAccount } from '@cfdm/db/test-setup'
import { localDateKey } from '@cfdm/shared/utils/paid-until'
import { spacesRepository } from '@cfdm/db/repositories/spaces'
import { buildApp } from '../index.js'
import { getFullBackupSnapshot } from '../services/backup-full.js'
import { restartScheduler } from '../services/scheduler.js'

vi.mock('../services/scheduler.js', () => ({ restartScheduler: vi.fn() }))

describe('JSON backup', () => {
  let app: Awaited<ReturnType<typeof buildApp>>
  const url = '/api/backup/json'
  const restore = (payload: object) => app.inject({ method: 'POST', url, payload })

  beforeEach(async () => {
    vi.clearAllMocks()
    resetTestDb()
    app = await buildApp()
    seedTestProvider()
    spacesRepository.create({ id: 'other', name: 'Other', slug: 'other' })
    getSqlite().exec("INSERT INTO providers (id, name, spaceId) VALUES ('p2', 'Other', 'other')")
  })

  afterEach(async () => {
    await app.close()
    closeDb()
  })

  it('отклоняет чужой формат, неполные копии и ошибки строк без потери данных', async () => {
    const { tables } = getFullBackupSnapshot()
    const { payments: _missing, ...partial } = tables
    const invalid = [
      {}, [], { backupVersion: 1, providers: [] }, { backupVersion: 2, tables: {} },
      { backupVersion: 99, tables }, { backupVersion: 3, tables: partial },
      ...[null, {}, [null], [{}], [{ id: 'p' }], [tables.providers[0], { id: 'other' }],
        [...tables.providers, tables.providers[0]]].map(providers => ({
          backupVersion: 3, tables: { ...tables, providers },
        })),
    ]
    for (const payload of invalid) {
      expect((await restore(payload)).statusCode).toBe(400)
      expect(getFullBackupSnapshot().tables).toEqual(tables)
    }
    expect(restartScheduler).not.toHaveBeenCalled()
  })

  it('восстанавливает все пространства, включая явно пустые таблицы', async () => {
    const snapshot = (await app.inject({ url })).json()
    getSqlite().exec("DELETE FROM providers; INSERT INTO payments (id,type,date,amount) VALUES ('p','topup','2026-02-02',10)")
    expect((await restore(snapshot)).statusCode).toBe(200)
    expect(getFullBackupSnapshot().tables).toEqual(snapshot.tables)
    expect(restartScheduler).toHaveBeenCalledOnce()
  })

  it('восстанавливает v3 с курсом, границами ставок и планами без пересчёта по текущим условиям', async () => {
    seedTestProviderAccount()
    const sqlite = getSqlite()
    saveGlobalRates(sqlite, MAIN_SPACE_ID, { base: 'USD', date: '2025-01-01', rates: { RUB: 90 } })
    sqlite.exec(`
      UPDATE settings SET baseCurrency='RUB';
      INSERT INTO vps (id,tariffType,dailyRate,currency) VALUES ('v','daily',12,'RUB');
      INSERT INTO payments (id,type,date,amount,currency) VALUES ('p','daily_debit','2025-01-01',10,'USD');
      INSERT INTO financial_plans (id,spaceId,providerAccountId,vpsId,kind,type,date,amount,currency)
        VALUES ('f','space-main','acc-1','v','payment','daily_debit','2025-02-01',10,'USD');
      UPDATE settings SET baseCurrency='EUR';
    `)
    const snapshot = getFullBackupSnapshot()
    expect(snapshot.backupVersion).toBe(3)
    expect(snapshot.tables.payments).toMatchObject([{ fxRate: 90, fxBase: 'RUB' }])
    sqlite.exec("UPDATE vps SET dailyRate=15; DELETE FROM payments; DELETE FROM financial_plans")
    expect((await restore(snapshot)).statusCode).toBe(200)
    expect(getFullBackupSnapshot().tables).toEqual(snapshot.tables)
    for (const table of ['financial_plans', 'vps_tariff_history'] as const) {
      const bad = structuredClone(snapshot)
      bad.tables[table][0].spaceId = 'other'
      expect((await restore(bad)).statusCode).toBe(400)
      expect(getFullBackupSnapshot().tables).toEqual(snapshot.tables)
    }
  })

  it('восстанавливает v2 без курсов, истории и планов и не приписывает старой операции курс сегодня', async () => {
    const { tables } = getFullBackupSnapshot()
    getSqlite().exec("INSERT INTO vps (id, dailyRate) VALUES ('v', 10)")
    const vps = getFullBackupSnapshot().tables.vps
    const { financial_plans: _plans, vps_tariff_history: _history, fx_rates: _rates, ...old } = tables
    const payment = { id: 'legacy', spaceId: MAIN_SPACE_ID, type: 'daily_debit', date: localDateKey(),
      amount: 10, currency: 'USD', note: null, providerAccountId: null, vpsId: 'v' }
    const legacy = { backupVersion: 2, tables: { ...old, vps, payments: [payment] } }
    expect((await restore(legacy)).statusCode).toBe(200)
    const restored = getFullBackupSnapshot().tables
    expect(restored.payments).toMatchObject([{ ...payment, fxRate: null, fxDate: null }])
    expect(restored.vps_tariff_history).toMatchObject([{ source: 'migration', effectiveFrom: localDateKey(), dailyRate: 10 }])
    expect(restored.financial_plans).toEqual([])
  })

  it('принимает формат старого экспортёра и отклоняет неполные строки', async () => {
    getSqlite().exec("UPDATE providers SET website = 'https://other.example/billmgr' WHERE id = 'p2'")
    const other = getFullBackupSnapshot().tables.providers.find(p => p.id === 'p2')
    const legacy = {
      backupVersion: 1, providers: [{ id: 'old', name: 'Legacy' }], providerAccounts: [],
      settings: [{ id: 'settings-main', baseCurrency: 'RUB' }], serverProjects: [], syncLog: [],
      vps: [{ id: 'v', ip: '192.0.2.1' }], balanceLedger: [], payments: [], activeTariffs: [], tariffSyncOptions: [],
    }
    expect((await restore({ ...legacy, vps: [null] })).statusCode).toBe(400)
    expect((await restore(legacy)).statusCode).toBe(200)
    expect(getFullBackupSnapshot().tables.providers.map(p => p.id).sort()).toEqual(['old', 'p2'])
    expect(getFullBackupSnapshot().tables.providers.find(p => p.id === 'p2')).toEqual(other)
    expect(getFullBackupSnapshot().tables.vps_tariff_history).toMatchObject([{ source: 'migration', vpsId: 'v' }])
  })
})
