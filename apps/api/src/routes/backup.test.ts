import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { closeDb, getSqlite } from '@cfdm/db'
import { resetTestDb, seedTestProvider } from '@cfdm/db/test-setup'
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
      { backupVersion: 99, tables }, { backupVersion: 2, tables: partial },
      ...[null, {}, [null], [{}], [{ id: 'p' }], [tables.providers[0], { id: 'other' }],
        [...tables.providers, tables.providers[0]]].map(providers => ({
          backupVersion: 2, tables: { ...tables, providers },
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
  })
})
