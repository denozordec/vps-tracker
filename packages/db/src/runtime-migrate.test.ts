import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { closeDb, getDb, getSqlite } from './index.js'
import { ensureRuntimeSchema, resetRuntimeMigrate } from './runtime-migrate.js'
import Database from 'better-sqlite3'
import { getSnapshot } from './repositories/snapshot.js'
import { runWithSpace, MAIN_SPACE_ID } from './space-context.js'
import { localDateKey } from '@cfdm/shared/utils/paid-until'

it('мигрирует историю один раз без выдуманного курса или тарифа до дня наблюдения', () => {
  const sqlite = new Database(':memory:')
  try {
    sqlite.exec(`
      CREATE TABLE vps (id TEXT PRIMARY KEY, providerAccountId TEXT, dailyRate REAL, monthlyRate REAL,
        tariffType TEXT, currency TEXT, createdAt TEXT);
      CREATE TABLE payments (id TEXT PRIMARY KEY, providerAccountId TEXT, date TEXT, currency TEXT, amount REAL);
      INSERT INTO vps VALUES ('v', NULL, 10, NULL, 'daily', 'RUB', '2020-01-01');
      INSERT INTO payments VALUES ('p', NULL, '2020-01-01', 'USD', 10);
    `)
    ensureRuntimeSchema(sqlite)
    resetRuntimeMigrate()
    ensureRuntimeSchema(sqlite)
    expect(sqlite.prepare('SELECT type FROM payments').pluck().get()).toBe('')
    expect(sqlite.prepare("SELECT name FROM pragma_index_list('payments')").pluck().all())
      .toEqual(expect.arrayContaining(['payments_snapshot_extra', 'payments_space_account_currency_date']))
    expect(sqlite.prepare('SELECT fxRate, fxBase, fxDate, fxSource, amount FROM payments').all())
      .toEqual([{ fxRate: null, fxBase: null, fxDate: null, fxSource: null, amount: 10 }])
    expect(sqlite.prepare('SELECT effectiveFrom, dailyRate, source FROM vps_tariff_history').all())
      .toEqual([{ effectiveFrom: localDateKey(), dailyRate: 10, source: 'migration' }])
  } finally {
    sqlite.close()
  }
})

describe('ensureRuntimeSchema (empty DB)', () => {
  let dir: string

  afterEach(() => {
    closeDb()
    resetRuntimeMigrate()
    delete process.env.DB_PATH
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  it('bootstraps core tables and serves empty snapshot', () => {
    dir = mkdtempSync(join(tmpdir(), 'vps-tracker-db-'))
    process.env.DB_PATH = join(dir, 'fresh.db')
    resetRuntimeMigrate()
    closeDb()

    getDb()
    const tables = getSqlite()
      .prepare(
        `SELECT name FROM sqlite_master WHERE type='table' AND name IN ('vps','settings','providers','spaces')`,
      )
      .all() as { name: string }[]
    expect(tables.map((t) => t.name).sort()).toEqual([
      'providers',
      'settings',
      'spaces',
      'vps',
    ])

    const snap = runWithSpace(MAIN_SPACE_ID, () => getSnapshot())
    expect(snap.spaceId).toBe(MAIN_SPACE_ID)
    expect(snap.vps).toEqual([])
    expect(snap.settings.length).toBeGreaterThanOrEqual(1)
  })
})

describe('ensureRuntimeSchema (legacy DB without providers.apiType)', () => {
  afterEach(() => resetRuntimeMigrate())

  it('adds provider API columns and moves BILLmanager URL from accounts', () => {
    const sqlite = new Database(':memory:')
    sqlite.exec(`CREATE TABLE providers (id TEXT PRIMARY KEY, name TEXT NOT NULL, website TEXT, contact TEXT, baseCurrency TEXT, usdRate TEXT, eurRate TEXT, notes TEXT)`)
    sqlite.exec(`CREATE TABLE provider_accounts (id TEXT PRIMARY KEY, providerId TEXT NOT NULL, name TEXT NOT NULL, panelUrl TEXT, currency TEXT, billingMode TEXT, notes TEXT, apiType TEXT, apiBaseUrl TEXT, apiCredentials TEXT)`)
    sqlite.exec(`INSERT INTO providers (id, name) VALUES ('p1', 'Host')`)
    sqlite.exec(`INSERT INTO provider_accounts (id, providerId, name, apiType, apiBaseUrl, apiCredentials) VALUES ('a1', 'p1', 'Acc', 'billmanager', 'https://bm.test/billmgr', 'u:p')`)

    resetRuntimeMigrate()
    ensureRuntimeSchema(sqlite)

    expect(sqlite.prepare(`SELECT apiType, apiBaseUrl, spaceId FROM providers`).get()).toEqual({
      apiType: 'billmanager',
      apiBaseUrl: 'https://bm.test/billmgr',
      spaceId: 'space-main',
    })
    expect(sqlite.prepare(`SELECT apiCredentials FROM provider_accounts`).get()).toEqual({ apiCredentials: 'u:p' })
  })
})

describe('ensureRuntimeSchema (notification_state keys)', () => {
  afterEach(() => resetRuntimeMigrate())

  it('prefixes plain keys of non-main spaces so main can insert its own', () => {
    const sqlite = new Database(':memory:')
    resetRuntimeMigrate()
    ensureRuntimeSchema(sqlite)
    sqlite.exec(`INSERT INTO notification_state (key, spaceId) VALUES ('payment_expiry', 'space-x'), ('low_balance', 'space-main')`)
    resetRuntimeMigrate()
    ensureRuntimeSchema(sqlite)
    const keys = (sqlite.prepare(`SELECT key FROM notification_state ORDER BY key`).all() as { key: string }[]).map((r) => r.key)
    expect(keys).toEqual(['low_balance', 'space-x::payment_expiry'])
  })
})
