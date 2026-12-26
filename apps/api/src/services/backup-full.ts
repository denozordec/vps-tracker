import { getDb, getSqlite, hasCrossSpaceHistory, MAIN_SPACE_ID, schema, seedTariffHistory, withFinanceSource } from '@cfdm/db'
import { calendarDate } from '@cfdm/shared/utils/paid-until'
import {
  spacesRepository,
  vpsGrantsRepository,
} from '@cfdm/db/repositories/spaces'

const HISTORY_TABLES = ['financial_plans', 'vps_tariff_history', 'fx_rates'] as const
const HISTORY_COLUMNS = new Set(['fxRate', 'fxBase', 'fxDate', 'fxSource', 'serviceFrom', 'serviceUntil'])

const TABLE_ORDER_DELETE = [
  ...HISTORY_TABLES,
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

export const FULL_BACKUP_VERSION = 3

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

function validDate(value: unknown) {
  return typeof value === 'string' && value.length === 10 && calendarDate(value) != null
}

function validHistory(table: string, row: Record<string, unknown>) {
  if (table === 'vps_tariff_history') return validDate(row.effectiveFrom)
    && (row.billingState == null || ['paid', 'free', 'unknown'].includes(String(row.billingState)))
  if (table === 'financial_plans') return validDate(row.date)
  if (table === 'fx_rates') {
    if (!validDate(row.date) || !/^[A-Z]{3}$/.test(String(row.base))) return false
    try {
      const rates = JSON.parse(String(row.rates))
      return rates && typeof rates === 'object' && !Array.isArray(rates)
        && Object.entries(rates).every(([code, rate]) => /^[A-Z]{3}$/.test(code)
          && typeof rate === 'number' && rate > 0 && Number.isFinite(rate))
    } catch { return false }
  }
  if (table !== 'payments' && table !== 'balance_ledger') return true
  if (row.fxRate == null && row.fxSource == null && row.fxBase == null && row.fxDate == null) return true
  if (!validDate(row.fxDate) || !/^[A-Z]{3}$/.test(String(row.fxBase))) return false
  if (row.fxRate == null) return row.fxSource == null
  return Number(row.fxRate) > 0 && ['global', 'provider', 'identity'].includes(String(row.fxSource))
    && (row.fxSource !== 'identity' || row.fxRate === 1)
}

function validateTables(tables: unknown, legacy: boolean): BackupTables {
  if (!tables || typeof tables !== 'object' || Array.isArray(tables)
    || Object.keys(tables).length !== TABLE_ORDER_INSERT.length - (legacy ? HISTORY_TABLES.length : 0)) {
    throw new InvalidBackupError('Неполный или неизвестный набор таблиц')
  }
  const result = { ...tables } as BackupTables
  if (legacy) for (const table of HISTORY_TABLES) result[table] = []
  const sqlite = getSqlite()
  for (const table of TABLE_ORDER_INSERT) {
    const rows = result[table]
    if (!Array.isArray(rows)) throw new InvalidBackupError(`Ожидался массив строк ${table}`)
    // У старых копий версии 3 условий начисления ещё не было.
    if (table === 'vps_tariff_history') {
      for (const row of rows) if (row && typeof row === 'object' && !Array.isArray(row) && !Object.hasOwn(row, 'billingState')) {
        row.billingState = null
      }
    }
    let columns = sqlite.pragma(`table_info(${table})`) as {
      name: string; pk: number; notnull: number; type: string
    }[]
    if (legacy && (table === 'payments' || table === 'balance_ledger')) {
      columns = columns.filter(c => !HISTORY_COLUMNS.has(c.name))
    }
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
      if (!legacy && !validHistory(table, row)) throw new InvalidBackupError(`Неверная история ${table}`)
    }
  }
  if (!result.spaces.some(row => row.id === MAIN_SPACE_ID && !row.deletedAt)) {
    throw new InvalidBackupError('В копии нет основного пространства')
  }
  return result
}

export function importFullBackup(data: unknown, version: 2 | 3 = FULL_BACKUP_VERSION): void {
  const tables = validateTables(data, version === 2)
  const sqlite = getSqlite()
  sqlite.transaction(() => {
    for (const table of TABLE_ORDER_DELETE) sqlite.exec(`DELETE FROM ${table}`)
    withFinanceSource('restore', () => {
      for (const table of TABLE_ORDER_INSERT) insertRows(table, tables[table])
    })
    if (version === 2) seedTariffHistory(sqlite)
    if (hasCrossSpaceHistory(sqlite)) throw new InvalidBackupError('Связь между разными пространствами в истории')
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
