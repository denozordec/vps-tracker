import Database from 'better-sqlite3'
import { getTableColumns, getTableName, isTable } from 'drizzle-orm'
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import * as schema from './schema/index.js'
import { ensureRuntimeSchema } from './runtime-migrate.js'
import { hasCrossSpaceHistory } from './finance-history.js'

const SQLITE_HEADER = Buffer.from('SQLite format 3\0')

export type Db = BetterSQLite3Database<typeof schema>

let _db: Db | null = null
let _sqlite: Database.Database | null = null

const DEFAULT_DB_PATH = resolve(process.cwd(), 'data', 'vps-tracker.db')

export function getDbPath(): string {
  return process.env.DB_PATH ?? DEFAULT_DB_PATH
}

export function getDb(): Db {
  if (_db) return _db
  openDatabase()
  return _db!
}

function openDatabase(): void {
  const dbPath = getDbPath()
  mkdirSync(dirname(dbPath), { recursive: true })
  const sqlite = new Database(dbPath)
  try {
    sqlite.pragma('journal_mode = WAL')
    sqlite.pragma('foreign_keys = ON')
    ensureRuntimeSchema(sqlite)
    _db = drizzle(sqlite, { schema })
    _sqlite = sqlite
  } catch (error) {
    sqlite.close()
    throw error
  }
}

export function getSqlite(): Database.Database {
  getDb()
  return _sqlite!
}

export function closeDb(): void {
  if (_sqlite) {
    _sqlite.close()
    _sqlite = null
    _db = null
  }
}

/** VACUUM INTO включает подтверждённые записи WAL даже при активном читателе. */
export function readDatabaseFileBuffer(): Buffer {
  const sqlite = getSqlite()
  const dir = mkdtempSync(join(dirname(getDbPath()), '.backup-'))
  try {
    const path = join(dir, 'snapshot.db')
    sqlite.prepare('VACUUM INTO ?').run(path)
    return readFileSync(path)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export class InvalidDatabaseBackupError extends Error {
  constructor(cause?: unknown) {
    super('Файл SQLite повреждён или несовместим с VPS Tracker', { cause })
  }
}

function prepareBackup(path: string): void {
  const sqlite = new Database(path, { fileMustExist: true })
  try {
    sqlite.pragma('trusted_schema = OFF')
    if (sqlite.pragma('integrity_check', { simple: true }) !== 'ok') throw new InvalidDatabaseBackupError()
    // Проверяем до миграций, иначе bootstrap превратит чужую БД в пустую базу трекера.
    const tables = sqlite.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").pluck().all()
    if (!['providers', 'provider_accounts', 'vps', 'settings'].every((name) => tables.includes(name))) {
      throw new InvalidDatabaseBackupError()
    }
    sqlite.pragma('journal_mode = DELETE')
    sqlite.pragma('foreign_keys = ON')
    ensureRuntimeSchema(sqlite)
    const columns = sqlite.prepare('SELECT name FROM pragma_table_info(?)').pluck()
    for (const table of Object.values(schema)) {
      if (!isTable(table)) continue
      const actual = new Set(columns.all(getTableName(table)))
      if (Object.values(getTableColumns(table)).some((column) => !actual.has(column.name))) {
        throw new InvalidDatabaseBackupError()
      }
    }
    if (sqlite.prepare('PRAGMA foreign_key_check').get() || hasCrossSpaceHistory(sqlite)) {
      throw new InvalidDatabaseBackupError()
    }
  } catch (error) {
    if (error instanceof Database.SqliteError && /^SQLITE_(ERROR|CORRUPT|NOTADB|CONSTRAINT|MISMATCH)/.test(error.code)) {
      throw new InvalidDatabaseBackupError(error)
    }
    throw error
  } finally {
    sqlite.close()
  }
}

/** Заменить файл SQLite и переоткрыть соединение. */
export function reloadDatabaseFromBuffer(buffer: Buffer): void {
  if (!Buffer.isBuffer(buffer) || !buffer.subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER)) {
    throw new InvalidDatabaseBackupError()
  }

  const dbPath = getDbPath()
  const dir = mkdtempSync(join(dirname(dbPath), '.restore-'))
  const candidate = join(dir, 'candidate.db')
  const previous = join(dir, 'previous.db')
  let rollbackPending = false
  try {
    writeFileSync(candidate, buffer, { mode: 0o600 })
    prepareBackup(candidate)

    // SQLite сама переносит WAL в основной файл и отказывает при занятой БД.
    const current = getSqlite()
    if (current.inTransaction || current.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') {
      throw new Error('База SQLite занята')
    }
    closeDb()
    copyFileSync(dbPath, previous)
    renameSync(candidate, dbPath)
    rollbackPending = true
    try {
      openDatabase()
    } catch (error) {
      renameSync(previous, dbPath)
      rollbackPending = false
      openDatabase()
      throw error
    }
    rollbackPending = false
  } finally {
    // При сбое самого отката оставляем прежний файл для восстановления.
    if (!rollbackPending) rmSync(dir, { recursive: true, force: true })
  }
}

export { schema }
export { hasCrossSpaceHistory, saveGlobalRates, seedTariffHistory, withFinanceSource } from './finance-history.js'
export { listTariffHistory } from './repositories/tariff-history.js'
export {
  MAIN_SPACE_ID,
  getCurrentSpaceId,
  runWithSpace,
  runWithSpaceAsync,
  settingsIdForSpace,
} from './space-context.js'
export {
  consolidateAllProviderApiSources,
  consolidateProviderApiFromAccounts,
  heuristicBillmanagerProviderApi,
} from './maintenance/consolidate-api.js'
export { pruneOldLogs, RETENTION_DAYS, type PruneResult } from './maintenance/retention.js'
