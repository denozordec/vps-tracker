import { createHash, randomUUID } from 'node:crypto'
import { getTableColumns } from 'drizzle-orm'
import { getCurrentSpaceId, getSqlite, MAIN_SPACE_ID, schema } from '@cfdm/db'

type Sqlite = ReturnType<typeof getSqlite>
type Scope = 'all' | 'inventory' | 'finance' | 'monitoring'

// Keep these in sync with getSnapshot, getInventorySnapshot and financial reports.
const access = ['spaces', 'space_members', 'vps_grants']
const accounts = ['providers', 'provider_accounts', 'settings', 'server_projects', 'balance_ledger']
const inventory = [...access, ...accounts, 'vps', 'sync_log']
const inputs: Record<Scope, string[]> = {
  all: [...inventory, 'payments', 'active_tariffs', 'tariff_sync_options', 'vps_domains'],
  inventory,
  finance: [
    ...access, ...accounts, 'vps', 'payments', 'active_tariffs',
    'vps_tariff_history', 'fx_rates',
  ],
  monitoring: [...access, 'vps', 'vps_health_checks'],
}

// Inventory carries the current status. A successful poll with no transition changes only its timestamp.
const vpsColumns = Object.values(getTableColumns(schema.vps)).map(column => column.name)
const vpsFields: Record<Scope, string[]> = {
  all: vpsColumns,
  inventory: vpsColumns.filter(name => name !== schema.vps.lastHealthCheckedAt.name),
  finance: [
    'id', 'spaceId', 'status', 'providerId', 'providerAccountId', 'projectId', 'project',
    'tariffType', 'currency', 'dailyRate', 'monthlyRate', 'createdAt', 'paidUntil',
  ],
  monitoring: ['id', 'spaceId', 'status', 'monitoringEnabled', 'last_health_status', 'last_health_checked_at', 'ip'],
}

function affectedSpaces(table: string, event: 'INSERT' | 'UPDATE' | 'DELETE') {
  const row = event === 'DELETE' ? 'OLD' : 'NEW'
  const keys = table === 'vps_grants' ? ['fromSpaceId', 'toSpaceId'] : [table === 'spaces' ? 'id' : 'spaceId']
  const targets = keys.map(key => `SELECT ${row}.${key} AS target`)
  if (event === 'UPDATE') {
    for (const key of keys) targets.push(`SELECT OLD.${key} WHERE OLD.${key} IS NOT NEW.${key}`)
  }
  // Only the recipients of this VPS are affected. Trashing/restoring its owner also changes visibility.
  if (table === 'vps' || table === 'spaces') {
    const key = table === 'vps' ? 'vpsId' : 'fromSpaceId'
    const ids = event === 'UPDATE' ? 'OLD.id, NEW.id' : `${row}.id`
    const visibility = table === 'spaces' && event === 'UPDATE'
      ? ' AND (OLD.id IS NOT NEW.id OR OLD.deletedAt IS NOT NEW.deletedAt)' : ''
    targets.push(`SELECT toSpaceId FROM vps_grants WHERE ${key} IN (${ids})${visibility}`)
  }
  return targets.join(' UNION ALL ')
}

function install(db: Sqlite) {
  // REPLACE in the legacy importer must also fire the implicit DELETE for the old owner.
  db.pragma('recursive_triggers = ON')
  const scopes = Object.keys(inputs) as Scope[]
  const columns = scopes.map(scope => `"${scope}" INTEGER NOT NULL DEFAULT 0`)
  db.transaction(() => {
    // TEMP counters roll back with writes and never enter a backup or touch another connection.
    db.exec(`CREATE TEMP TABLE api_revisions (spaceId TEXT PRIMARY KEY, ${columns},
      healthRevision INTEGER, healthId TEXT, healthStatus TEXT) WITHOUT ROWID`)
    for (const table of new Set(Object.values(inputs).flat())) {
      const affected = scopes.filter(scope => inputs[scope].includes(table))
      const names = affected.map(scope => `"${scope}"`)
      const updates = names.map(name => `${name} = ${name} + excluded.${name}`)
      for (const event of ['INSERT', 'UPDATE', 'DELETE'] as const) {
        const increments = affected.map(scope => {
          if (table !== 'vps' || event !== 'UPDATE') return '1'
          return vpsFields[scope].map(k => `OLD.${k} IS NOT NEW.${k}`).join(' OR ')
        })
        // Only the immediately preceding inventory revision can use this transition.
        const spaces = affectedSpaces(table, event)
        const transition = table === 'vps' && event === 'UPDATE' ? `
          UPDATE api_revisions SET healthRevision=inventory, healthId=NEW.id, healthStatus=NEW.last_health_status
          WHERE OLD.last_health_status IS NOT NEW.last_health_status
            AND ${vpsFields.inventory.filter(k => k !== 'last_health_status').map(k => `OLD.${k} IS NEW.${k}`).join(' AND ')}
            AND spaceId IN (${spaces});` : ''
        db.exec(`CREATE TEMP TRIGGER revision_${table}_${event} AFTER ${event} ON main.${table} BEGIN
          INSERT INTO api_revisions (spaceId, ${names})
          SELECT coalesce(nullif(target, ''), '${MAIN_SPACE_ID}'), ${increments}
          FROM (${spaces}) WHERE true
          ON CONFLICT(spaceId) DO UPDATE SET ${updates};
          ${transition}
        END`)
      }
    }
  })()
  // Other connections do not run our TEMP triggers. Any external commit forces a fresh read.
  const query = db.prepare<[string], Record<Scope | 'data_version' | 'healthRevision', number | null> & {
    healthId: string | null; healthStatus: string | null
  }>(
    'SELECT * FROM pragma_data_version LEFT JOIN temp.api_revisions ON spaceId = ?',
  )
  return { epoch: randomUUID(), query }
}

const connections = new WeakMap<Sqlite, ReturnType<typeof install>>()

function revisionState(userId: string | undefined, scope: Scope) {
  const db = getSqlite()
  // Never reuse a token for an uncommitted state, or install TEMP tables inside a caller's rollback.
  if (db.inTransaction) return { id: randomUUID(), epoch: randomUUID() }
  let state = connections.get(db)
  if (!state) {
    state = install(db)
    connections.set(db, state)
  }
  const spaceId = getCurrentSpaceId()
  const version = state.query.get(spaceId)!
  const token = (count: number) => createHash('sha256')
    .update(JSON.stringify([state.epoch, spaceId, userId, scope, version.data_version, count]))
    .digest('base64url')
  const count = version[scope] ?? 0
  const health = scope === 'inventory' && version.healthId && version.healthRevision === count
    ? { previous: token(count - 1), id: version.healthId, status: version.healthStatus }
    : undefined
  return { id: token(count), epoch: state.epoch, health }
}

export function dataRevision(userId: string | undefined, scope: Scope = 'all'): string {
  return revisionState(userId, scope).id
}

export function inventoryRevision(userId: string | undefined) {
  return revisionState(userId, 'inventory')
}
