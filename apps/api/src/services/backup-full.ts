import { getDb, getSqlite, MAIN_SPACE_ID, schema } from '@cfdm/db'
import {
  spacesRepository,
  vpsGrantsRepository,
} from '@cfdm/db/repositories/spaces'

const TABLE_ORDER_DELETE = [
  'vps_grants',
  'ipregion_results',
  'ipregion_runs',
  'censorcheck_results',
  'censorcheck_runs',
  'notification_log',
  'notification_state',
  'vps_health_checks',
  'audit_log',
  'sync_log',
  'active_tariffs',
  'tariff_sync_options',
  'topology_diagrams',
  'vps_domains',
  'balance_ledger',
  'payments',
  'vps',
  'provider_accounts',
  'server_projects',
  'providers',
  'settings',
  'space_members',
  'spaces',
] as const

const TABLE_ORDER_INSERT = [...TABLE_ORDER_DELETE].reverse()

export const FULL_BACKUP_VERSION = 2

type BackupTables = Record<typeof TABLE_ORDER_DELETE[number], Record<string, unknown>[]>

export class InvalidBackupError extends Error {}

/** Full multi-space dump for backup export. */
export function getFullBackupSnapshot() {
  const sqlite = getSqlite()
  return sqlite.transaction(() => {
    const tables = {} as BackupTables
    for (const table of TABLE_ORDER_INSERT) {
      tables[table] = sqlite.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[]
    }
    return { backupVersion: FULL_BACKUP_VERSION, exportedAt: new Date().toISOString(), tables }
  })()
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function insertRows(table: string, rows: Record<string, unknown>[]): void {
  if (!rows.length) return
  const sqlite = getSqlite()
  const cols = Object.keys(rows[0]!)
  const placeholders = cols.map(() => '?').join(', ')
  const colList = cols.map(quoteIdent).join(', ')
  const stmt = sqlite.prepare(
    `INSERT INTO ${table} (${colList}) VALUES (${placeholders})`,
  )
  for (const row of rows) {
    stmt.run(...cols.map((c) => row[c] ?? null))
  }
}

function validateTables(tables: unknown): asserts tables is BackupTables {
  if (!tables || typeof tables !== 'object' || Array.isArray(tables)
    || Object.keys(tables).length !== TABLE_ORDER_INSERT.length) {
    throw new InvalidBackupError('Неполный или неизвестный набор таблиц')
  }
  const sqlite = getSqlite()
  for (const table of TABLE_ORDER_INSERT) {
    const rows = (tables as Record<string, unknown>)[table]
    if (!Array.isArray(rows)) throw new InvalidBackupError(`Ожидался массив строк ${table}`)
    const columns = sqlite.pragma(`table_info(${table})`) as {
      name: string; pk: number; notnull: number; type: string
    }[]
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)
        || Object.keys(row).length !== columns.length) {
        throw new InvalidBackupError(`Неверная структура строки ${table}`)
      }
      for (const { name, pk, notnull, type } of columns) {
        const value = row[name]
        if (value === null && !pk && !notnull) continue
        if (type === 'TEXT' ? typeof value !== 'string' || (pk && !value.trim()) : !Number.isFinite(value)) {
          throw new InvalidBackupError(`Неверное значение ${table}.${name}`)
        }
      }
    }
  }
  if (!(tables as BackupTables).spaces.some(row => row.id === MAIN_SPACE_ID && !row.deletedAt)) {
    throw new InvalidBackupError('В копии нет основного пространства')
  }
}

export function importFullBackup(tables: unknown): void {
  validateTables(tables)
  const sqlite = getSqlite()
  sqlite.transaction(() => {
    for (const table of TABLE_ORDER_DELETE) sqlite.exec(`DELETE FROM ${table}`)
    for (const table of TABLE_ORDER_INSERT) insertRows(table, tables[table])
  })()
}

export function listAllSpaceMembers(): typeof schema.spaceMembers.$inferSelect[] {
  return getDb().select().from(schema.spaceMembers).all()
}

export function listAllSpaces() {
  return spacesRepository.listAll({ includeDeleted: true })
}

export function listAllGrants() {
  return vpsGrantsRepository.listAll()
}
