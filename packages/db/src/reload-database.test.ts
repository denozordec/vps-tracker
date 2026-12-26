import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Database from 'better-sqlite3'
import { mkdtempSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  closeDb,
  getSqlite,
  InvalidDatabaseBackupError,
  readDatabaseFileBuffer,
  reloadDatabaseFromBuffer,
} from './index.js'
import * as migrations from './runtime-migrate.js'

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>()
  return { ...fs, writeFileSync: vi.fn(fs.writeFileSync), renameSync: vi.fn(fs.renameSync) }
})

describe('reloadDatabaseFromBuffer / readDatabaseFileBuffer', () => {
  let dir: string
  let dbPath: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'vt-db-'))
    dbPath = join(dir, 'app.db')
    vi.stubEnv('DB_PATH', dbPath)
    getSqlite().exec("INSERT INTO providers (id, name) VALUES ('a', 'A')")
  })

  afterEach(() => {
    vi.restoreAllMocks()
    closeDb()
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true, force: true })
  })

  function editedBackup(sql: string) {
    const path = join(dir, 'donor.db')
    writeFileSync(path, readDatabaseFileBuffer())
    const donor = new Database(path)
    try {
      donor.exec(sql)
    } finally {
      donor.close()
    }
    return readFileSync(path)
  }

  function expectUsableOriginal(name = 'A') {
    expect(getSqlite().prepare('SELECT name FROM providers').pluck().all()).toEqual([name])
    getSqlite().exec("INSERT INTO providers (id, name) VALUES ('b', 'B')")
    closeDb()
    expect(getSqlite().prepare('SELECT name FROM providers ORDER BY id').pluck().all()).toEqual([name, 'B'])
  }

  it('rejects non-sqlite buffer', () => {
    expect(() => reloadDatabaseFromBuffer(Buffer.from('not-a-db'))).toThrow(/SQLite/)
    expectUsableOriginal()
  })

  it('rejects a truncated SQLite file before closing the live connection', () => {
    const original = getSqlite()
    const truncated = readDatabaseFileBuffer().subarray(0, 128)
    expect(() => reloadDatabaseFromBuffer(truncated)).toThrow(InvalidDatabaseBackupError)
    expect(getSqlite()).toBe(original)
    expectUsableOriginal()
  })

  it('rejects an unrelated SQLite database instead of bootstrapping it', () => {
    const donor = new Database(':memory:')
    const data = donor.exec('CREATE TABLE unrelated (id INTEGER)').serialize()
    donor.close()
    expect(() => reloadDatabaseFromBuffer(data)).toThrow(InvalidDatabaseBackupError)
    expectUsableOriginal()
  })

  it.each([
    'ALTER TABLE providers DROP COLUMN contact',
    'ALTER TABLE settings DROP COLUMN baseCurrency',
    "PRAGMA foreign_keys = OFF; INSERT INTO provider_accounts (id, name, providerId) VALUES ('orphan', 'Test', 'absent')",
    `INSERT INTO spaces(id,name,slug,createdAt) VALUES ('other','Other','other','2026-01-01');
     INSERT INTO vps (id,spaceId) VALUES ('foreign','other');
     INSERT INTO vps_tariff_history (spaceId,vpsId,effectiveFrom,source)
       VALUES ('space-main','foreign','2026-01-01','manual')`,
  ])('keeps the original on incompatible schema or failed migration (%s)', (sql) => {
    const data = editedBackup(sql)
    expect(() => reloadDatabaseFromBuffer(data)).toThrow(InvalidDatabaseBackupError)
    expectUsableOriginal()
  })

  it.each(['write', 'rename'])('keeps the original on %s failure', (operation) => {
    const data = editedBackup("UPDATE providers SET name = 'Replacement'")
    vi.mocked(operation === 'write' ? writeFileSync : renameSync).mockImplementationOnce(() => {
      throw new Error('I/O failed')
    })
    expect(() => reloadDatabaseFromBuffer(data)).toThrow('I/O failed')
    expectUsableOriginal()
  })

  it('rolls back the switch if opening the installed database fails, including WAL writes', () => {
    const data = editedBackup("UPDATE providers SET name = 'Replacement'")
    getSqlite().exec("UPDATE providers SET name = 'Latest'")
    const original = migrations.ensureRuntimeSchema
    vi.spyOn(migrations, 'ensureRuntimeSchema')
      .mockImplementationOnce(original)
      .mockImplementationOnce(() => { throw new Error('open failed') })
    expect(() => reloadDatabaseFromBuffer(data)).toThrow('open failed')
    expectUsableOriginal('Latest')
  })

  it('migrates each legacy backup before returning, twice in the same process', () => {
    for (const name of ['First', 'Second']) {
      const data = editedBackup(`ALTER TABLE settings DROP COLUMN showQuickActions;
        UPDATE providers SET name = '${name}'`)
      reloadDatabaseFromBuffer(data)
      expect(getSqlite().prepare('SELECT showQuickActions FROM settings').pluck().get()).toBeNull()
      expect(getSqlite().prepare('SELECT name FROM providers').pluck().get()).toBe(name)
    }
  })

  it('replaces db and drops leftover wal/shm', () => {
    const buf = editedBackup("UPDATE providers SET name = 'Replacement'")
    getSqlite().exec('CREATE TABLE IF NOT EXISTS t (id INTEGER PRIMARY KEY); INSERT INTO t VALUES (1);')
    closeDb()

    // Simulate stale sidecars after closed connection (Windows locks *-shm while open)
    writeFileSync(`${dbPath}-wal`, Buffer.alloc(32))
    writeFileSync(`${dbPath}-shm`, Buffer.alloc(32))

    reloadDatabaseFromBuffer(buf)

    expect(getSqlite().prepare('SELECT name FROM providers').pluck().get()).toBe('Replacement')
    expect(getSqlite().pragma('journal_mode', { simple: true })).toBe('wal')
    // Старый мусорный WAL не должен подмешаться: таблица t из прошлой БД отсутствует
    const tables = getSqlite()
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='t'`)
      .all()
    expect(tables).toHaveLength(0)
    closeDb()
  })

  it('exports all committed WAL rows with a reader pinned to an old snapshot and after release', () => {
    const writer = getSqlite()
    const before = readDatabaseFileBuffer()
    writer.pragma('busy_timeout = 10')
    writer.pragma('wal_checkpoint(TRUNCATE)')
    const reader = new Database(dbPath)
    const checkBackup = () => {
      const path = join(dir, 'backup.db')
      writeFileSync(path, readDatabaseFileBuffer())
      const copy = new Database(path, { readonly: true })
      try {
        expect(copy.prepare('SELECT name FROM providers ORDER BY id').pluck().all()).toEqual(['A', 'B'])
      } finally {
        copy.close()
      }
    }
    try {
      reader.exec('BEGIN; SELECT name FROM providers')
      writer.exec("INSERT INTO providers (id, name) VALUES ('b', 'B')")
      expect(reader.prepare('SELECT name FROM providers').pluck().all()).toEqual(['A'])
      checkBackup()
      expect(() => reloadDatabaseFromBuffer(before)).toThrow(/locked|занята/)
      expect(getSqlite()).toBe(writer)
    } finally {
      reader.close()
    }
    checkBackup()
  })
})
